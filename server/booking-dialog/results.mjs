import runtime from '../vendor/sitc-materials/runtime.cjs';
import { prompt, summary, t } from './messages.mjs';
import { turn } from './dialog.mjs';

const { core } = runtime;
const supported = new Set(['submitted', 'booking_number_issued', 'needs_info', 'pending_verification', 'failed']);
const noUpdate = new Set([
  'fields.pol',
  'fields.pod',
  'fields.vessel',
  'fields.etd',
  'fields.etdRaw',
  'fields.testOnly',
]);
const defaultFields = new Set(
  core.FIELD_DEFS.filter((x) => x.path.startsWith('fields.') && !noUpdate.has(x.path)).map((x) => x.path)
);
const validId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(v);
const safeText = (v) =>
  typeof v === 'string' &&
  v.length <= 250 &&
  !/[\x00-\x1f]|cookie|bearer |token=|password|secret|https?:|验证码|密码/i.test(v);
const safeReason = (v) =>
  safeText(v) ||
  (v &&
    typeof v === 'object' &&
    !Array.isArray(v) &&
    Object.keys(v).every((k) => ['en', 'zh'].includes(k) && safeText(v[k])));
const localized = (v, lang) =>
  typeof v === 'string' ? ((lang === 'zh') === /\p{Script=Han}/u.test(v) ? v : '') : v?.[lang];

export function validateResult(event, problem) {
  if (
    !event ||
    !validId(event.request_id) ||
    !validId(event.event_id) ||
    !Number.isSafeInteger(event.revision) ||
    (event.version != null && !validId(event.version) &&
      !(Number.isSafeInteger(event.version) && event.version >= 0)) ||
    !supported.has(event.status) ||
    (event.reason && !safeReason(event.reason)) ||
    (event.application_no != null &&
      (typeof event.application_no !== 'string' || !/^EGBK[A-Z0-9-]{1,60}$/.test(event.application_no))) ||
    (event.booking_no != null &&
      (typeof event.booking_no !== 'string' || !/^BKSIT[A-Z0-9-]{1,59}$/.test(event.booking_no))) ||
    (event.booking_no && !['submitted', 'booking_number_issued'].includes(event.status)) ||
    (event.status === 'booking_number_issued' && !event.booking_no) ||
    (event.status === 'needs_info' &&
      (!Array.isArray(event.missing) ||
        !event.missing.length ||
        event.missing.length > 50 ||
        event.missing.some(
          (x) => !x || !safeText(x.path) || !x.path || x.path.length > 100 || (x.reason && !safeReason(x.reason))
        )))
  ) {
    throw problem(400, 'invalid-result');
  }
}

export function supplementState(record, event) {
  const extra = {};
  for (const { path, reason } of event.missing) {
    if (!defaultFields.has(path)) return null;
    extra[path] = {
      rejected: core.getPath(record.slots, path),
      reason: {
        zh: localized(reason, 'zh') || '业务端要求复核',
        en: localized(reason, 'en') || 'Required by the booking office',
      },
    };
  }
  const state = {
    slots: structuredClone(record.slots),
    defaults: record.defaults,
    sources: record.sources,
    id: record.session_id,
    binding: record.account,
    revision: record.revision + 2,
    stage: 'collecting',
    missing: Object.keys(extra),
    extra,
    ambiguous: {},
    lang: record.lang,
  };
  if (record.application_no || event.existing === true || record.operation === 'supplement') {
    if (!record.application_no) return null;
    state.material_request_id = record.request_id;
    state.baseline = structuredClone(record.slots);
    state.original = {
      request_id: record.original?.request_id || record.request_id,
      reference: record.application_no,
      version: event.version ?? record.revision,
      allowed: Object.keys(extra),
    };
  } else if (event.existing === false) state.previous_request_id = record.request_id;
  return state;
}

