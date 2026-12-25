import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { openDialogStore } from '../server/booking-dialog/store.mjs';
import { createDialogService } from '../server/booking-dialog/service.mjs';
import { createMockProvider } from '../server/booking-dialog/provider.mjs';
import { createWorker } from '../server/booking-dialog/worker.mjs';

const order =
  'Book Jakarta to Shanghai, ETD 2099-01-08, 2 x 40HQ, dry cargo, commodity: furniture, gross weight 18 tons';
const zh = '雅加达到上海，2099年1月8日，2个大柜，家具普货，毛重18吨';
const missing = [
  { path: 'fields.hsCode', reason: { zh: '目的港申报需要', en: 'Destination customs declaration' } },
  { path: 'fields.packages', reason: { zh: '核实包装总件数', en: 'Required for the packing list' } },
];
async function fixture(t, options = {}) {
  const store = await openDialogStore({ encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const provider = createMockProvider(options);
  let clock = Date.parse('2098-12-02T01:00:00Z'),
    serial = 0;
  const deliveries = [];
  const channel = {
    async send(target, text, id) {
      deliveries.push({ target, text, id });
      return { id };
    },
  };
  const bindings = ['a', 'b'].map((sender_id) => ({
    sender_id,
    channel: 'wecom_kf',
    channel_account: 'kf',
    region: 'ID',
    account: 'office',
    userId: 'operator',
    version: '1',
    customer: sender_id,
  }));
  const deps = { tenant: 'test', bindings, store, provider, now: () => clock, channel };
  const service = createDialogService(deps);
  const worker = createWorker({ ...deps, service });
  const tick = (ms = 1000) => (clock += ms);
  const say = (text, sender_id = 'a', extra = {}) =>
    service.message({
      channel: 'wecom_kf',
      channel_account: 'kf',
      sender_id,
      text,
      sent_at: new Date(tick()).toISOString(),
      message_id: 'm' + ++serial,
      ...extra,
    });
  async function drain() {
    for (let i = 0; i < 25; i++) if (!(await worker.runOnce())) return;
    assert.fail('worker did not become idle');
  }
  async function confirm(text = order, yes = 'Confirm', user = 'a') {
    const review = await say(text, user);
    assert.equal(review.stage, 'awaiting_confirmation', review.ask_content);
    await drain();
    const confirmed = await say(yes, user);
    assert.equal(confirmed.stage, 'ready_to_submit', confirmed.ask_content);
    return confirmed.booking_payload;
  }
  const event = (p, status, props = {}) =>
    service.result({ request_id: p.request_id, event_id: 'e' + ++serial, revision: p.revision, status, ...props });
  return { provider, service, worker, say, confirm, drain, deliveries, tick, event, channel, store, bindings };
}

test('only a delivered current review can create one submission. First receipt and later booking number stay separate', async (t) => {
  const f = await fixture(t);
  await f.say(order);
  assert.equal((await f.say('yes')).stage, 'awaiting_confirmation');
  await f.drain();
  assert.equal(f.deliveries.length, 1);
  assert.equal(f.provider.calls.submit.length, 0);
  const yes = await f.say('Confirm');
  const p = yes.booking_payload;
  assert.ok(p);
  assert.ok(!(await f.say('Confirm')).booking_payload);
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 1);
  assert.match(f.deliveries.at(-1).text, /Application.*EGBK.*\n.*IDJKT.*CNSHA.*2 × 40HC/s);
  assert.doesNotMatch(f.deliveries.at(-1).text, /BKSIT|订舱号/);
  f.tick(120000);
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /Booking number.*BKSIT/);
  const before = f.deliveries.length;
  await f.event(p, 'booking_number_issued', { booking_no: f.deliveries.at(-1).text.match(/BKSIT[A-Z0-9]+/)[0] });
  await f.drain();
  assert.equal(f.deliveries.length, before);
});

