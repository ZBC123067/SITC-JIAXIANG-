// Connecting sailings of a transfer booking, picked from SITC's schedule search by the booking assistant's own rules.
// The routing rows are plain data, so an itinerary that does not hold never replaces the one on the opened form.
import { appendedLeg, arrivalKey, feederLeg, formContext, readLeg, readLegs, sameData, siteTime, syncHeader } from './sitc-api-form.mjs';

const searchWeeks = 4;
const text = value => String(value ?? '').trim();
const code = value => text(value).toUpperCase();
const day = value => text(value).slice(0, 10);
const inChina = (...ports) => ports.every(port => port.startsWith('CN'));
// Only the digits SITC gave: a date without a time must not look like a confirmed midnight.
const stamp = value => /^\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?)?(?!\d)/.exec(text(value))?.[0] || '';
const wrongFirstLeg = '首程表单与本票不一致，请核对船名航次、开航日和最终交货地。';
const wrongSelection = 'SITC 当前表单与本票选中的首程不一致，请重新查询首程。';

async function transferPath(plan, { core }, readPort) {
  const names = core.transferPortNames(plan.document.routing?.providedPOT);
  if (!names.length) throw new Error('未能识别托书中转港，请核对 POT。');
  const path = [plan.ports.pol];
  for (const [index, name] of names.entries()) {
    let port;
    try {
      port = await readPort(name.toUpperCase());
    } catch (error) {
      throw new Error(`托书第 ${index + 1} 个中转港「${name}」无法确认。${error.message}`);
    }
    if ([...path, plan.ports.del].includes(port.code)) throw new Error(`托书第 ${index + 1} 个中转港 ${port.code} 与其他港口重复，请核对 POT。`);
    path.push(port.code);
  }
  return [...path, plan.ports.del];
}

function readSailing(row, { core, rules }) {
  const vessel = [row.serviceLineCode, row.vesselCode].some(core.hasTransferPlaceholder) ? ''
    : rules.sailingName(text(row.vesselName), text(row.voyageNo), text(row.voyageLeg));
  return { row, vessel, voyageText: vessel, carrier: text(row.carrier),
    feeder: !vessel && text(row.lineType) === '0' && /^(?:T\/S|FEEDER)$/i.test(text(row.vesselName)),
    ...rules.legDates(stamp(row.etd || row.polEtdStr), stamp(row.eta || row.podEtaStr)) };
}

// One search per missing leg. An empty result never moves the date or repeats an earlier search.
async function findSailing(leg, kit, searchLegs) {
  const { from, to, number, previous, firstEtd, wanted, allowShift } = leg, { rules } = kit;
  const start = previous?.eta || firstEtd, end = rules.scheduleEndDate(start, searchWeeks);
  const sailings = (await searchLegs({ from, to, start, end }))
    .filter(row => text(row.status) !== '1' && code(row.polHidden) === from && code(row.podHidden) === to)
    .map(row => readSailing(row, kit)).filter(item => item.etd && (!item.eta || item.eta >= item.etd));
  if (leg.finalDomestic) {
    const feeders = sailings.filter(item => item.feeder && item.etd <= end && rules.connectedLeg({ ...item, from, to }, previous));
    leg.feederOffer = rules.chooseSecondLeg(feeders, previous.eta);
  }
  const usable = sailings.filter(item => item.vessel), picked = rules.selectVvlLeg(usable, leg, start, end);
  if (picked) return picked;
  if (!previous && !allowShift && usable.length) {
    const later = usable.filter(item => item.etd > firstEtd && item.etd <= end).sort((left, right) => left.etd.localeCompare(right.etd));
    const other = rules.chooseFirstLeg(later, wanted);
    throw new Error(`SITC 中转第 ${number} 程 ${from}→${to} 在 ${firstEtd} 未找到唯一匹配的首程 ${wanted}。` +
      `${other ? `船期中另有 ${other.vessel}（${other.etd} 开），未自动改选。` : ''}请核对首程并重新查船期。`);
  }
  return null;
}

