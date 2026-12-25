import { randomUUID } from 'node:crypto';
import { advance, existingChange, handoff, turn } from './dialog.mjs';
import { classify, language } from './extract.mjs';
import { bindingFor, documentFor } from './rules.mjs';
import { submissionFingerprint } from '../assistant-submission-store.mjs';
import { t, prompt } from './messages.mjs';
import { createResultHandler } from './results.mjs';

export const problem = (status, code) => Object.assign(new Error(code), { status, code });
const id = (s) => typeof s === 'string' && /^[a-zA-Z0-9@_.:+-]{1,180}$/.test(s);
const validKeys = new Set([
  'channel',
  'channel_account',
  'sender_id',
  'message_id',
  'sent_at',
  'text',
  'reply_to',
  'chat_id',
]);
export function validateMessage(input, now) {
  if (
    !input ||
    Object.keys(input).some((key) => !validKeys.has(key)) ||
    !['wecom_kf', 'wecom_bot'].includes(input.channel) ||
    ![input.channel_account, input.sender_id, input.message_id].every(id) ||
    (input.reply_to != null && !id(input.reply_to)) ||
    (input.chat_id != null && !id(input.chat_id)) ||
    typeof input.sent_at !== 'string' ||
    !Number.isFinite(Date.parse(input.sent_at)) ||
    Date.parse(input.sent_at) > now + 60000 ||
    typeof input.text !== 'string' ||
    !input.text.trim() ||
    input.text.length > 10000 ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(input.text)
  )
    throw problem(400, 'invalid-message');
}

export async function task(tx, conv, reason, now, account = conv.state.binding) {
  const record = {
    id: randomUUID(),
    stream: conv.stream,
    account: account || 'unassigned',
    session_id: conv.state.id,
    reason,
    revision: 1,
    created_at: now,
    unresolved: conv.state.unresolved || [],
    ...(conv.state.material ? { material: conv.state.material } : {}),
    customer: conv.customer,
    request_id: conv.state.request_id,
    notification: conv.notification,
  };
  await tx.put('task', record.id, record);
  return record;
}

export async function notify(tx, conv, response, now) {
  if (!response.ask_content) return;
  await tx.enqueue(
    'notify',
    conv.stream,
    {
      target: conv.target,
      text: response.ask_content,
      stage: response.stage,
      session_id: response.session_id,
      revision: response.revision,
      assignment: conv.assignment,
      customer: conv.customer,
      lang: conv.state.lang,
      account: conv.state.binding,
      request_id: conv.state.request_id,
    },
    now
  );
}

function signature(store, binding) {
  return (
    binding &&
    store.digest('assignment', binding.account, binding.version, binding.customer, binding.userId, binding.region)
  );
}
export function bindingsFor(bindings, target) {
  return bindings.filter(
    (b) =>
      b.sender_id === target.sender_id && b.channel === target.channel && b.channel_account === target.channel_account
  );
}
// Until the origin is known no single regional account has been selected.
// Lock the complete candidate set, including its owners and authorization versions.
export function candidateScope(store, allowed) {
  return 'candidates:' + store.digest(...allowed.map((b) => signature(store, b)).sort());
}
export function recipientMatches(store, bindings, { target, assignment, customer }) {
  if (!assignment && !customer) return true;
  if (assignment?.startsWith('candidates:'))
    return assignment === candidateScope(store, bindingsFor(bindings, target));
  return bindingsFor(bindings, target).some((b) => b.customer === customer && signature(store, b) === assignment);
}
export function validBinding(store, bindings, conv, record) {
  const current = bindingFor(record.slots, bindingsFor(bindings, conv.target));
  return current && signature(store, current) === record.assignment ? current : null;
}