test('two customer bindings share an office without mixing receipts, drafts or messages', async (t) => {
  const f = await fixture(t);
  const p = await f.confirm(zh, '确认');
  await f.drain();
  const application = f.deliveries.at(-1).text.match(/EGBK[A-Z0-9]+/)[0];
  assert.match(f.deliveries.at(-1).text, /订舱已提交，后续确认信息将另行通知/);
  await f.confirm(order.replace('18 tons', '15000 kg'), 'yes', 'b');
  await f.drain();
  await f.say('我要订舱，雅加达到宁波');
  await f.drain();
  await f.event(p, 'booking_number_issued', { application_no: application, booking_no: 'BKSITDEMO55' });
  await f.drain();
  assert.equal(f.deliveries.at(-1).target.sender_id, 'a');
  assert.match(f.deliveries.at(-1).text, /正式订舱号.*BKSITDEMO55/);
  assert.equal((await f.say('2099-02-02')).slots.fields.pod, 'CNNGB');
  assert.doesNotMatch(JSON.stringify(f.deliveries.filter((x) => x.target.sender_id === 'b')), /BKSITDEMO55/);
});

test('business supplementation asks one reason per line, keeps leading zeros, confirms again, and only supplements the original', async (t) => {
  const f = await fixture(t, { submitResult: { status: 'needs_info', application_no: 'EGBKDEMO8', missing } });
  const p = await f.confirm();
  await f.drain();
  const question = f.deliveries.at(-1).text;
  assert.match(
    question,
    /1\. HS code.*6.*Destination customs declaration\n2\. Number of packages.*Required for the packing list/
  );
  assert.doesNotMatch(question, /\p{Script=Han}/u);
  assert.ok(!(await f.say('confirm')).booking_payload);
  await f.say('HS Code: 012345, packages: 12');
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /EGBKDEMO8/);
  const updated = await f.say('confirm');
  assert.equal(updated.booking_payload.operation, 'supplement');
  assert.equal(updated.booking_payload.original.request_id, p.request_id);
  assert.equal(updated.slots.fields.hsCode, '012345');
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 1);
  assert.equal(f.provider.calls.supplement.length, 1);
});

test('unknown write outcome and a lost response trigger only a readback, never another submit', async (t) => {
  const f = await fixture(t, { loseResponse: true });
  await f.confirm();
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /verif|check/i);
  f.tick(180000);
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 1);
  assert.equal(f.provider.calls.lookup.length, 1);
  assert.match(f.deliveries.at(-1).text, /Booking submitted/);
});

test('a durable reservation left after a crash cannot be dispatched a second time', async (t) => {
  const f = await fixture(t);
  const p = await f.confirm();
  await f.store.transaction(async (tx) => {
    const r = await tx.get('request', p.request_id);
    await tx.put('request', p.request_id, { ...r, status: 'sending' });
  });
  await f.drain();
  f.tick(90000);
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
  assert.equal(f.provider.calls.lookup.length, 1);
});

test('a rejected request reports the actual cause, duplicate callbacks and a different revision are blocked', async (t) => {
  const f = await fixture(t, {
    submitResult: { status: 'failed', reason: { zh: '舱位已满', en: 'Space unavailable' } },
  });
  const p = await f.confirm();
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /Space unavailable/);
  assert.doesNotMatch(f.deliveries.at(-1).text, /Booking submitted/);
  await assert.rejects(f.event(p, 'submitted', { revision: p.revision + 1 }), { status: 409 });
  await assert.rejects(f.event(p, 'submitted', { booking_no: 'BKSITFOREIGN' }), { status: 409 });
  await f.drain();
  assert.doesNotMatch(JSON.stringify(f.deliveries), /BKSITFOREIGN/);
});

test('no write after reassignment, revised voyage, or a duplicate booking for the same company', async (t) => {
  const f = await fixture(t);
  await f.confirm();
  f.bindings[0].version = '2';
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
  const g = await fixture(t);
  await g.confirm();
  g.provider.search = async () => ({ sailings: [] });
  await g.drain();
  assert.equal(g.provider.calls.submit.length, 0);
  const h = await fixture(t);
  await h.confirm();
  await h.drain();
  await h.say(order, 'b');
  await h.drain();
  const repeated = await h.say('confirm', 'b');
  assert.ok(!repeated.booking_payload);
  assert.equal(repeated.stage, 'human');
  await h.drain();
  assert.equal(h.provider.calls.submit.length, 1);
});

