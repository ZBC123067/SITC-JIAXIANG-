import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { openDialogStore } from '../server/booking-dialog/store.mjs';
import { createDialogServer } from '../server/booking-dialog/http.mjs';
import { createDialogService } from '../server/booking-dialog/service.mjs';

const key = randomBytes(32);
const provider = {
  async search(q, actor) {
    assert.equal(actor.userId, 'verified');
    return { sailings: [{ ...q, id: '1', vessel: 'SUN', voyage: '001N', etd: q.startDate, bookable: true,
      status: 'Space', bookingEnabled: true }] };
  },
};
const bindings = ['client1', 'client2'].map((sender_id) => ({
  sender_id,
  channel: 'wecom_kf',
  channel_account: 'kf',
  customer: sender_id,
  account: 'office',
  region: 'ID',
  userId: 'verified',
  version: '1',
}));
const tokens = {
  messages: 'm'.repeat(32),
  results: 'r'.repeat(32),
  operators: [{ id: 'staff', token: 's'.repeat(32), accounts: ['office'] }],
};
let seq = 0;
const msg = (text, sender_id = 'client1') => ({
  channel: 'wecom_kf',
  channel_account: 'kf',
  sender_id,
  message_id: String(++seq),
  sent_at: new Date().toISOString(),
  text,
});
const request = 'Jakarta to Shanghai, ETD 2099-01-08, 2x40HC, commodity: secret-chairs, dry cargo, 9000kg';

async function setup(t, dataDir) {
  const store = await openDialogStore({ encryptionKey: key, dataDir });
  const service = createDialogService({ store, provider, bindings, tenant: 'test' });
  const server = createDialogServer({ service, tokens });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await new Promise((resolve) => server.close(resolve));
    await store.close();
  };
  t.after(close);
  const call = async (path, body, token = tokens.messages) => {
    const reply = await fetch('http://127.0.0.1:' + server.address().port + path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(reply.headers.get('cache-control'), 'no-store');
    return { status: reply.status, body: await reply.json() };
  };
  return {
    service,
    store,
    close,
    call,
    send: async (data) => (await call('/api/booking-dialog/v1/messages', data)).body,
  };
}
const base = '/api/booking-dialog/v1/';

test('private endpoints reject forged context and separate results, operators and message ingress', async (t) => {
  const { call } = await setup(t);
  const unauthorized = await call(base + 'messages', msg(request), 'not-a-token');
  assert.equal(unauthorized.status, 401);
  assert.equal((await call(base + 'results', {})).status, 401);
  assert.equal((await call(base + 'messages', msg(request), tokens.results)).status, 401);
  assert.equal(
    (await call(base + 'messages', { ...msg(request), account: 'other', confirmed: true, slots: {} })).status,
    400
  );
  assert.equal((await call(base + 'messages', { ...msg('确认'), sent_at: 'tomorrow' })).status, 400);
  assert.equal((await call(base + 'messages', msg('a'.repeat(70000)))).status, 413);
  assert.equal((await call(base + 'tasks')).status, 401);
  assert.equal((await call('/health/ready')).status, 200);
  const unbound = await call(base + 'messages', msg(request, 'unbound'));
  assert.equal(unbound.body.stage, 'human');
  assert.ok(!unbound.body.booking_payload);
});

test('encrypted state survives restart and repeated inbound delivery, a second sender cannot confirm it', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'booking-dialog-'));
  try {
    const a = await setup(t, dir);
    const first = msg(request);
    const [one, two] = await Promise.all([a.send(first), a.send(first)]);
    const review = one.duplicate ? two : one;
    const duplicate = one.duplicate ? one : two;
    assert.equal(review.stage, 'awaiting_confirmation');
    assert.equal(duplicate.duplicate, true);
    assert.ok(!duplicate.booking_payload);
    const raw = await a.store.query('SELECT * FROM sitc_private.dialog_records');
    assert.doesNotMatch(JSON.stringify(raw.rows), /secret-chairs|client1/);
    await a.close();
    const b = await setup(t, dir);
    const other = await b.send(msg('确认', 'client2'));
    assert.ok(!other.booking_payload);
    assert.doesNotMatch(JSON.stringify(other), /secret-chairs/);
    const stale = await b.send(msg('Confirm'));
    assert.equal(stale.session_id, review.session_id);
    assert.ok(!stale.booking_payload);
    assert.equal(stale.slots.fields.commodity, 'secret-chairs');
    const edit = await b.send(msg('change quantity to 3'));
    assert.equal(edit.slots.containers[0].quantity, '3');
    assert.equal((await b.send(first)).duplicate, true);
    await b.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('handoff freezes the bot until scoped resolution and never preserves earlier approval', async (t) => {
  const { send, call } = await setup(t);
  await send(msg(request));
  assert.equal((await send(msg('human'))).stage, 'human');
  assert.equal((await send(msg('confirm'))).ask_content, '');
  const staff = tokens.operators[0].token;
  const { body } = await call(base + 'tasks', undefined, staff);
  assert.equal(body.tasks.length, 1);
  const path = base + 'tasks/' + body.tasks[0].id + '/resolve';
  assert.equal((await call(path, { revision: 3, action: 'resume' }, staff)).status, 409);
  assert.equal((await call(path, { revision: 1, action: 'resume' }, staff)).status, 200);
  assert.equal((await call(path, { revision: 1, action: 'resume' }, staff)).status, 409);
  assert.ok(!(await send(msg('Confirm'))).booking_payload);
});

test('cancel clears the conversation and a new booking starts without stale data', async (t) => {
  const { send } = await setup(t);
  const old = await send(msg(request));
  const cancelled = await send(msg('cancel'));
  assert.equal(cancelled.stage, 'cancelled');
  const fresh = await send(msg('我要订舱'));
  assert.notEqual(fresh.session_id, old.session_id);
  assert.equal(fresh.slots.fields.commodity, undefined);
});

test('the previous customer’s draft is never revealed after reassignment', async (t) => {
  const { send } = await setup(t);
  await send(msg(request));
  bindings[0].customer = 'replacement';
  try {
    const next = await send(msg('Confirm'));
    assert.ok(!next.booking_payload);
    assert.doesNotMatch(JSON.stringify(next), /secret-chairs/);
    assert.equal(next.stage, 'human');
  } finally {
    bindings[0].customer = 'client1';
  }
});

test('group messages never echo customer details. Unrelated messages cannot create tasks', async (t) => {
  const { send, call } = await setup(t);
  const group = await send({ ...msg(request), chat_id: 'room' });
  assert.doesNotMatch(JSON.stringify(group), /secret-chairs/);
  assert.match(group.ask_content, /private chat/);
  const unrelated = await send(msg('What is the weather like?'));
  assert.equal(unrelated.ask_content, '');
  const { body } = await call(base + 'tasks', undefined, tokens.operators[0].token);
  assert.equal(body.tasks.length, 0);
});

test('a restarted process with a different encryption key is rejected before it can hide saved drafts', async (t) => {
  const dataDir = await mkdtemp(join(tmpdir(), 'dialog-key-'));
  t.after(() => rm(dataDir, { force: true, recursive: true }));
  const { close, send } = await setup(t, dataDir);
  await send(msg(request));
  await close();
  await assert.rejects(async () => {
    const wrong = await openDialogStore({ encryptionKey: randomBytes(32), dataDir });
    await wrong.close();
  }, /key/i);
});