// The last row of the opened itinerary when it is SITC's feeder between the final two ports.
function openedFeeder(rows, legs, path) {
  const leg = legs.at(-1), row = rows.at(-1);
  if (!leg || leg.from !== path.at(-2) || leg.to !== path.at(-1) || !inChina(leg.from, leg.to)) return null;
  const named = row.lineType === 0 && /^FEEDER$/i.test(text(row.vesselName)) && text(row.carrier);
  return leg.feeder || named ? { leg, row, index: legs.length - 1 } : null;
}

// Rebuilds the itinerary along the letter's transfer ports. Sailings that already fit stay in place.
// readPort(name) resolves a port in SITC's dictionary; searchLegs({ from, to, start, end }) reads SITC's schedule rows.
export async function writeLegs(state, plan, kit, { readPort, searchLegs }) {
  const { core, rules } = kit, { form } = state, logs = [];
  const requested = core.completeVesselVoyage(plan.letterVessel);
  const wanted = requested || text(plan.route.vessel || plan.letterVessel || plan.document.fields.vessel);
  const requireExact = plan.requireExactLetterVessel || !!requested || !!plan.route.vessel;
  const allowShift = plan.allowFirstLegDateShift === true && !!requested, firstEtd = plan.route.etd, selected = plan.selectedFirstLeg;
  const path = await transferPath(plan, kit, readPort);
  if (selected && path[1] !== selected.podCode) throw new Error('首程候选与托书或本次查询不一致，请重新查船期。');

  const rows = form.webBkRoutingComs.map(row => ({ ...row }));
  if (selected && rows[0] && !siteTime(rows[0].eta)) rows[0].eta = siteTime(selected.podEta || selected.eta) || rows[0].eta;
  const existing = readLegs({ ...state, form: { ...form, webBkRoutingComs: rows } }, kit), original = openedFeeder(rows, existing, path);
  let keep = 0;
  while (keep < existing.length && keep < path.length - 1) {
    const leg = existing[keep];
    if (leg.from !== path[keep] || leg.to !== path[keep + 1] || !core.isTransferSailing(leg.vessel) ||
        !rules.connectedLeg(leg, existing[keep - 1])) break;
    if (!keep && (leg.etd !== firstEtd || requireExact && rules.vesselKey(leg.vessel) !== rules.vesselKey(wanted))) break;
    if (!keep && selected && !rules.matchesSelectedFirstLeg(selected, leg)) throw new Error(wrongFirstLeg);
    keep += 1;
  }

  const legs = existing.slice(0, keep), next = rows.slice(0, keep), midnights = new Set(state.midnights);
  let skipped = null, feeder = false;
  while (legs.length < path.length - 1) {
    const index = legs.length, from = path[index], to = path[index + 1], previous = legs.at(-1);
    const search = { from, to, number: index + 1, previous, firstEtd, wanted, requireExact, allowShift,
      finalDomestic: index > 0 && index === path.length - 2 && inChina(from, to),
      nextFeeder: index === path.length - 3 && original && !original.leg.estimatedDates && rules.connectedLeg(original.leg)
        ? original.leg : null,
      // Among the sailings that connect, one that arrives on the date of the header is preferred.
      headerEta: to === form.pod ? day(siteTime(form.eta)) : '' };
    const picked = await findSailing(search, kit, searchLegs);
    let row = null, leg = null;
    if (picked) {
      row = appendedLeg(picked.row, index);
      if (picked.etaTime === '00:00:00') midnights.add(arrivalKey(readLeg(row, kit)));
      leg = readLeg(row, kit, midnights);
      // The full times can reveal a missed connection that the search could not rule out.
      if (!rules.connectedLeg(leg, previous)) leg = null;
    }
    if (!leg && search.finalDomestic) {
      const offer = search.feederOffer, connects = !!original && rules.connectedLeg(original.leg, previous);
      const inPlace = original?.leg.feeder && keep === index && original.index === index;
      if (inPlace && (connects && !(original.leg.estimatedDates && offer) || !offer && core.estimateXiamenFeederDates(existing))) {
        ({ row, leg } = original);
      } else if (original || offer || from === 'CNXMN' && to === 'CNFOC') {
        const reuse = connects && !original.leg.estimatedDates;
        const time = name => reuse ? original.row[name] : offer ? `${offer[name]} ${offer[`${name}Time`] || '00:00:00'}` : '';
        row = feederLeg({ from: await readPort(from), to: await readPort(to), etd: time('etd'), eta: time('eta'),
          carrier: text(reuse ? original.row.carrier : offer?.carrier) || text(original?.row.carrier) || 'SIT',
          polYard: original?.row.polYard, podYard: original?.row.podYard }, index);
        leg = readLeg(row, kit, midnights);
      }
      if (leg) {
        const sequence = [...legs, leg];
        if (!core.isDomesticFeederRow(sequence, index) || (leg.etd || leg.eta) && !core.isDomesticFeeder(sequence, index)) {
          throw new Error(rules.feederDateWarning(leg));
        }
        feeder = true;
      }
    }
    if (!leg) {
      // A later leg has no verified departure beyond this gap.
      skipped = { number: index + 1, from, to, path, legs: [...legs], message: core.skippedTransferMessage(index + 1, from, to) };
      break;
    }
    if (!index && selected && !rules.matchesSelectedFirstLeg(selected, leg)) throw new Error(wrongFirstLeg);
    legs.push(leg);
    next.push(row);
  }

  next.forEach((row, index) => { row.tripNumber = index + 1; });
  const estimate = feeder && core.estimateXiamenFeederDates(legs);
  if (estimate) {
    for (const name of ['etd', 'eta']) next.at(-1)[name] = `${estimate[name]} 00:00:00`;
    state.estimatedFeeder = JSON.stringify(next.map(row => readLeg(row, kit, midnights)));
    logs.push({ stage: '中转航段',
      message: `厦门到福州支线未取得可用船期，按第二程抵厦日 ${legs[1].eta} 推算，${estimate.etd} 开航，${estimate.eta} 抵福州。` });
  }
  state.midnights = midnights;
  form.webBkRoutingComs = next;
  // A gap leaves the header of the opened service in place. That form can be looked at but not saved.
  if (!skipped) syncHeader(form);
  const final = readLegs(state, kit);
  const details = final.map((leg, index) =>
    `第 ${index + 1} 程 ${leg.from}→${leg.to} ${leg.vessel}（${leg.etd || '待核对'} 开，${leg.eta || '待核对'} 到）`);
  if (details.length) logs.push({ stage: '中转航段', message: `${details.join('。\n')}。` });
  if (feeder && !core.isDomesticFeeder(final, final.length - 1)) throw new Error(rules.feederDateWarning(final.at(-1)));
  if (skipped) logs.push({ stage: '中转航段', message: skipped.message });
  return { path, skipped, logs, transferVessel: requireExact ? wanted : '' };
}