test('notification failure retries only the notification and requires a delivery acknowledgement for review', async (t) => {
  const f = await fixture(t);
  await f.confirm();
  const send = f.channel.send;
  f.channel.send = async () => {
    throw Error('offline');
  };
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 1);
  f.channel.send = send;
  f.tick(10000);
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 1);
  assert.match(f.deliveries.at(-1).text, /Booking submitted/);
});

test('late material request never overwrites a second draft, returning preserves the new port', async (t) => {
  const f = await fixture(t);
  const initial = await f.confirm();
  await f.drain();
  const app = f.deliveries.at(-1).text.match(/EGBK[A-Z0-9]+/)[0];
  await f.say('新订舱，雅加达到宁波，1个小柜');
  await f.drain();
  await f.event(initial, 'needs_info', { application_no: app, missing });
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /supplement EGBK/);
  const switched = await f.say('supplement ' + app);
  assert.equal(switched.slots.fields.pod, 'CNSHA');
  await f.say('HS code 021356, 30 packages');
  await f.drain();
  const updated = await f.say('Confirm');
  assert.equal(updated.booking_payload.original.reference, app);
  await f.drain();
  const back = await f.say('2099-01-21');
  assert.equal(back.slots.fields.pod, 'CNNGB');
  assert.equal(back.slots.containers[0].type, '20GP');
});

test('a cancellation or unrelated modification while supplementing never creates another application', async (t) => {
  const f = await fixture(t, { submitResult: { status: 'needs_info', application_no: 'EGBKDEMO8', missing } });
  await f.confirm();
  await f.drain();
  const stop = await f.say('change quantity to 7');
  assert.equal(stop.stage, 'human');
  assert.equal(stop.slots.containers[0].quantity, '2');
  await f.say('confirm');
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 1);
  assert.equal(f.provider.calls.supplement.length, 0);
});

test('confirmation quoting a superseded review and a confirmation delivered after 24 hours are invalid', async (t) => {
  const f = await fixture(t);
  await f.say(order);
  await f.drain();
  const first = f.deliveries[0].id;
  await f.say('改成3个大柜');
  await f.drain();
  assert.equal((await f.say('确认', 'a', { reply_to: first })).stage, 'awaiting_confirmation');
  await f.drain();
  f.tick(86401000);
  assert.equal((await f.say('确认')).stage, 'awaiting_confirmation');
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
});

test('late receipt after a different customer is assigned to the channel never leaks a previous number', async (t) => {
  const f = await fixture(t);
  const p = await f.confirm();
  await f.drain();
  await f.event(p, 'booking_number_issued', { booking_no: 'BKSITOTHER' });
  f.bindings[0].customer = 'someone-else';
  await f.drain();
  assert.doesNotMatch(JSON.stringify(f.deliveries), /BKSITOTHER/);
});

test('a callback cannot regress the request, select a different recipient or insert a fake reference', async (t) => {
  const f = await fixture(t);
  const p = await f.confirm();
  await f.drain();
  await assert.rejects(f.event(p, 'submitted', { application_no: 'BKSITWRONG' }), { status: 400 });
  await assert.rejects(f.event(p, 'submitted', { application_no: 'EGBKWRONG' }), { status: 409 });
  await assert.rejects(f.event(p, 'failed', { reason: 'password=hello' }), { status: 400 });
  const first = await f.event(p, 'booking_number_issued', {
    booking_no: 'BKSITNEW',
    event_id: 'unique',
    sender_id: 'b',
  });
  assert.equal(first.stage, 'submitted');
  assert.equal(
    (await f.event(p, 'booking_number_issued', { booking_no: 'BKSITNEW', event_id: 'unique' })).duplicate,
    true
  );
  await f.drain();
  assert.equal(f.deliveries.at(-1).target.sender_id, 'a');
});

