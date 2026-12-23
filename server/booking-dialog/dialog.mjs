import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { assess } from './rules.mjs';
import { classify, extract, language } from './extract.mjs';
import { prompt, review, t } from './messages.mjs';

export function turn(state, intent, ask_content, payload) {
  return {
    session_id: state.id,
    revision: state.revision,
    intent,
    stage: state.stage,
    slots: structuredClone(state.slots),
    missing_required: [...(state.missing || [])],
    need_ask: state.stage === 'awaiting_confirmation' || Boolean(state.missing?.length),
    ask_content,
    ...(payload ? { booking_payload: payload } : {}),
  };
}

export function handoff(state, reason) {
  state.unresolved = state.missing || [];
  state.missing = [];
  state.stage = 'human';
  state.handoff = reason;
  delete state.delivered;
  const message =
    reason === 'attachment'
      ? t(
          state.lang,
          '以下资料需人工核验，正在请求人工协助。\n1. 覆盖全部 UN 号的 MSDS 原件',
          'An agent needs to verify this document.\n1. MSDS covering all UN numbers'
        )
      : t(state.lang, '这票需要人工核对，正在请求人工协助。', 'I’m requesting assistance from a booking agent.');
  return turn(state, 'human', message);
}

function canConfirm(state, message, now) {
  const sent = state.delivered,
    time = Date.parse(message.sent_at);
  return (
    state.stage === 'awaiting_confirmation' &&
    sent?.revision === state.revision &&
    sent.at < time &&
    sent.at >= now - 86400000 &&
    time <= now &&
    (!message.reply_to || sent.id === message.reply_to) &&
    !state.missing?.length
  );
}

// Keep provenance on the server. A default must never mask a later explicit edit.
function recordSources(state, old, paths, message) {
  const sources = (state.sources ||= {});
  const entry = (type) => ({ type, revision: state.revision, message_id: message.message_id });
  for (const key of paths) {
    const previous = key.split('.').reduce((obj, part) => obj?.[part], old);
    sources[key] = entry(previous ? 'corrected' : 'provided');
  }
  for (const key of Object.keys(state.defaults)) {
    if (old.fields[key] !== state.slots.fields[key] || !sources['fields.' + key]) {
      sources['fields.' + key] = entry(['commodityName', 'packageDesc'].includes(key) ? 'derived' : 'default');
    }
  }
  if (!state.slots.route) delete sources.route;
  else if (!isDeepStrictEqual(old.route, state.slots.route)) sources.route = entry('provider');
}

function withinSupplementScope(state) {
  // Compare the entire document so that removing a row cannot evade a list of changed keys.
  const protectedData = (slots) => {
    const fields = { ...slots.fields };
    for (const path of state.original.allowed) delete fields[path.slice('fields.'.length)];
    return { ...slots, fields };
  };
  return state.baseline && isDeepStrictEqual(protectedData(state.baseline), protectedData(state.slots));
}

export function existingChange(state, text, now, intent = classify(text)) {
  if (['cancel', 'modify_booking', 'human', 'dissatisfied'].includes(intent)) return true;
  if (intent === 'confirm_booking' || !['ready_to_submit', 'submitting', 'pending_verification'].includes(state.stage))
    return false;
  const copy = structuredClone(state);
  const { changed } = extract(copy, text, now);
  return changed.length > 0 || copy.uncertain || copy.rowChoice || copy.testOnly;
}