// Every leg needs its ports, a real ship (or SITC's domestic feeder at the end) and dates that connect. The departure must agree
// with the header. Its arrival may differ, as it does on SITC's own page: the person sees both dates before confirming.
export function verifyLegs({ path, transferVessel }, context, { core, rules }) {
  const legs = context.transferLegs;
  if (!legs?.length || path && !rules.matchesTransferPath(legs, path)) throw new Error('SITC 中转明细与托书中转港顺序不一致，请核对。');
  const unnamed = legs.findIndex((leg, index) => (!leg.vessel || leg.feeder) && !core.isDomesticFeeder(legs, index));
  if (unnamed >= 0) {
    const leg = legs[unnamed];
    throw new Error(core.isDomesticFeederRow(legs, unnamed) ? rules.feederDateWarning(leg)
      : `SITC 中转第 ${unnamed + 1} 程 ${leg.from}→${leg.to} 缺少真实船名航次，不能使用 T/S 或 FEEDER，请重新选船期。`);
  }
  const broken = legs.findIndex((leg, index) => !leg.from || !leg.to || !rules.connectedLeg(leg, legs[index - 1]));
  if (broken >= 0) throw new Error(`SITC 中转第 ${broken + 1} 程港口或日期不完整，或与前一程无法衔接。`);
  if (transferVessel && [context.vessel, legs[0].vessel].some(vessel => rules.vesselKey(vessel) !== rules.vesselKey(transferVessel))) {
    throw new Error(`SITC 中转一程的船名航次与所选 ${transferVessel} 不符。`);
  }
  const conflicts = rules.transferDateConflicts(context);
  if (conflicts.length) throw new Error(conflicts.join('\n'));
  return legs;
}