test('a customer switching languages during a material request gets only the corresponding reason and keeps the original date', async (t) => {
  const f = await fixture(t, { submitResult: { status: 'needs_info', application_no: 'EGBKDEMO9', missing } });
  await f.confirm();
  await f.drain();
  const chinese = await f.say('件数是 12');
  assert.match(chinese.ask_content, /1\. HS Code.*至少 6 位数字.*目的港申报需要/);
  assert.doesNotMatch(chinese.ask_content, /Destination customs declaration|2\. /);
  const review = await f.say('94036090');
  assert.equal(review.stage, 'awaiting_confirmation');
  assert.match(review.ask_content, /补充原申请 EGBKDEMO9/);
  assert.equal(review.slots.requested_etd, '2099-01-08');
  await f.drain();
  const yes = await f.say('Confirm');
  assert.equal(yes.booking_payload.operation, 'supplement');
  await f.drain();
  assert.doesNotMatch(f.deliveries.at(-1).text, /\p{Script=Han}/u);
});

test('late supplements restore a different regional assignment and preserve the other draft and language', async (t) => {
  const f = await fixture(t);
  f.bindings.push({ ...f.bindings[0], region: 'TH', account: 'thai-office', userId: 'operator-TH' });
  const p = await f.confirm();
  await f.drain();
  const application_no = f.deliveries.at(-1).text.match(/EGBK[A-Z0-9]+/)[0];
  await f.say('新订舱，林查班到宁波，1个小柜');
  await f.drain();
  await f.event(p, 'needs_info', { application_no, missing });
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /^\[TEST\].*EGBK/);
  const switched = await f.say('补料 ' + application_no);
  assert.equal(switched.stage, 'collecting');
  assert.match(switched.ask_content, /目的港申报需要/);
  assert.equal(switched.slots.fields.pol, 'IDJKT');
  await f.say('HS Code 012345，件数 10');
  await f.drain();
  const yes = await f.say('确认');
  assert.equal(yes.booking_payload.account, 'office');
  assert.equal(yes.booking_payload.operation, 'supplement');
  await f.drain();
  const back = await f.say('2099-01-21');
  assert.equal(back.stage, 'collecting');
  assert.equal(back.slots.fields.pol, 'THLCH');
  assert.equal(back.slots.fields.pod, 'CNNGB');
  assert.match(back.ask_content, /货物/);
});

test('confirmed receipt numbers reject stale rejection, invalid types and duplicate late callbacks', async (t) => {
  const f = await fixture(t);
  const p = await f.confirm();
  await f.drain();
  await assert.rejects(f.event(p, 'booking_number_issued', { booking_no: ['BKSITDEMO8'] }), { status: 400 });
  await f.event(p, 'booking_number_issued', { booking_no: 'BKSITDEMO8' });
  await assert.rejects(f.event(p, 'failed', { reason: 'No space' }), { status: 409 });
  assert.equal((await f.event(p, 'submitted', {})).duplicate, true);
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /BKSITDEMO8/);
});

test('a queued review and receipt are withheld after a binding version change even if customer name is unchanged', async (t) => {
  const f = await fixture(t);
  await f.say(order);
  f.bindings[0].version = '2';
  await f.drain();
  assert.equal(f.deliveries.length, 0);
  assert.equal((await f.say('Confirm')).stage, 'human');
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
  const tasks = await f.service.tasks({ accounts: ['office'] });
  assert.ok(tasks.tasks.some((task) => task.reason === 'recipient-changed'));
});

test('an explicit language change after submission sends a modification to an agent in the new language', async (t) => {
  const f = await fixture(t);
  await f.confirm();
  await f.drain();
  const next = await f.say('改成3个大柜');
  assert.equal(next.intent, 'human');
  assert.match(next.ask_content, /人工/);
  assert.equal(f.provider.calls.submit.length, 1);
});

test('when a human takes over in the channel before dispatch the confirmed ticket is held', async (t) => {
  const f = await fixture(t);
  await f.confirm();
  f.channel.canResume = async () => false;
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
  assert.equal((await f.service.tasks({ accounts: ['office'] })).tasks[0].reason, 'channel-takeover');
});