function feedback(r, e, alreadyIssued) {
  const l = r.lang;
  const title = summary(r.slots, l);
  const ref = r.application_no ? t(l, '申请号 ', 'Application number ') + r.application_no : '';
  const booking = !alreadyIssued && r.booking_no ? t(l, '正式订舱号 ', 'Booking number ') + r.booking_no : '';
  const lines = (...items) => items.filter(Boolean).join('\n');
  switch (e.status) {
    case 'submitted':
      if (r.operation === 'supplement')
        return lines(
          booking,
          ref,
          title,
          t(
            l,
            '原申请补料已提交，后续确认信息将另行通知',
            'Supplement submitted. We’ll notify you separately once it’s confirmed.'
          )
        );
      return lines(
        booking,
        ref,
        title,
        t(
          l,
          '订舱已提交，后续确认信息将另行通知',
          'Booking submitted. We’ll notify you separately once it’s confirmed.'
        )
      );
    case 'booking_number_issued':
      return lines(booking, ref, title);
    case 'failed':
      return lines(
        title,
        ref,
        t(l, '本次订舱未成功。', 'Booking unsuccessful.'),
        localized(e.reason, l) ||
          t(
            l,
            '业务端未提供可显示的原因，将由人工核对。',
            'No displayable reason was provided. An agent will review it.'
          )
      );
    case 'pending_verification':
      return lines(
        title,
        t(l, '本票提交结果还在核对中，请勿重复提交。', 'We’re verifying the submission. Please do not submit again.')
      );
  }
}