const itineraryKey = (porCode, delCode, stops) => JSON.stringify([porCode, delCode, stops]);

// Turns the opened direct sailing into the first leg of an Indonesian letter's transfer. SITC's header keeps the arrival of that
// first leg.
export async function prepareFirstLeg(state, request, kit, lookups) {
  const { core, rules, ports } = kit, { taskId, route, document, letterVessel, letterEtd, porCode, delCode } = request || {};
  const stops = core.transferPortNames(document?.routing?.providedPOT), resolve = name => ports.resolve(name).port?.code;
  if (!state.firstLegOnly || !taskId || taskId !== state.taskId || !document?.fields || document.region !== 'ID' || !stops.length ||
      !route?.bookable || route.mode !== 'DIRECT' || !sameData(route, state.route) ||
      !core.isTransferSailing(route.vessel) || rules.vesselKey(core.completeVesselVoyage(letterVessel)) !== rules.vesselKey(route.vessel) ||
      letterEtd && letterEtd !== route.etd || [route.podCode, route.polCode].includes(delCode)) throw new Error(wrongSelection);
  const expected = [document.fields.pol, ...stops, document.fields.pod].map(resolve);
  if (expected.some(port => !port) || new Set(expected).size !== expected.length || expected[0] !== route.polCode ||
      expected[1] !== route.podCode || expected.at(-1) !== delCode ||
      document.routing.providedPOR && resolve(document.routing.providedPOR) !== porCode) throw new Error(wrongSelection);
  const key = itineraryKey(porCode, delCode, stops);
  if (state.itinerary) {
    if (state.itinerary.key !== key) throw new Error(wrongSelection);
    return [];
  }
  const draft = { ...state, form: structuredClone(state.form), midnights: new Set(state.midnights) };
  draft.form.tsFlag = 1;
  const { path, skipped, logs } = await writeLegs(draft, { document, route, letterVessel, requireExactLetterVessel: true,
    selectedFirstLeg: route, ports: { pol: route.polCode, por: porCode, pod: route.podCode, del: delCode } }, kit, lookups);
  if (skipped) throw new Error(skipped.message);
  if (path.some((port, index) => port !== expected[index])) throw new Error(wrongSelection);
  if (draft.form.por !== porCode) throw new Error(`SITC 首程表单的接货地 POR 与 ${porCode} 不一致，未保存或提交。`);
  if (draft.form.del !== delCode) throw new Error(`SITC 无法将首程表单的最终交货地设为 ${delCode}，未保存或提交。`);
  const context = formContext(draft, kit);
  draft.itinerary = { key, path, legs: verifyLegs({ path, transferVessel: route.vessel }, context, kit) };
  Object.assign(state, draft);
  return logs;
}

// A later fill or review must still describe the itinerary prepared from that first leg.
export function verifyPreparedItinerary(state, plan, context, kit) {
  const { itinerary } = state, { core, rules } = kit;
  if (!state.firstLegOnly || !itinerary || state.taskId !== plan.taskId || !rules.sameTransferLegs(plan.route.legs, itinerary.legs) ||
      !sameData(state.route, plan.route.evidence.firstLeg) ||
      itinerary.key !== itineraryKey(plan.ports.por, plan.ports.del, core.transferPortNames(plan.document.routing?.providedPOT))) {
    throw new Error(wrongFirstLeg);
  }
  return verifyLegs({ path: itinerary.path, transferVessel: plan.route.vessel }, context, kit);
}
