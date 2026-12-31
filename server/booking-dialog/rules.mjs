import runtime from '../vendor/sitc-materials/runtime.cjs';
import { letterTransit, planAssistantQuery, searchAssistantSailings } from '../assistant-booking-rules.mjs';
import { normalizeAvailability } from '../sitc-booking.mjs';
import { localDay } from './extract.mjs';

const { core, ports } = runtime;
const yes = (value) => typeof value === 'number' || Boolean(String(value || '').trim());
const routeInputs = /^(requested_etd|fields\.(pol|pod|vessel)|routing\.|containers\.|cargo\.type)/;
const regionFor = (pol) => ports.resolve(pol).port?.country;

export function bindingFor(slots, bindings) {
  const region = regionFor(slots.fields.pol);
  const authorized = bindings.filter((a) => a.region === region && a.account && a.userId);
  return authorized.length === 1 ? authorized[0] : undefined;
}

export function documentFor(slots) {
  const doc = core.emptyDocument(slots.region === 'TH' ? 'TH' : slots.region === 'MY' ? 'MY_WEST' : 'ID');
  Object.assign(doc.fields, slots.fields, {
    etd: slots.route?.etd?.slice(0, 10) || '',
    vessel: slots.route?.vessel || '',
  });
  Object.assign(doc.routing, slots.routing);
  Object.assign(doc.cargo, structuredClone(slots.cargo));
  doc.containers = structuredClone(slots.containers);
  return doc;
}

function defaults(state) {
  const s = state.slots;
  const doc = documentFor(s);
  doc.defaultedFields = { ...state.defaults };
  core.applyFieldDefaults(doc);
  for (const key of ['transportTerms', 'freeTime', 'commodityName', 'packageDesc']) {
    if (doc.fields[key]) s.fields[key] = doc.fields[key];
    else delete s.fields[key];
  }
  state.defaults = doc.defaultedFields;
  if (doc.cargo.type === 'DG' && !doc.cargo.dg?.length) doc.cargo.dg = [{}];
  if (doc.cargo.type === 'SPECIAL' && !doc.cargo.special?.length) doc.cargo.special = [{}];
  if (doc.cargo.reeferMode === 'OPERATING') doc.cargo.sections.reefer = true;
  if (doc.cargo.type) {
    core.applyCargoClassification(doc);
    s.containers = doc.containers.map(({ type, quantity, cargoType }) => ({
      type,
      quantity,
      ...(cargoType ? { cargoType } : {}),
    }));
  }
  return doc;
}

function cleanRoute(row) {
  return Object.fromEntries(
    [
      'id',
      'origin',
      'destination',
      'mode',
      'vessel',
      'voyage',
      'etd',
      'eta',
      'service',
      'terminal',
      'receiptPort',
      'viaCodes',
      'legs',
      'porRequired',
    ]
      .filter((k) => row[k] !== undefined && row[k] !== '')
      .map((key) => [key, row[key]])
  );
}
function verifiedSpace(row) {
  // Do not let a cached bookable flag override a disabled button or a newer No Space signal.
  const statuses = [row.status, row.spaceStatus, row.availability].filter((s) => s != null);
  return row.bookable === true && statuses.length > 0 &&
    statuses.every((status) => normalizeAvailability({ status, bookingEnabled: row.bookingEnabled }).bookable === true);
}

export async function reviewRequirements(slots, account, provider) {
  if (!provider.review) return [];
  const review = await provider.review(structuredClone(slots), account);
  if (!Array.isArray(review?.required) || review.allowed === false || review.completed === false) return null;
  const missing = [];
  for (const key of review.required) {
    if (!core.FIELD_DEFS.some((f) => f.path === key && key.startsWith('fields.'))) return null;
    if (!yes(core.getPath(slots, key))) missing.push(key);
  }
  return missing;
}

export async function searchRoutes(slots, account, provider, now) {
  const { fields, routing = {}, requested_etd } = slots, transitPort = letterTransit(slots);
  const startDate = requested_etd === 'earliest' ? localDay(now, account.region) : requested_etd;
  const plan = planAssistantQuery({
    origin: fields.pol,
    destination: fields.pod,
    startDate,
    requestedEtd: requested_etd === 'earliest' ? '' : requested_etd,
    rangeWeeks: 1,
    vessel: fields.vessel,
    requestedVessel: fields.vessel,
    mode: routing.hint,
    service: routing.service,
    receiptPort: routing.providedPOR,
    transitPort,
  });
  if (plan.origin !== fields.pol || plan.destination !== fields.pod) throw new Error('Conflicting service');
  const result = await searchAssistantSailings(plan, async (query) => {
    const reply = await provider.search(query, { userId: account.userId, account: account.account });
    if (!Array.isArray(reply?.sailings) || reply.permissionDenied || reply.completed === false)
      throw new Error('Incomplete sailings');
    return {
      ...reply,
      sailings: reply.sailings.filter(
        (row) =>
          row?.id &&
          verifiedSpace(row) &&
          row.origin === query.origin &&
          row.destination === query.destination &&
          row.mode === query.mode &&
          row.vessel &&
          row.voyage &&
          core.validDate(row.etd?.slice(0, 10))
      ),
    };
  });
  const selected =
    result.autoPick && (!transitPort || core.completeVesselVoyage(fields.vessel))
      ? cleanRoute(result.autoPick)
      : null;
  return { selected, options: result.sailings.map(cleanRoute).slice(0, 5) };
}