test('long bilingual reviews preserve line breaks and do not become confirmable after partial delivery', async (t) => {
  const f = await fixture(t);
  const review = await f.say(order.replace('furniture', '椅子'.repeat(980)));
  assert.equal(review.stage, 'awaiting_confirmation');
  const send = f.channel.send;
  let count = 0;
  f.channel.send = async (...args) => {
    if (count++ === 1) throw new Error('part two timed out');
    return send(...args);
  };
  await f.drain();
  assert.ok(Buffer.byteLength(f.deliveries[0].text) <= 2000);
  assert.equal((await f.say('Confirm')).stage, 'awaiting_confirmation');
  f.tick(6000);
  await f.drain();
  assert.ok(f.deliveries.length > 2);
  assert.match(f.deliveries.at(-1).text, /Reply ‘Confirm’/);
  assert.ok(f.deliveries.every((item) => Buffer.byteLength(item.text) <= 2000));
  assert.equal((await f.say('Confirm')).stage, 'ready_to_submit');
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 1);
});

test('a mismatched provider receipt cannot override the request identity or claim a different application', async (t) => {
  const f = await fixture(t, {
    submitResult: { request_id: 'foreign', status: 'submitted', application_no: 'EGBKFOREIGN' },
  });
  await f.confirm();
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /verif/i);
  assert.doesNotMatch(JSON.stringify(f.deliveries), /FOREIGN/);
  const s = await fixture(t, {
    submitResult: { status: 'needs_info', application_no: 'EGBKORIGINAL', missing },
    supplementResult: { status: 'submitted', application_no: 'EGBKDIFFERENT' },
  });
  await s.confirm();
  await s.drain();
  await s.say('HS code 123456, 15 packages');
  await s.drain();
  await s.say('confirm');
  await s.drain();
  assert.equal(s.provider.calls.supplement.length, 1);
  assert.match(s.deliveries.at(-1).text, /verif/i);
  assert.doesNotMatch(JSON.stringify(s.deliveries), /EGBKDIFFERENT/);
});

test('the private request records its verified client, authorization version and field sources without exposing them to chat', async (t) => {
  const f = await fixture(t);
  await f.say(order);
  await f.say('change gross weight to 20000 kg');
  await f.drain();
  const reply = await f.say('confirm');
  const r = await f.store.transaction((tx) => tx.get('request', reply.booking_payload.request_id));
  assert.equal(r.customer, 'a');
  assert.deepEqual(r.actor, { account: 'office', region: 'ID', userId: 'operator', version: '1' });
  assert.equal(r.sources['fields.grossWeight'].type, 'corrected');
  assert.equal(r.sources['fields.shipment'], undefined);
  assert.equal(r.sources['fields.pol'].type, 'provided');
  assert.equal(r.sources['fields.commodityName'].type, 'derived');
  assert.equal(r.sources['fields.transportTerms'].type, 'default');
  assert.equal(r.sources.route.type, 'provider');
  assert.doesNotMatch(reply.ask_content, /operator|office|userId/);
  assert.equal(reply.booking_payload.actor, undefined);
});

test('a failed notification for an older order keeps the original request and operator scope in the manual task', async (t) => {
  const f = await fixture(t);
  const p = await f.confirm();
  await f.drain();
  await f.say('我要订舱');
  await f.drain();
  f.channel.send = async () => {
    throw Object.assign(Error('no delivery window'), { permanent: true });
  };
  await f.event(p, 'booking_number_issued', { booking_no: 'BKSITDEMO99' });
  await f.drain();
  const { tasks } = await f.service.tasks({ accounts: ['office'] });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].request_id, p.request_id);
  assert.equal(tasks[0].customer, 'a');
  assert.match(tasks[0].notification, /BKSITDEMO99/);
  assert.equal((await f.service.tasks({ accounts: ['unassigned'] })).tasks.length, 0);
  assert.equal(f.provider.calls.submit.length, 1);
});

