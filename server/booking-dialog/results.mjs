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
          (x) => !x || typeof x.path !== 'string' || x.path.length > 100 || (x.reason && !safeReason(x.reason))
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
    state.original = {
      request_id: record.original?.request_id || record.request_id,
      reference: record.application_no,
      version: event.version || record.revision,
      allowed: Object.keys(extra),
    };
  }
  return state;
}

function feedback(r, e) {
  const l = r.lang;
  const title = summary(r.slots, l);
  const ref = r.application_no ? t(l, '申请号 ', 'Application number ') + r.application_no : '';
  const booking = r.booking_no ? t(l, '正式订舱号 ', 'Booking number ') + r.booking_no : '';
  const lines = (...items) => items.filter(Boolean).join('\n');
  switch (e.status) {
    case 'submitted':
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
  return async (event) => {
    validateResult(event, problem);
    const time = now();
    return store.transaction(async (tx) => {
      const id = event.request_id;
      const initial = await tx.get('request', id);
      if (!initial) throw problem(404, 'request-not-found');
      const conv = await tx.get('conversation', initial.stream, true);
      const r = await tx.get('request', id, true);
      if (
        r.revision !== event.revision ||
        (event.account && event.account !== r.account) ||
        (event.application_no && r.application_no && event.application_no !== r.application_no) ||
        (event.booking_no && r.booking_no && event.booking_no !== r.booking_no)
      )
        throw problem(409, 'wrong-receipt');
      if (!(await tx.put('event', store.digest('event', id, event.event_id), { time }, true)))
        return { duplicate: true };
      const status = event.status;
      if (
        r.status === 'queued' ||
        r.status === 'blocked' ||
        r.status === 'failed' ||
        r.status === 'needs_info' ||
        (r.status === 'submitted' && status === 'pending_verification') ||
        (r.booking_no && status === 'failed')
      )
        throw problem(409, 'stale-result');
      if (
        (r.booking_no &&
          event.booking_no === r.booking_no &&
          ['submitted', 'booking_number_issued'].includes(status)) ||
        (r.status === status &&
          !event.booking_no &&
          (!event.application_no || r.application_no === event.application_no))
      )
        return { duplicate: true };
      if (event.application_no) r.application_no = event.application_no;
      if (event.booking_no) r.booking_no = event.booking_no;
      r.status = status === 'booking_number_issued' ? 'submitted' : status;
      r.updated_at = time;
      await tx.put('request', id, r);
      const active = conv.state.request_id === id && conv.state.stage !== 'human';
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
      if (!validBinding(store, bindings, conv, r) || conv.state.stage === 'human') {
        await task(tx, { ...conv, ...recipient, state: follow }, 'receipt-review', time, r.account);
        return { held: true };
      }
      let reply;
      if (status === 'needs_info') {
        const draft = supplementState(r, event);
        if (!draft || (!draft.original && event.existing !== false)) {
          await task(tx, { ...conv, ...recipient, state: follow }, 'unmapped-material', time, r.account);
          if (active) conv.state.stage = 'human';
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
        if (active) conv.state.stage = r.status;
        if (status === 'failed' && !localized(event.reason, r.lang))
          await task(tx, { ...conv, ...recipient, state: follow }, 'failure', time, r.account);
        reply = turn(follow, null, feedback(r, event));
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
