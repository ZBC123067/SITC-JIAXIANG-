import assert from 'node:assert/strict';
import test from 'node:test';
import { letterTransit, pickAssistantSailing, planAssistantQuery, searchAssistantSailings } from '../server/assistant-booking-rules.mjs';

// rangeWeeks is the query range; two weeks is the default when it is left out.
const ports = { origin: 'THLCH', destination: 'CNSHA', rangeWeeks: 2 };
const input = { ...ports, startDate: '2026-12-09' };
const fujian = { id: 'fujian', vessel: 'SITC FUJIAN', voyage: '2629N', etd: '2026-12-11 12:00:00', bookable: true };
const shanghai = { id: 'shanghai', vessel: 'SITC SHANGHAI', voyage: '2625N', etd: '2026-12-14', bookable: true };

test('separates requested ETD from search start and plans direct before transfer by default', t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T03:00:00Z') });
  // As in booking assistant 0.8.5: an ETD not yet past is the start of the search.
  const plan = planAssistantQuery({ ...ports, requestedEtd: '2027年1月3日' });
  assert.equal(plan.requestedEtd, '2027-01-03');
  assert.equal(plan.startDate, '2027-01-03');
  assert.equal(plan.mode, 'auto');
  assert.deepEqual(plan.steps, [
    { ...ports, startDate: '2027-01-03', mode: 'direct' },
    { ...ports, startDate: '2027-01-03', mode: 'transfer', receiptPort: 'THLCH' },
  ]);
  assert.equal(planAssistantQuery({ ...input, requestedEtd: '2027-01-03' }).startDate, input.startDate);
});

test('searches one week from a future ETD and from today once the ETD has passed', t => {
  // Half past midnight on the 25th in China, still the 24th in UTC.
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-24T16:30:00Z') });
  const { origin, destination } = ports;
  const fromEtd = planAssistantQuery({ origin, destination, requestedEtd: '2099-01-15' });
  assert.equal(fromEtd.startDate, '2099-01-15');
  assert.equal(fromEtd.rangeWeeks, 1);
  assert.equal(planAssistantQuery({ origin, destination, requestedEtd: '2099-01-15', rangeWeeks: 3 }).rangeWeeks, 3);
  const past = planAssistantQuery({ origin, destination, requestedEtd: '2026-12-24' });
  assert.equal(past.startDate, '2026-12-25');
  assert.equal(past.rangeWeeks, 2);
});

test('uses the final destination, distinct receipt and transit ports, and a single explicit mode', () => {
  const query = { ...input, receiptPort: ' thsht ', transitPort: 'ｓｇｓｉｎ' };
  const plan = planAssistantQuery(query);
  assert.deepEqual(plan.steps, [{ ...input, mode: 'transfer', receiptPort: 'THSHT', transitPort: 'SGSIN' }]);
  assert.deepEqual(planAssistantQuery({ ...input, mode: 'direct', receiptPort: 'THSHT' }).steps, [{ ...input, mode: 'direct' }]);
  assert.equal(planAssistantQuery({ ...input, mode: 'transfer' }).steps[0].receiptPort, 'THLCH');
});

test('applies Thailand feeder rules only with an explicit service and rejects incompatible conditions', () => {
  for (const [service, receiptPort] of [['SHT', 'THSHT'], ['TPT', 'THTPT'], ['LKB', 'THLKB']]) {
    const plan = planAssistantQuery({ ...input, origin: 'THBKK', service });
    assert.deepEqual(plan.steps, [{ ...input, mode: 'transfer', receiptPort }]);
  }
  assert.deepEqual(planAssistantQuery({ ...input, service: 'PAT' }).steps, [{ ...input, origin: 'THBKK', mode: 'direct' }]);
  assert.throws(() => planAssistantQuery({ ...input, service: 'SHT', receiptPort: 'THTPT' }), { status: 400, code: 'service-conflict' });
  assert.throws(() => planAssistantQuery({ ...input, service: 'PAT', transitPort: 'SGSIN' }), { status: 400, code: 'service-conflict' });
  assert.equal(planAssistantQuery({ ...input, origin: 'THBKK' }).steps[1].receiptPort, 'THBKK');
});

test('queries one to four weeks, two by default, as in the booking assistant', () => {
  assert.equal(planAssistantQuery({ origin: 'THLCH', destination: 'CNSHA', startDate: '2026-12-09' }).steps[0].rangeWeeks, 2);
  assert.equal(planAssistantQuery({ ...input, rangeWeeks: '4' }).steps[0].rangeWeeks, 4);
  for (const rangeWeeks of [0, 5, 1.5, 'two']) {
    assert.throws(() => planAssistantQuery({ ...input, rangeWeeks }), { status: 400, code: 'invalid-range' });
  }
});

test('rejects invalid route, ports, calendar input, and query mode before transport', () => {
  for (const value of [
    null, { ...input, origin: 'BANGKOK' }, { ...input, destination: input.origin }, { ...input, mode: 'any' },
    { ...input, startDate: '2026-02-29' }, { ...input, requestedEtd: '2027-02-29' },
    { ...input, transitPort: 'SINGAPORE' },
  ]) assert.throws(() => planAssistantQuery(value), { status: 400 });
});