test('customer identity is protected before a port has selected an office, including queued messages', async (t) => {
  const f = await fixture(t);
  const draft = await f.say('Book, commodity: prior-secret, gross weight 18 tons, dry cargo, 2 x 40HC');
  assert.equal(draft.stage, 'collecting');
  f.bindings[0].customer = 'replacement';
  f.bindings[0].version = '2';
  await f.drain();
  assert.doesNotMatch(JSON.stringify(f.deliveries), /prior-secret/);
  const other = await f.say('Jakarta to Shanghai, ETD 2099-01-08');
  assert.equal(other.stage, 'human');
  assert.doesNotMatch(JSON.stringify(other), /prior-secret/);
  assert.ok(!(await f.say('confirm')).booking_payload);
  assert.equal(f.provider.calls.submit.length, 0);
});

test('a correction sent between review and confirmation but received late blocks the queued write', async (t) => {
  const f = await fixture(t);
  await f.say(order);
  await f.drain();
  const earlier = new Date(f.tick()).toISOString();
  const confirmed = await f.say('confirm');
  assert.ok(confirmed.booking_payload);
  const correction = await f.say('Change quantity to 3', 'a', { sent_at: earlier });
  assert.equal(correction.stage, 'human');
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
  assert.doesNotMatch(f.deliveries.at(-1).text, /Booking submitted/);
  const { tasks } = await f.service.tasks({ accounts: ['office'] });
  assert.equal(tasks.length, 1);
  assert.equal(tasks[0].request_id, confirmed.booking_payload.request_id);
});

test('supplement allow-list also catches deletion of a row which was not explicitly rewritten', async (t) => {
  const f = await fixture(t, {
    submitResult: { status: 'needs_info', application_no: 'EGBKBOX', missing: [missing[0]] },
  });
  const p = await f.confirm(order.replace('2 x 40HQ', '2 x 40HQ + 1 x 20GP + 1 x 40GP'));
  assert.equal(p.slots.containers.length, 3);
  await f.drain();
  const edited = await f.say('HS code 012345, change to 2 x 40HQ + 1 x 20GP');
  assert.equal(edited.stage, 'human');
  assert.equal(edited.slots.containers.length, 3);
  await f.say('Confirm');
  await f.drain();
  assert.equal(f.provider.calls.supplement.length, 0);
  assert.equal(f.provider.calls.submit.length, 1);
});

test('net weight and volume answers use the requested field without changing gross weight', async (t) => {
  const f = await fixture(t, {
    submitResult: { status: 'needs_info', application_no: 'EGBKMASS', missing: [{ path: 'fields.netWeight' }] },
  });
  const p = await f.confirm();
  await f.drain();
  const net = await f.say('1000 kg');
  assert.equal(net.slots.fields.netWeight, '1000');
  assert.equal(net.slots.fields.grossWeight, p.slots.fields.grossWeight);
  assert.equal(net.stage, 'awaiting_confirmation');
  await f.drain();
  const supplement = (await f.say('Confirm')).booking_payload;
  await f.drain();
  await f.event(supplement, 'needs_info', { application_no: 'EGBKMASS', missing: [{ path: 'fields.volume' }] });
  await f.drain();
  const cubic = await f.say('12 m³');
  assert.equal(cubic.slots.fields.volume, '12');
  assert.equal(cubic.stage, 'awaiting_confirmation');
  const next = await f.say('总体积 13 立方米');
  assert.equal(next.slots.fields.volume, '13');
  assert.equal(next.stage, 'awaiting_confirmation');
});

test('an upstream number may belong to only one original application within an office', async (t) => {
  const f = await fixture(t, { submitResult: { status: 'submitted' } });
  const first = await f.confirm();
  await f.drain();
  const other = await f.confirm(order.replace('18 tons', '15000 kg'), 'Confirm', 'b');
  await f.drain();
  await f.event(first, 'submitted', { application_no: 'EGBKSAME' });
  await assert.rejects(f.event(other, 'submitted', { application_no: 'EGBKSAME' }), { status: 409 });
  await f.event(first, 'booking_number_issued', { booking_no: 'BKSITSAME' });
  await assert.rejects(f.event(other, 'booking_number_issued', { booking_no: 'BKSITSAME' }), { status: 409 });
  await f.drain();
  assert.doesNotMatch(JSON.stringify(f.deliveries.filter((x) => x.target.sender_id === 'b')), /EGBKSAME|BKSITSAME/);
});