async function reserve(tx, conv, response, binding, store, now) {
  const payload = response.booking_payload;
  const { slots, request_id } = payload;
  const key = store.digest(
    'booking',
    payload.account,
    submissionFingerprint({
      document: documentFor(slots),
      route: {
        polCode: slots.fields.pol,
        podCode: slots.fields.pod,
        etd: slots.route.etd,
        vessel: slots.route.vessel + ' ' + slots.route.voyage,
      },
    })
  );
  if (payload.operation === 'submit' && !(await tx.put('fingerprint', key, { request_id }, true))) {
    return handoff(conv.state, 'duplicate');
  }
  const record = {
    ...payload,
    stream: conv.stream,
    session_id: response.session_id,
    customer: binding.customer,
    assignment: signature(store, binding),
    lang: conv.state.lang,
    actor: { account: binding.account, region: binding.region, userId: binding.userId, version: binding.version },
    sources: conv.state.sources,
    fingerprint: key,
    status: 'queued',
    created_at: now,
    defaults: conv.state.defaults,
    application_no: payload.original?.reference,
    material_request_id: conv.state.material_request_id,
  };
  await tx.put('request', request_id, record, true);
  await tx.enqueue('write', conv.stream, { request_id }, now);
  conv.state.request_id = request_id;
  return response;
}