test('a port of the letter counts as a transshipment only when it is neither the loading nor the final port', () => {
  const transit = (providedPOT, { service, ...fields } = {}, query) =>
    letterTransit({ fields: { pol: 'IDJKT', pod: 'CNSHA', ...fields }, routing: { providedPOT, service } }, query);
  for (const pot of [undefined, '', 'N/A', 'SHANGHAI, CHINA', '上海', 'IDJKT', 'JAKARTA / SHANGHAI']) assert.equal(transit(pot), '', pot);
  for (const pot of ['HONG KONG', 'SHANGHAI / XIAMEN', '上海 → 厦门']) assert.equal(transit(pot), pot);
  // A letter without its own ports is judged by the ports of the search.
  assert.equal(letterTransit({ routing: { providedPOT: 'SHANGHAI' } }, { origin: 'IDJKT', destination: 'CNSHA' }), '');
  assert.equal(transit('XIAMEN', {}, { origin: 'IDJKT', destination: 'CNXMN' }), '');
  // Thai services load the ocean vessel at Laem Chabang or Bangkok, whatever loading port the letter names.
  assert.equal(transit('LAEM CHABANG', { pol: 'SAHATHAI', service: 'SHT' }), '');
  assert.equal(transit('BANGKOK', { pol: 'THLCH', service: 'PAT' }), '');
  assert.equal(transit('LAEM CHABANG', { pol: 'THBKK' }), 'LAEM CHABANG');
  assert.equal(letterTransit(), '');
});

test('auto-opens exactly one selectable sailing only when it matches the requested vessel and ETD', () => {
  const noSpace = { ...shanghai, bookable: false };
  const result = pickAssistantSailing([fujian, noSpace], { vessel: 'ＳＩＴＣ　ＦＵＪＩＡＮ / ２６２９Ｎ', requestedEtd: '2026-12-11' });
  assert.deepEqual(result.candidates, [fujian]);
  assert.equal(result.autoPick, fujian);
  assert.equal(result.hasExactMatch, true);
  assert.equal(pickAssistantSailing([fujian], { requestedEtd: '2026-12-14' }).autoPick, null);
  const multiple = pickAssistantSailing([fujian, shanghai], { requestedEtd: '2026-12-11' });
  assert.equal(multiple.autoPick, null);
  assert.equal(multiple.hasExactMatch, true);
});

test('offers same-query alternatives on a vessel mismatch without silently selecting them', () => {
  assert.equal(pickAssistantSailing([fujian], { vessel: '', requestedVessel: 'SITC FUJIAN 2629N' }).autoPick, null);
  const result = pickAssistantSailing([shanghai], { vessel: 'SITC FUJIAN 2629N' });
  assert.deepEqual(result.candidates, [shanghai]);
  assert.equal(result.unmatchedVessel, 'SITC FUJIAN 2629N');
  assert.equal(result.autoPick, null);
  assert.equal(result.hasExactMatch, false);
  assert.equal(pickAssistantSailing([{ ...fujian, bookable: null }], {}).autoPick, null);
});

test('auto-entry requires a complete letter voyage for POT and uses the requested ETD to distinguish repeat sailings', () => {
  const target = { letterPot: true, vessel: 'SITC FUJIAN 2629N' };
  assert.equal(pickAssistantSailing([fujian], target).autoPick, null);
  assert.equal(pickAssistantSailing([{ ...fujian, voyage: '' }], { vessel: fujian.vessel }).autoPick, null);
  const same = [{ ...fujian, etd: '2026-12-19' }, fujian];
  assert.equal(pickAssistantSailing(same, { ...target, requestedVessel: target.vessel }).autoPick, null);
  assert.equal(pickAssistantSailing(same, { ...target, requestedVessel: target.vessel, requestedEtd: '2026-12-11' }).autoPick, fujian);
});

test('does not auto-open when an operator filter differs from the customer-requested sailing', () => {
  const plan = planAssistantQuery({ ...input, vessel: 'SITC SHANGHAI 2625N', requestedVessel: 'SITC FUJIAN 2629N' });
  const result = pickAssistantSailing([fujian, shanghai], plan);
  assert.deepEqual(result.candidates, [shanghai]);
  assert.equal(result.autoPick, null);
  assert.equal(result.hasExactMatch, false);
});

test('checks transfer only after a completed direct query has no matching bookable sailing', async () => {
  const plan = planAssistantQuery({ ...input, vessel: 'SITC FUJIAN 2629N' });
  const hit = await searchAssistantSailings(plan, async query => {
    assert.equal(query.mode, 'direct');
    return { sailings: [fujian] };
  });
  assert.equal(hit.autoPick, fujian);
  assert.deepEqual(hit.queriedModes, ['direct']);

  const lateDirect = { ...fujian, bookable: false };
  const transfer = await searchAssistantSailings(plan, async query => {
    if (query.mode === 'direct') return { sailings: [lateDirect] };
    assert.equal(query.receiptPort, 'THLCH');
    return { sailings: [fujian] };
  });
  assert.deepEqual(transfer.queriedModes, ['direct', 'transfer']);
  assert.equal(transfer.effectiveQuery.mode, 'transfer');
  assert.equal(transfer.autoPick, fujian);

  const incomplete = await searchAssistantSailings(plan, async query => {
    assert.equal(query.mode, 'direct');
    return { completed: false, sailings: [fujian] };
  });
  assert.equal(incomplete.autoPick, null);
  await assert.rejects(searchAssistantSailings(plan, async query => {
    assert.equal(query.mode, 'direct');
    throw new Error('SESSION_EXPIRED');
  }), /SESSION_EXPIRED/);
});

test('refreshes selectable direct alternatives when transfer has no matching result', async () => {
  const plan = planAssistantQuery({ ...input, requestedEtd: '2026-12-25' });
  const result = await searchAssistantSailings(plan, async query => ({
    sailings: query.mode === 'direct' ? [shanghai] : [],
  }));
  assert.deepEqual(result.queriedModes, ['direct', 'transfer', 'direct']);
  assert.deepEqual(result.sailings, [shanghai]);
  assert.equal(result.autoPick, null);
});