test('one formal number survives supplements and original-request callbacks without a second notification', async (t) => {
  const f = await fixture(t);
  const first = await f.confirm();
  await f.drain();
  const application_no = f.deliveries.at(-1).text.match(/EGBK[A-Z0-9]+/)[0];
  await f.event(first, 'booking_number_issued', { booking_no: 'BKSITFIRST' });
  await f.drain();
  await f.event(first, 'needs_info', { application_no, missing: [missing[0]] });
  await f.drain();
  await f.say('HS Code 022225');
  await f.drain();
  const update = (await f.say('Confirm')).booking_payload;
  await f.drain();
  assert.equal(f.provider.calls.supplement.length, 1);
  f.tick(61000);
  await f.drain();
  assert.equal(f.deliveries.filter((x) => /BKSIT/.test(x.text)).length, 1);
  assert.equal((await f.event(first, 'booking_number_issued', { booking_no: 'BKSITFIRST' })).duplicate, true);
  await assert.rejects(f.event(update, 'booking_number_issued', { booking_no: 'BKSITSECOND' }), { status: 409 });
  assert.equal(f.provider.calls.submit.length, 1);
});

test('an original request can receive a first formal number after its supplement is accepted', async (t) => {
  const f = await fixture(t, {
    submitResult: { status: 'needs_info', application_no: 'EGBKISSUE', missing: [missing[0]] },
  });
  const first = await f.confirm();
  await f.drain();
  await f.say('HS Code 101010');
  await f.drain();
  const update = (await f.say('Confirm')).booking_payload;
  await f.drain();
  await f.event(first, 'booking_number_issued', { booking_no: 'BKSITISSUE', application_no: 'EGBKISSUE' });
  assert.equal((await f.event(update, 'booking_number_issued', { booking_no: 'BKSITISSUE' })).duplicate, true);
  f.tick(62000);
  await f.drain();
  assert.equal(f.deliveries.filter((x) => /BKSIT/.test(x.text)).length, 1);
  assert.match(f.deliveries.at(-1).text, /BKSITISSUE/);
});

test('an existing application without a usable reference requires manual review immediately', async (t) => {
  const f = await fixture(t, { submitResult: { status: 'needs_info', existing: true, missing } });
  await f.confirm();
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /agent/i);
  assert.doesNotMatch(f.deliveries.at(-1).text, /undefined/);
  assert.equal((await f.service.tasks({ accounts: ['office'] })).tasks[0].reason, 'unmapped-material');
  assert.ok(!(await f.say('Confirm')).booking_payload);
  assert.equal(f.provider.calls.submit.length, 1);
});

test('a material notice invalidates the pending delivery of another draft until the customer reviews it again', async (t) => {
  const f = await fixture(t);
  const p = await f.confirm();
  await f.drain();
  const application_no = f.deliveries.at(-1).text.match(/EGBK[A-Z0-9]+/)[0];
  const review = await f.say(order.replace('Shanghai', 'Ningbo'));
  assert.equal(review.stage, 'awaiting_confirmation');
  await f.event(p, 'needs_info', { application_no, missing });
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /supplement EGBK/);
  const late = await f.say('Confirm');
  assert.equal(late.stage, 'awaiting_confirmation');
  assert.ok(!late.booking_payload);
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /NINGBO/);
  assert.equal(f.provider.calls.submit.length, 1);
});

test('contradictory space and disabled or unknown booking buttons block selection and dispatch', async (t) => {
  const f = await fixture(t);
  const search = f.provider.search;
  let flags = { status: 'No Space', availability: 'space', bookingEnabled: true };
  f.provider.search = async (query) => {
    const result = await search(query);
    Object.assign(result.sailings[0], flags);
    return result;
  };
  for (const row of [flags, { availability: 'no-space' }, { bookingEnabled: false }, { bookingEnabled: undefined }]) {
    flags = row;
    const answer = await f.say(order);
    assert.ok(!answer.slots.route);
    await f.say('cancel');
  }
  flags = {};
  await f.confirm();
  flags = { status: 1 };
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
});