export async function advance(state, message, context) {
  const text = message.text.trim();
  const rawIntent = classify(text);
  const lang = language(text, state.lang);
  const start = /订舱|订柜|出货|我要订|发货|\b(?:book|booking|ship|shipment)\b/i.test(text);
  if (!state.id)
    Object.assign(state, {
      id: randomUUID(),
      revision: 0,
      stage: 'idle',
      slots: { fields: {}, cargo: {}, containers: [], routing: {} },
      defaults: {},
      ambiguous: {},
      missing: [],
    });
  if (state.stage === 'human') return turn(state, null, '');
  state.lang = lang;
  if (['ready_to_submit', 'submitting', 'pending_verification', 'submitted', 'failed'].includes(state.stage)) {
    if (existingChange(state, text, context.now, rawIntent)) return handoff(state, 'existing');
    return turn(state.stage === 'ready_to_submit' ? { ...state, stage: 'submitting' } : state, null, '');
  }
  const confirming =
    rawIntent === 'confirm_booking' && context.timestampTrusted !== false && canConfirm(state, message, context.now);
  const deliveredAt = state.delivered?.at;
  // A fresh review can resolve ordering ambiguity. Repeated unverifiable replies
  // require a person. Expiration after a day is a new review cycle.
  const unverifiable = !confirming && state.stage === 'awaiting_confirmation' &&
    rawIntent === 'confirm_booking' && (deliveredAt == null || deliveredAt >= context.now - 86400000);
  if (unverifiable && state.untimedConfirmation) return handoff(state, 'confirmation-time');
  state.untimedConfirmation = unverifiable;
  const prior = state.revision++;
  delete state.delivered;
  if (rawIntent === 'human') return handoff(state, 'requested');
  if (
    /(?:不要|不用|别|不想|不需要)(?:再|把.+?)?(?:改|换|变更)|\b(?:do not|don't|don't want to|never)\s+(?:change|update|replace|switch)\b/i.test(
      text
    )
  ) {
    return handoff(state, 'uncertain');
  }
  if (rawIntent === 'cancel') {
    if (state.original) return handoff(state, 'existing');
    state.stage = 'cancelled';
    state.missing = [];
    return turn(state, 'cancel', t(lang, '本次订舱对话已取消。', 'This booking conversation has been cancelled.'));
  }
  state.complaints = rawIntent === 'dissatisfied' ? (state.complaints || 0) + 1 : 0;
  if (state.complaints >= 2) return handoff(state, 'dissatisfied');
  const choice = state.asked?.includes('route') && /^[1-5]$/.test(text) ? state.choices?.[+text - 1] : null;
  const old = structuredClone(state.slots);
  const { paths, changed } =
    choice || rawIntent === 'confirm_booking' ? { paths: [], changed: [] } : extract(state, text, context.now);
  if (rawIntent === 'modify_booking' && !paths.length && !state.rowChoice) return handoff(state, 'uncertain');
  if (
    state.stage === 'idle' &&
    !start &&
    !state.uncertain &&
    !paths.some((p) => /^(fields\.(pol|pod|shipper|consignee|commodity)|containers\.|cargo\.|routing\.)/.test(p))
  ) {
    state.slots = old;
    return turn(state, null, '');
  }
  const modified = changed.some((k) => {
    const value = k.split('.').reduce((obj, key) => obj?.[key], old);
    return Boolean(value && !state.defaults[k.slice(7)]);
  });
  const intent =
    rawIntent === 'modify_booking' || modified ? 'modify_booking' : confirming ? 'confirm_booking' : 'new_booking';
  if (state.original && (!withinSupplementScope(state) || choice || state.rowChoice)) {
    state.slots = old;
    return handoff(state, 'existing');
  }
  const { human, account, missing } = await assess(state, changed, context, choice);
  if (state.original && !withinSupplementScope(state)) {
    state.slots = old;
    return handoff(state, 'existing');
  }
  recordSources(state, old, paths, message);
  if (human) return handoff(state, human);
  state.missing = missing;
  if (missing.length) {
    state.stage = 'collecting';
    const question = prompt(state, changed);
    if (
      missing.includes('attachments.msds') &&
      (state.asked.includes('attachments.msds') || /MSDS|安全数据表|已发附件/i.test(text))
    ) {
      return handoff(state, 'attachment');
    }
    return turn(state, intent, question);
  }
  if (confirming && !changed.length && account && state.slots.route && !state.rowChoice) {
    state.stage = 'ready_to_submit';
    state.approval = { deliveredAt, confirmedAt: Date.parse(message.sent_at) };
    const payload = {
      request_id: randomUUID(),
      revision: prior,
      account: account.account,
      operation: state.original ? 'supplement' : 'submit',
      slots: structuredClone(state.slots),
      ...(state.original ? { original: structuredClone(state.original) } : {}),
      ...(state.previous_request_id ? { previous_request_id: state.previous_request_id } : {}),
    };
    return turn(
      state,
      'confirm_booking',
      t(lang, '已收到确认，正在处理订舱请求。', 'Confirmation received. Your booking request is being processed.'),
      payload
    );
  }
  state.stage = 'awaiting_confirmation';
  state.asked = [];
  return turn(state, intent, review(state));
}