export function createResultHandler({ store, bindings, now, problem, validBinding, notify, task }) {
  // Application and booking numbers are owned by the complete chain of original
  // request and supplements, and cannot be claimed by a second booking.
  async function claimNumber(tx, account, number, root) {
    if (!number) return;
    const key = store.digest('number', account, number);
    if (await tx.put('number', key, { root }, true)) return;
    if ((await tx.get('number', key, true)).root !== root) throw problem(409, 'wrong-receipt');
  }
  return async (event) => {
    validateResult(event, problem);
    const time = now();
    return store.transaction(async (tx) => {
      const initial = await tx.get('request', event.request_id);
      if (!initial) throw problem(404, 'request-not-found');
      const conv = await tx.get('conversation', initial.stream, true);
      const source = await tx.get('request', event.request_id, true);
      const root = source.original?.request_id || source.request_id;
      const chain = (await tx.get('application', root, true)) || { latest: root };
      const alreadyIssued = chain.booking_no;
      const status = event.status;
      if (
        source.revision !== event.revision ||
        (event.account != null && event.account !== source.account) ||
        (event.application_no && chain.application_no && event.application_no !== chain.application_no) ||
        (event.booking_no && alreadyIssued && event.booking_no !== alreadyIssued)
      )
        throw problem(409, 'wrong-receipt');
      if (!(await tx.put('event', store.digest('event', root, event.event_id), { time }, true)))
        return { duplicate: true };
      if (status === 'booking_number_issued' && alreadyIssued === event.booking_no) return { duplicate: true };
      // The carrier may continue to address the root request after a supplement.
      // Apply its next material request to the last accepted data, never a pending edit.
      const materialUpdate = status === 'needs_info' || status === 'failed';
      const useLatest = (event.booking_no || materialUpdate) && source.request_id === root && root !== chain.latest;
      const r = useLatest ? await tx.get('request', chain.latest, true) : source;
      const id = r.request_id;
      const before = r.status;
      const newerMaterial = status === 'needs_info' && event.version != null &&
        String(event.version) !== String(chain.version);
      if (materialUpdate && event.version != null && chain.businessVersion != null) {
        const prior = String(chain.businessVersion);
        const next = String(event.version);
        if ((/^\d+$/.test(prior) && /^\d+$/.test(next) && BigInt(next) < BigInt(prior)) ||
            (status === 'needs_info' && prior === next && before !== 'needs_info'))
          throw problem(409, 'stale-result');
      }
      if (
        (materialUpdate && before === 'needs_info' && id !== chain.latest) ||
        r.status === 'queued' ||
        r.status === 'blocked' ||
        r.status === 'failed' ||
        (r.status === 'needs_info' && !event.booking_no && !materialUpdate) ||
        (r.status === 'submitted' && status === 'pending_verification') ||
        (r.booking_no && status === 'failed')
      )
        throw problem(409, 'stale-result');
      if (
        (r.booking_no &&
          event.booking_no === r.booking_no &&
          ['submitted', 'booking_number_issued'].includes(status)) ||
        (r.status === status && !newerMaterial &&
          !event.booking_no &&
          (!event.application_no || r.application_no === event.application_no))
      )
        return { duplicate: true };
      await claimNumber(tx, r.account, event.application_no, root);
      await claimNumber(tx, r.account, event.booking_no, root);
      if (event.application_no) chain.application_no = event.application_no;
      if (event.booking_no) chain.booking_no = event.booking_no;
      if (chain.application_no) r.application_no = chain.application_no;
      if (chain.booking_no && ['submitted', 'booking_number_issued'].includes(status))
        r.booking_no = chain.booking_no;
      r.status = status === 'booking_number_issued' ? 'submitted' : status;
      if (before === 'needs_info' && event.booking_no) r.status = 'needs_info';
      if (status === 'needs_info') {
        chain.version = event.version ?? r.revision;
        if (event.version != null) chain.businessVersion = event.version;
      }
      if (['needs_info', 'submitted'].includes(r.status)) chain.latest = id;
      await tx.put('application', root, chain);
      r.updated_at = time;
      await tx.put('request', id, r);
      const replacesDraft = materialUpdate && (conv.state.original?.request_id === root ||
        conv.state.previous_request_id === root) &&
        ['collecting', 'awaiting_confirmation', 'ready_to_submit'].includes(conv.state.stage);
      if (replacesDraft && conv.state.stage === 'ready_to_submit') {
        const pending = await tx.get('request', conv.state.request_id, true);
        if (pending?.status === 'queued')
          await tx.put('request', pending.request_id, { ...pending, status: 'blocked' });
      }
      if (materialUpdate && conv.waiting) delete conv.waiting[r.application_no || root];
      const active = (conv.state.request_id === id || replacesDraft) && conv.state.stage !== 'human';
      const follow = {
        id: r.session_id,
        request_id: id,
        revision: r.revision,
        lang: r.lang,
        slots: r.slots,
        stage: r.status,
        binding: r.account,
      };
      const recipient = { assignment: r.assignment, customer: r.customer };
      if (status === 'needs_info') {
        follow.unresolved = event.missing.map(({ path }) => path);
        follow.material = event.missing.map(({ path, reason }) => ({ path, ...(reason ? { reason } : {}) }));
      }
      if (!validBinding(store, bindings, conv, r) || conv.state.stage === 'human') {
        await task(tx, { ...conv, ...recipient, state: follow }, 'receipt-review', time, r.account);
        return { held: true };
      }
      if (!active && conv.state.stage === 'awaiting_confirmation') {
        // Invalidate a queued or in-flight review as well as a delivered one.
        conv.state.revision++;
        delete conv.state.delivered;
      }
      let reply;
      if (status === 'needs_info') {
        const draft = supplementState(r, event);
        if (!draft || (!draft.original && (event.existing !== false || before === 'submitted'))) {
          await task(tx, { ...conv, ...recipient, state: follow }, 'unmapped-material', time, r.account);
          if (active) {
            conv.state.stage = 'human';
            delete conv.state.delivered;
          }
          reply = turn(
            { ...follow, stage: 'human' },
            'human',
            t(
              r.lang,
              '原申请需要补充资料，正在请求人工核对。',
              'An agent will review the missing information for this request.'
            )
          );
        } else {
          if (!draft.original) await tx.remove('fingerprint', r.fingerprint);
          const ref = r.application_no || r.request_id;
          const header = t(r.lang, '请补充原申请 ', 'Additional details for ') + ref;
          draft.supplementRef = ref;
          if (active || ['submitted', 'failed', 'cancelled', 'idle'].includes(conv.state.stage)) {
            draft.revision = Math.max(draft.revision, (conv.state.revision || 0) + 1);
            Object.assign(conv, recipient, { state: draft });
            reply = turn(draft, null, header + '\n' + prompt(draft));
          } else {
            (conv.waiting ||= {})[ref] = { state: draft, ...recipient };
            delete conv.state.delivered;
            reply = turn(
              follow,
              null,
              header +
                '\n' +
                t(
                  r.lang,
                  '回复“补料 ' + ref + '”切换到原申请。',
                  'Reply “supplement ' + ref + '” to switch to this application.'
                )
            );
          }
        }
      } else {
        if (active) {
          conv.state.stage = r.status;
          if (replacesDraft) {
            conv.state.request_id = id;
            delete conv.state.delivered;
            delete conv.state.approval;
          }
        }
        if (status === 'failed' && !localized(event.reason, r.lang))
          await task(tx, { ...conv, ...recipient, state: follow }, 'failure', time, r.account);
        reply = turn(follow, null, feedback(r, event, alreadyIssued));
        if ((r.status === 'submitted' && !r.booking_no) || r.status === 'pending_verification') {
          await tx.enqueue('lookup', r.stream, { request_id: id }, time + 60000);
        }
      }
      await tx.put('conversation', conv.stream, conv);
      await notify(tx, { ...conv, ...recipient, state: follow }, reply, time);
      return reply;
    });
  };
}