test('changes in the business preflight between approval and dispatch block the write', async (t) => {
  const f = await fixture(t);
  let required = [];
  f.provider.review = async () => ({ required });
  await f.confirm();
  required = ['fields.hsCode'];
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
  assert.equal((await f.service.tasks({ accounts: ['office'] })).tasks.length, 1);
});

test('a correction without a verb invalidates the queued approval', async (t) => {
  const f = await fixture(t);
  await f.confirm();
  assert.equal((await f.say('3 x 40HQ, gross weight 20 tons')).stage, 'human');
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
});

test('a second unverifiable reply to the same obsolete review requires assistance', async (t) => {
  const f = await fixture(t);
  await f.say(order);
  await f.drain();
  const stale = { reply_to: 'older' };
  assert.equal((await f.say('Confirm', 'a', stale)).stage, 'awaiting_confirmation');
  await f.drain();
  assert.equal((await f.say('Confirm', 'a', stale)).stage, 'human');
  await f.drain();
  assert.equal(f.provider.calls.submit.length, 0);
});

async function correctionFixture(t) {
  const f = await fixture(t);
  const root = await f.confirm();
  await f.drain();
  await f.event(root, 'needs_info', { missing: [missing[0]], version: 42 });
  await f.drain();
  await f.say('HS Code 101010');
  await f.drain();
  return { ...f, root };
}

test('a rejection under the original request cancels a pending material update', async (t) => {
  const f = await correctionFixture(t);
  await f.event(f.root, 'failed', { reason: 'Request closed' });
  await f.drain();
  assert.match(f.deliveries.at(-1).text, /Request closed/);
  assert.ok(!(await f.say('Confirm')).booking_payload);
  await f.drain();
  assert.equal(f.provider.calls.supplement.length, 0);
});

test('the dispatcher verifies the original application version even after an update is queued', async (t) => {
  const f = await correctionFixture(t);
  assert.equal((await f.say('Confirm')).booking_payload.original.version, 42);
  await f.event(f.root, 'needs_info', { missing: [missing[1]], version: 43 });
  await f.drain();
  assert.equal(f.provider.calls.supplement.length, 0);
  assert.match(f.deliveries.at(-1).text, /packages/i);
});

test('subsequent original-request callbacks use the accepted supplement and reject stale material versions', async (t) => {
  const f = await correctionFixture(t);
  await f.say('Confirm');
  await f.drain();
  assert.equal(f.provider.calls.supplement.length, 1);
  await f.event(f.root, 'needs_info', { missing: [missing[1]], version: 43 });
  await f.drain();
  await assert.rejects(f.event(f.root, 'needs_info', { missing: [missing[0]], version: 42 }), { status: 409 });
  const answer = await f.say('packages: 10');
  assert.equal(answer.slots.fields.hsCode, '101010');
  await f.drain();
  const next = (await f.say('Confirm')).booking_payload;
  assert.equal(next.original.version, 43);
  assert.equal(next.original.request_id, f.root.request_id);
  await f.drain();
  assert.equal(f.provider.calls.supplement.length, 2);
  assert.equal(f.provider.calls.submit.length, 1);
});

test('a new application after explicit non-creation keeps the declined request link', async (t) => {
  const f = await fixture(t, { submitResult: { status: 'needs_info', existing: false, missing: [missing[0]] } });
  const first = await f.confirm();
  await f.drain();
  await f.say('HS Code 123456');
  await f.drain();
  const next = (await f.say('Confirm')).booking_payload;
  assert.equal(next.operation, 'submit');
  assert.equal(next.previous_request_id, first.request_id);
  const saved = await f.store.transaction((tx) => tx.get('request', next.request_id));
  assert.equal(saved.previous_request_id, first.request_id);
});

test('manual review keeps the business field and reason for unmapped material', async (t) => {
  const requested = [{ path: 'fields.inspection', reason: 'Port inspection' }];
  const f = await fixture(t, { submitResult: { status: 'needs_info', application_no: 'EGBKCHECK', missing: requested } });
  await f.confirm();
  await f.drain();
  const { tasks } = await f.service.tasks({ accounts: ['office'] });
  assert.deepEqual(tasks[0].unresolved, ['fields.inspection']);
  assert.deepEqual(tasks[0].material, requested);
});