export async function assess(state, changes, context, choice) {
  const { slots: s } = state;
  if (s.cargo.type !== 'DG' && s.cargo.dg?.some((row) => Object.values(row).some(yes)))
    return { human: 'dangerous-goods-conflict' };
  const pol = s.fields.pol,
    pod = s.fields.pod;
  const account = bindingFor(s, context.bindings);
  if (pol && !account) return { human: 'authorization' };
  if (account) {
    if (state.binding && s.region === account.region && state.binding !== account.account)
      return { human: 'authorization' };
    s.region = account.region;
    state.binding = account.account;
  }
  const canQuery = Boolean(
    account &&
      pol &&
      pod &&
      pol !== pod &&
      (s.requested_etd === 'earliest' ||
        (core.validDate(s.requested_etd) && s.requested_etd >= localDay(context.now, s.region)))
  );
  if (!state.original && changes.some((k) => routeInputs.test(k))) {
    delete s.route;
    delete state.choices;
  }
  if (choice && !state.original && canQuery) {
    s.route = choice;
    delete state.choices;
  }
  if (!state.original && canQuery && !s.route && !state.choices) {
    try {
      const { selected, options } = await searchRoutes(s, account, context.provider, context.now);
      if (selected) s.route = selected;
      else state.choices = options;
    } catch {
      return { human: 'sailing' };
    }
  }

  const doc = defaults(state);
  if (state.uncertain || state.testOnly || core.isTestDocument(doc)) return { human: 'uncertain' };
  const route = s.route
    ? { ...s.route, mode: s.route.mode.toUpperCase(), porCode: s.route.receiptPort, polCode: pol }
    : null;
  const missing = new Set();
  if (!pol) missing.add('fields.pol');
  if (!pod || pol === pod) missing.add('fields.pod');
  if (
    !state.original &&
    (!s.requested_etd ||
      (s.requested_etd !== 'earliest' &&
        (!core.validDate(s.requested_etd) || s.requested_etd < localDay(context.now, s.region))))
  )
    missing.add('requested_etd');
  if (canQuery && !s.route) missing.add('route');
  if (state.rowChoice) missing.add('container_row');
  if (!s.containers.length) {
    missing.add('containers.0.type');
    missing.add('containers.0.quantity');
    if (s.region === 'TH' && !s.cargo.type) missing.add('containers.0.cargoType');
  }
  const issues = core.validate(doc, { route, attachments: [] });
  for (const issue of issues) {
    if (issue.level !== 'error' || ['fields.etd', 'containers'].includes(issue.path)) continue;
    if (/prohibited|restricted|class-conflict|declaration|nor-conflict|cargo-conflict|por-conflict/.test(issue.code))
      return { human: 'uncertain' };
    if (issue.code === 'msds-required') missing.add('attachments.msds');
    else missing.add(issue.path);
  }
  for (const [path, info] of Object.entries(state.extra || {})) {
    const value = core.getPath(s, path);
    if (!yes(value) || info.rejected === value) missing.add(path);
  }
  if (s.fields.hsCode && !/^\d{6,10}$/.test(s.fields.hsCode)) missing.add('fields.hsCode');
  if (s.route && context.provider.review && !missing.size && !state.original) {
    const required = await reviewRequirements(s, account, context.provider).catch(() => null);
    if (!required) return { human: 'uncertain' };
    for (const key of required) missing.add(key);
  }
  const priority = [
    'fields.pol',
    'fields.pod',
    'requested_etd',
    'route',
    'container_row',
    'containers.0.type',
    'containers.0.quantity',
    'cargo.type',
    'fields.commodity',
    'fields.grossWeight',
    'fields.shipper',
    'fields.consignee',
    'fields.actualShipper',
    'fields.packageType',
    'fields.packageDesc',
    'fields.payType',
  ];
  return { account, missing: [...priority.filter((k) => missing.delete(k)), ...missing] };
}