export function createDialogService({
  store,
  provider,
  bindings,
  tenant,
  now = Date.now,
  canResume = async () => true,
}) {
  if (!tenant || !Array.isArray(bindings)) throw problem(500, 'dialog-config');
  const streamOf = (msg) => store.digest(tenant, msg.channel, msg.channel_account, msg.chat_id || '', msg.sender_id);
  const current = (target) => bindingsFor(bindings, target);
  async function message(input, { timestampTrusted = true } = {}) {
    const time = now();
    validateMessage(input, time);
    const { channel, channel_account, sender_id, chat_id } = input;
    const target = { channel, channel_account, sender_id, ...(chat_id ? { chat_id } : {}) };
    const stream = streamOf(input);
    const allowed = current(target);
    return store.transaction(async (tx) => {
      const unique = store.digest(stream, input.message_id);
      if (!(await tx.put('message', unique, { at: time }, true))) return { duplicate: true };
      await tx.put('conversation', stream, { target, stream, state: {} }, true);
      const conv = await tx.get('conversation', stream, true);
      const when = Date.parse(input.sent_at);
      const approval = conv.state.approval;
      if (
        approval &&
        conv.state.request_id &&
        conv.state.stage !== 'human' &&
        when >= approval.deliveredAt &&
        when <= approval.confirmedAt &&
        classify(input.text) !== 'confirm_booking'
      ) {
        const r = await tx.get('request', conv.state.request_id, true);
        if (r?.status === 'queued') await tx.put('request', r.request_id, { ...r, status: 'blocked' });
        conv.state.lang = language(input.text, conv.state.lang);
        const response = handoff(conv.state, 'late-correction');
        response.slots = {};
        await task(tx, conv, 'late-correction', time);
        await tx.put('conversation', stream, conv);
        await notify(tx, conv, response, time);
        return response;
      }
      if (when < (conv.last_at || 0)) return { ignored: true };
      conv.last_at = when;
      if (chat_id) {
        const response = turn(
          { slots: {}, stage: 'idle' },
          null,
          t(
            /[\u4e00-\u9fff]/.test(input.text) ? 'zh' : 'en',
            '请私聊机器人办理订舱。',
            'Please start a private chat to book.'
          )
        );
        await notify(tx, conv, response, time);
        return response;
      }
      const requested = input.text.trim().match(/^(?:补料|supplement)\s+([A-Z0-9-]+)$/i)?.[1];
      const switchTo =
        requested && Object.keys(conv.waiting || {}).find((ref) => ref.toUpperCase() === requested.toUpperCase());
      if (
        switchTo &&
        !['human', 'submitting', 'ready_to_submit', 'pending_verification'].includes(conv.state.stage)
      ) {
        if (['collecting', 'awaiting_confirmation'].includes(conv.state.stage)) {
          const previous = { state: conv.state, assignment: conv.assignment, customer: conv.customer };
          if (conv.state.supplementRef) conv.waiting[conv.state.supplementRef] = previous;
          else conv.paused = previous;
        }
        Object.assign(conv, conv.waiting[switchTo]);
        conv.state.lang = language(input.text, conv.state.lang);
        delete conv.waiting[switchTo];
        delete conv.state.delivered;
      } else if (conv.paused && ['cancelled', 'failed', 'submitted'].includes(conv.state.stage)) {
        delete conv.assignment;
        delete conv.customer;
        Object.assign(conv, conv.paused);
        delete conv.paused;
        delete conv.state.delivered;
      } else if (
        ['cancelled', 'failed', 'submitted'].includes(conv.state.stage) &&
        (conv.state.stage !== 'submitted' || !existingChange(conv.state, input.text, time))
      ) {
        conv.state = { lang: conv.state.lang };
        delete conv.assignment;
        delete conv.customer;
      }
      let response;
      const state = conv.state;
      const binding = state.binding && bindingFor(state.slots, allowed);
      const expected = state.binding ? signature(store, binding) : candidateScope(store, allowed);
      if (
        (conv.assignment && conv.assignment !== expected) ||
        (state.binding && !binding) ||
        new Set(allowed.map((b) => b.customer)).size > 1
      ) {
        if (state.stage === 'human') return { ignored: true };
        state.lang = language(input.text, state.lang);
        response = handoff(state, 'authorization');
        response.slots = {};
      } else if (switchTo && state.extra && state.stage === 'collecting') {
        response = turn(state, 'new_booking', prompt(state));
      } else if (state.stage === 'human') {
        return turn(state, null, '');
      } else {
        response = await advance(state, input, { bindings: allowed, provider, now: time, timestampTrusted });
        const selected = bindingFor(state.slots, allowed);
        if (selected) {
          conv.assignment = signature(store, selected);
          conv.customer = selected.customer;
        } else if (!state.binding) {
          conv.assignment = candidateScope(store, allowed);
          conv.customer = allowed[0]?.customer;
        }
        if (response.booking_payload) response = await reserve(tx, conv, response, selected, store, time);
      }
      if (response.stage === 'human') {
        if (state.request_id) {
          const currentRequest = await tx.get('request', state.request_id, true);
          if (currentRequest?.status === 'queued')
            await tx.put('request', state.request_id, { ...currentRequest, status: 'blocked' });
        }
        await task(tx, conv, state.handoff, time);
      }
      await tx.put('conversation', stream, conv);
      await notify(tx, conv, response, time);
      return response;
    });
  }

  const tasks = (operator) =>
    store.transaction(async (tx) => ({
      tasks: (await tx.list('task')).filter((v) => operator.accounts.includes(v.account)),
    }));
  async function resolveTask(taskId, input, operator) {
    if (!['resume', 'close'].includes(input?.action)) throw problem(400, 'invalid-action');
    return store.transaction(async (tx) => {
      const job = await tx.get('task', taskId, true);
      if (!job || job.revision !== input.revision) throw problem(409, 'task-changed');
      if (!operator.accounts.includes(job.account)) throw problem(403, 'not-authorized');
      const conv = await tx.get('conversation', job.stream, true);
      if (conv.state.stage === 'human' && conv.state.id === job.session_id) {
        if (input.action === 'resume' && (conv.state.request_id || !(await canResume(conv.target))))
          throw problem(409, 'resume-blocked');
        conv.state.stage = input.action === 'resume' ? 'collecting' : 'cancelled';
        conv.state.complaints = 0;
        delete conv.state.untimedConfirmation;
        conv.state.uncertain = false;
        delete conv.state.delivered;
        await tx.put('conversation', job.stream, conv);
      }
      await tx.put('resolved', taskId, { ...job, operator: operator.id, action: input.action, resolved_at: now() });
      await tx.remove('task', taskId);
      return { resolved: true };
    });
  }
  const result = createResultHandler({ store, bindings, now, problem, validBinding, notify, task });
  return {
    message,
    result,
    tasks,
    resolveTask,
    workerHealth: () => store.health(now()),
    ready: async () => {
      await store.query('SELECT 1');
      return { ready: true };
    },
  };
}
