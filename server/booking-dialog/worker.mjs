import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { validBinding, task, notify, recipientMatches, candidateScope, bindingsFor } from './service.mjs';
import { reviewRequirements, searchRoutes } from './rules.mjs';
import { handoff } from './dialog.mjs';

const kinds = ['notify', 'write', 'lookup', 'inbound', 'sync'];
// Prioritize complete lines. A single long cargo description may require multiple messages.
function splitMessage(text) {
  if (Buffer.byteLength(text) <= 1800) return [text];
  const parts = [];
  let piece = '',
    size = 0;
  function push() {
    if (piece) parts.push(piece);
    piece = '';
    size = 0;
  }
  for (const line of text.split('\n')) {
    if (size + 1 + Buffer.byteLength(line) > 1800) push();
    if (piece) {
      piece += '\n';
      size++;
    }
    for (const char of line) {
      const length = Buffer.byteLength(char);
      if (size + length > 1800) push();
      piece += char;
      size += length;
    }
  }
  push();
  return parts;
}

export function createWorker({ store, service, provider, bindings, channel, now = Date.now }) {
  let lastHeartbeat = -Infinity;
  const offline = (target) => target.channel === 'wecom_bot' && channel.connected?.() === false;
  const finish = (job, due) => store.transaction((tx) => tx.finish(job, due));
  const event = (record, result) => {
    for (const key of ['request_id', 'account', 'revision']) {
      if (result[key] != null && result[key] !== record[key]) throw new Error('Mismatched provider receipt');
    }
    return service.result({
      ...result,
      request_id: record.request_id,
      account: record.account,
      revision: record.revision,
      event_id: result.event_id || randomUUID(),
    });
  };
  async function hold(job, reason, missing) {
    await store.transaction(async (tx) => {
      const conv = await tx.get('conversation', job.stream, true);
      if (conv) {
        const same = !job.value.request_id || conv.state.request_id === job.value.request_id;
        if (job.kind === 'write') {
          const record = await tx.get('request', job.value.request_id, true);
          if (record && record.status === 'queued')
            await tx.put('request', record.request_id, { ...record, status: 'blocked' });
          if (same && conv.state.stage === 'ready_to_submit') {
            if (missing) conv.state.missing = missing;
            const output = handoff(conv.state, reason);
            await tx.put('conversation', job.stream, conv);
            await notify(tx, conv, output, now());
          }
        }
        if (job.kind === 'notify') {
          const v = job.value;
          await task(
            tx,
            {
              stream: job.stream,
              customer: v.customer,
              notification: reason === 'notification' ? v.text : undefined,
              state: { id: v.session_id, request_id: v.request_id, binding: v.account },
            },
            reason,
            now()
          );
        } else if (!same) {
          const record = await tx.get('request', job.value.request_id);
          await task(
            tx,
            {
              stream: job.stream,
              customer: record.customer,
              state: { id: record.session_id, request_id: record.request_id, binding: record.account },
            },
            reason,
            now()
          );
        } else await task(tx, conv, reason, now());
      }
      await tx.finish(job);
    });
  }
  async function send(job) {
    const v = job.value;
    const conv = await store.transaction((tx) => tx.get('conversation', job.stream));
    const s = conv.state;
    if (v.stage === 'ready_to_submit' && s.stage === 'human') return finish(job);
    if (
      ['awaiting_confirmation', 'collecting'].includes(v.stage) &&
      (s.id !== v.session_id || s.revision !== v.revision || s.stage !== v.stage)
    ) {
      return finish(job);
    }
    if (!recipientMatches(store, bindings, v)) return hold(job, 'recipient-changed');
    // The bot SDK allocates a fresh request ID on every send. Persist the
    // attempt before calling it, so a timeout or restart cannot replay it.
    if (v.sending) return hold(job, 'notification');
    if (offline(v.target)) return finish(job, now() + 5000);
    const bot = v.target.channel === 'wecom_bot';
    const prefix = provider.simulated ? (v.lang === 'en' ? '[TEST] ' : '[测试] ') : '';
    const parts = splitMessage(v.text);
    const index = v.part || 0;
    const number = parts.length > 1 ? '(' + (index + 1) + '/' + parts.length + ') ' : '';
    const messageId = store.digest('outbound', job.id, index).slice(0, 32);
    if (bot) await store.transaction((tx) => tx.markSending(job));
    let sent;
    try {
      sent = await channel.send(v.target, prefix + number + parts[index], messageId);
      if (!sent?.id) throw new Error('Missing receipt');
      if (index + 1 < parts.length) return store.transaction((tx) => tx.nextPart(job, now()));
      if (v.stage === 'human' && channel.handoff) await channel.handoff(v.target);
    } catch (e) {
      if (bot || e.permanent || job.attempts >= 4) return hold(job, 'notification');
      return finish(job, now() + 1000 * 2 ** job.attempts);
    }
    await store.transaction(async (tx) => {
      if (v.stage === 'awaiting_confirmation') {
        const latest = await tx.get('conversation', job.stream, true);
        const state = latest.state;
        if (state.id === v.session_id && state.stage === v.stage && state.revision === v.revision) {
          state.delivered = { revision: state.revision, at: now(), id: sent.id };
          await tx.put('conversation', job.stream, latest);
        }
      }
      await tx.finish(job);
    });
  }

  async function write(job, record, account) {
    // A process might have stopped between dispatch and persistence of the response.
    if (record.status === 'sending') {
      await event(record, { status: 'pending_verification' });
      return finish(job);
    }
    if (record.status !== 'queued') return finish(job);
    if (channel.canResume) {
      const conv = await store.transaction((tx) => tx.get('conversation', job.stream));
      if (offline(conv.target)) return finish(job, now() + 5000);
      if (!(await channel.canResume(conv.target))) return hold(job, 'channel-takeover');
    }
    if (record.operation === 'submit') {
      let candidates;
      try {
        candidates = await searchRoutes(record.slots, account, provider, now());
      } catch {
        return hold(job, 'provider-unavailable');
      }
      if (!candidates.options.some((row) => isDeepStrictEqual(row, record.slots.route)))
        return hold(job, 'route-changed');
      const missing = await reviewRequirements(record.slots, account, provider).catch(() => null);
      if (!missing || missing.length) return hold(job, 'review-required', missing);
    } else if (!provider.supplement || !record.original?.reference) return hold(job, 'supplement-review');
    const reserved = await store.transaction(async (tx) => {
      const conv = await tx.get('conversation', job.stream, true);
      const latest = await tx.get('request', record.request_id, true);
      if (
        latest.status !== 'queued' ||
        conv.state.request_id !== record.request_id ||
        conv.state.stage !== 'ready_to_submit' ||
        !validBinding(store, bindings, conv, record) ||
        !isDeepStrictEqual(conv.state.slots, record.slots)
      )
        return false;
      if (record.operation === 'supplement') {
        // Lock the same chain as the receipt handler. An old review must never
        // authorize a supplement after the original changed or was rejected.
        const chain = await tx.get('application', record.original.request_id, true);
        if (chain?.latest !== record.material_request_id || chain?.version !== record.original.version ||
            chain?.application_no !== record.original.reference) return false;
        const prior = await tx.get('request', chain.latest, true);
        if (prior?.status !== 'needs_info' || prior.assignment !== record.assignment ||
            prior.stream !== job.stream || prior.application_no !== record.original.reference) return false;
      }
      conv.state.stage = 'submitting';
      await tx.put('conversation', job.stream, conv);
      await tx.put('request', record.request_id, { ...latest, status: 'sending' });
      return true;
    });
    if (!reserved) return hold(job, 'review-required');
    const { request_id, revision, slots, operation, original, previous_request_id } = record;
    let reply;
    try {
      reply = await provider[operation](
        { request_id, revision, slots, original, ...(previous_request_id ? { previous_request_id } : {}) },
        { account: account.account, userId: account.userId }
      );
      await event(record, reply);
    } catch {
      const current = await store.transaction((tx) => tx.get('request', request_id));
      if (current?.status === 'sending') await event(record, { status: 'pending_verification' });
    }
    return finish(job);
  }
  async function lookup(job, r, a) {
    if (!['pending_verification', 'submitted'].includes(r.status) || r.booking_no) return finish(job);
    if (!provider.lookup) return hold(job, 'verify');
    let reply;
    try {
      reply = await provider.lookup(
        { request_id: r.request_id, status: r.status, application_no: r.application_no, original: r.original },
        { account: a.account, userId: a.userId }
      );
      if (reply) await event(r, reply);
    } catch {
      /* Read-only lookup may be retried while the outcome is unresolved. */
    }
    const current = await store.transaction((tx) => tx.get('request', r.request_id));
    if (current.status !== r.status || current.booking_no) return finish(job);
    if (job.attempts >= 12) return hold(job, 'verify');
    return finish(job, now() + Math.min(3600000, 60000 * 2 ** job.attempts));
  }
  async function handle(job) {
    if (job.kind === 'notify') return send(job);
    if (job.kind === 'inbound') {
      const { input, scope, timestampTrusted } = job.value;
      if (!input || scope !== candidateScope(store, bindingsFor(bindings, input))) return finish(job);
      if (offline(input)) return finish(job, now() + 5000);
      if (channel.canResume && !(await channel.canResume(input))) return finish(job);
      await service.message(input, { timestampTrusted });
      return finish(job);
    }
    if (job.kind === 'sync') {
      await channel.sync(job.value);
      return finish(job);
    }
    const { record, account } = await store.transaction(async (tx) => {
      const record = await tx.get('request', job.value.request_id);
      const conv = await tx.get('conversation', job.stream);
      return { record, account: validBinding(store, bindings, conv, record) };
    });
    if (!account) return hold(job, 'authorization');
    if (job.kind === 'write') return write(job, record, account);
    return lookup(job, record, account);
  }
  return {
    async runOnce() {
      const time = now();
      const job = await store.transaction(async (tx) => {
        if (time - lastHeartbeat >= 10000) {
          await tx.put('health', 'worker', { at: time, connected: channel.connected?.() ?? true });
        }
        return tx.claim(time, kinds);
      });
      if (time - lastHeartbeat >= 10000) lastHeartbeat = time;
      if (!job) return false;
      await handle(job);
      return true;
    },
  };
}
