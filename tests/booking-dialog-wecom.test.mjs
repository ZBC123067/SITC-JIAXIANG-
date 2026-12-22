import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import wecomCrypto from '@wecom/crypto';
import { openDialogStore } from '../server/booking-dialog/store.mjs';
import { createWecom } from '../server/booking-dialog/wecom.mjs';
import { createDialogServer } from '../server/booking-dialog/http.mjs';
import { createDialogService } from '../server/booking-dialog/service.mjs';
import { createMockProvider } from '../server/booking-dialog/provider.mjs';
import { createWorker } from '../server/booking-dialog/worker.mjs';

const now = () => Date.parse('2098-01-01T00:00:00Z');
const seconds = now() / 1000;
const kf = {
  corpId: 'corp',
  openKfid: 'kf',
  secret: 'test-secret',
  token: 'callback-token',
  encodingAESKey: randomBytes(32).toString('base64').slice(0, -1),
};
const bot = { botId: 'bot', secret: 'sdk-test' };
const signed = (text, timestamp = seconds, corp = kf.corpId) => {
  const encrypted = wecomCrypto.encrypt(kf.encodingAESKey, text, corp);
  const nonce = '42';
  const msg_signature = wecomCrypto.getSignature(kf.token, String(timestamp), nonce, encrypted);
  return {
    body: '<xml><Encrypt><![CDATA[' + encrypted + ']]></Encrypt></xml>',
    params: new URLSearchParams({ timestamp, nonce, msg_signature, echostr: encrypted }),
  };
};
const event = signed(
  '<xml><Event><![CDATA[kf_msg_or_event]]></Event><Token><![CDATA[sync-token]]></Token><OpenKfId><![CDATA[kf]]></OpenKfId></xml>'
);
const incoming = {
  origin: 3,
  open_kfid: 'kf',
  external_userid: 'guest',
  send_time: seconds,
  msgtype: 'text',
  msgid: 'in-1',
  text: { content: '我要订舱' },
};
async function fixture(t, reply) {
  const store = await openDialogStore({ encryptionKey: randomBytes(32) });
  t.after(() => store.close());
  const calls = [];
  const sdk = new EventEmitter();
  sdk.connect = () => {
    sdk.isConnected = true;
  };
  sdk.disconnect = () => {
    sdk.isConnected = false;
  };
  sdk.sendMessage = async (id, msg) => {
    calls.push({ path: 'bot', id, msg });
    return { errcode: 0, headers: { req_id: 'ack' } };
  };
  const request = async (url, init) => {
    const path = new URL(url).pathname;
    const input = init.body && JSON.parse(init.body);
    calls.push({ path, input });
    if (path === '/cgi-bin/gettoken') return Response.json({ access_token: 'mock-token', expires_in: 7200 });
    const value = reply?.(path, input);
    if (value) return Response.json(value);
    return Response.json({ errcode: 0, msgid: input?.msgid, service_state: 1 });
  };
  const bindings = [
    { channel: 'wecom_kf', channel_account: 'kf', sender_id: 'guest' },
    { channel: 'wecom_bot', channel_account: 'bot', sender_id: 'staff' },
  ].map((x) => ({ ...x, account: 'office', customer: x.sender_id, region: 'ID', userId: 'operator' }));
  const channel = createWecom({ kf, bot, now, store, request, sdk, bindings });
  const opts = { channel, now, store, provider: createMockProvider(), tenant: 'corp', bindings };
  const service = createDialogService({ ...opts, canResume: channel.canResume });
  const worker = createWorker({ ...opts, service });
  const drain = async () => {
    for (let i = 0; i < 20; i++) if (!(await worker.runOnce())) return;
    assert.fail('queue still active');
  };
  return { channel, calls, sdk, drain, service, store };
}

test('signed URL verification accepts the right enterprise and rejects forged, expired or wrong-tenant callbacks', async (t) => {
  const { channel, service } = await fixture(t);
  const server = createDialogServer({
    service,
    channel,
    tokens: { messages: 'm'.repeat(32), results: 'r'.repeat(32) },
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise((resolve) => server.close(resolve)));
  const url = 'http://127.0.0.1:' + server.address().port + '/callbacks/wecom/kf?';
  const check = signed('challenge');
  assert.equal(await (await fetch(url + check.params)).text(), 'challenge');
  check.params.set('msg_signature', 'invalid');
  for (const q of [check, signed('challenge', seconds - 600), signed('challenge', seconds, 'other')]) {
    assert.equal((await fetch(url + q.params)).status, 403);
  }
  assert.equal((await fetch(url + event.params, { method: 'POST', body: event.body })).status, 200);
});

test('page cursor and duplicate callbacks cannot echo an employee message or create duplicate replies', async (t) => {
  const { channel, drain, calls } = await fixture(t, (path, data) => {
    if (path.endsWith('/sync_msg'))
      return {
        errcode: 0,
        next_cursor: data.cursor ? 'page2' : 'page1',
        has_more: data.cursor ? 0 : 1,
        msg_list: [
          incoming,
          { ...incoming, origin: 5, msgid: 'staff-reply' },
          { ...incoming, external_userid: 'unknown', msgid: 'other' },
        ],
      };
  });
  assert.equal(await channel.callback(event.params, event.body), 'success');
  await channel.callback(event.params, event.body);
  await drain();
  const delivered = calls.filter((x) => x.path.endsWith('/send_msg'));
  assert.equal(delivered.length, 1);
  assert.equal(delivered[0].input.touser, 'guest');
  assert.match(delivered[0].input.text.content, /\n1\. 起运港\n2\. 最终目的港\n3\. 希望开航日期/);
  assert.deepEqual(
    calls.filter((x) => x.path.endsWith('/sync_msg')).map((x) => x.input.cursor || ''),
    ['', 'page1']
  );
  assert.equal(calls.filter((x) => x.path.endsWith('/gettoken')).length, 1);
});

test('bot reconnects do not duplicate subscriptions, private text replies are English and group alerts contain no details', async (t) => {
  const { channel, sdk, drain, calls } = await fixture(t);
  await channel.start();
  sdk.emit('reconnecting', 1);
  sdk.emit('authenticated');
  sdk.emit('authenticated');
  assert.equal(sdk.listenerCount('message.text'), 1);
  const msg = {
    body: {
      msgid: 'bot-m1',
      aibotid: 'bot',
      chattype: 'single',
      from: { userid: 'staff' },
      create_time: seconds,
      msgtype: 'text',
      text: { content: 'I want to book a shipment' },
    },
  };
  sdk.emit('message.text', msg);
  sdk.emit('message.text', msg);
  sdk.emit('message.text', {
    body: {
      ...msg.body,
      msgid: 'bot-m2',
      chattype: 'group',
      chatid: 'group-1',
      text: { content: 'Book Jakarta to Shanghai' },
    },
  });
  await channel.flush();
  await drain();
  const delivered = calls.filter((x) => x.path === 'bot');
  assert.equal(delivered.length, 2);
  assert.equal(delivered[0].id, 'staff');
  assert.match(delivered[0].msg.markdown.content, /Port of loading\n2\. Final destination port/);
  assert.equal(delivered[1].id, 'group-1');
  assert.doesNotMatch(delivered[1].msg.markdown.content, /Jakarta|Shanghai/);
  await channel.stop();
  assert.equal(sdk.isConnected, false);
});

test('human service state and expired reply windows block automated contact', async (t) => {
  const { channel, calls } = await fixture(t, (path) =>
    path.endsWith('/get') ? { errcode: 0, service_state: 3 } : null
  );
  const target = { channel: 'wecom_kf', channel_account: 'kf', sender_id: 'guest' };
  assert.equal(await channel.canResume(target), false);
  await assert.rejects(channel.send(target, 'answer', 'id'), { permanent: true });
  assert.equal(
    calls.some((x) => x.path.endsWith('/send_msg')),
    false
  );
});

test('non-success channel codes do not acknowledge a review and transfer uses the original customer identity', async (t) => {
  const { channel, calls } = await fixture(t, (path) => (path.endsWith('/send_msg') ? { errcode: 95002 } : null));
  const target = { channel: 'wecom_kf', channel_account: 'kf', sender_id: 'guest' };
  await assert.rejects(channel.send(target, 'answer', 'id'), { permanent: true });
  await channel.handoff(target);
  const transfer = calls.find((x) => x.path.endsWith('/trans'));
  assert.equal(transfer.input.external_userid, 'guest');
  assert.equal(transfer.input.service_state, 2);
});

test('standalone simulator boots on loopback, rejects production mode and exercises real HTTP before dispatch', async (t) => {
  const { startDialog } = await import('../server/booking-dialog/main.mjs');
  const config = {
    mode: 'simulation',
    tenant: 'local',
    bindings: [
      {
        channel: 'wecom_kf',
        channel_account: 'kf',
        sender_id: 'demo',
        userId: 'op',
        account: 'office',
        customer: 'example',
        region: 'ID',
        version: '1',
      },
    ],
    tokens: { messages: 'a'.repeat(32), results: 'b'.repeat(32) },
    key: randomBytes(32).toString('base64'),
    port: 0,
  };
  await assert.rejects(startDialog({ ...config, mode: 'production' }), /simulation/);
  await assert.rejects(startDialog({ ...config, tokens: { messages: 'token' } }), /credentials/);
  const delivered = [];
  const app = await startDialog(config, {
    send: async (target, text, id) => {
      delivered.push(text);
      return { id };
    },
    interval: 20,
  });
  t.after(() => app.close());
  assert.match(app.origin, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.deepEqual(await (await fetch(app.origin + '/health/ready')).json(), { ready: true });
  const result = await fetch(app.origin + '/api/booking-dialog/v1/messages', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + config.tokens.messages, 'content-type': 'application/json' },
    body: JSON.stringify({
      channel: 'wecom_kf',
      channel_account: 'kf',
      sender_id: 'demo',
      message_id: 'm1',
      text: 'I need a booking',
      sent_at: new Date().toISOString(),
    }),
  });
  assert.equal((await result.json()).stage, 'collecting');
  for (let i = 0; i < 50 && !delivered.length; i++) await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal(delivered.length, 1);
});

test('worker health indicates a stalled dispatcher and never exposes conversations or tokens', async (t) => {
  const { demoConfig, startDialog } = await import('../server/booking-dialog/main.mjs');
  let time = now();
  const config = { ...demoConfig(), port: 0 };
  const app = await startDialog(config, { manual: true, now: () => time });
  t.after(() => app.close());
  const health = () => fetch(app.origin + '/health/worker');
  assert.equal((await health()).status, 503);
  await app.worker.runOnce();
  const ok = await health();
  assert.equal(ok.status, 200);
  const data = await ok.json();
  assert.equal(data.ready, true);
  assert.equal(data.jobs_due, 0);
  assert.equal(data.tasks, 0);
  assert.doesNotMatch(JSON.stringify(data), /customer|sender|token|account|operator/);
  time += 120000;
  assert.equal((await health()).status, 503);
});

test('channel opt-in, deployment credentials and per-region binding have to be explicit before starting', async () => {
  const { demoConfig, verifyConfig } = await import('../server/booking-dialog/main.mjs');
  const config = { ...demoConfig(), connectionString: 'postgresql://127.0.0.1/dialog', enableWecomTest: false };
  assert.doesNotThrow(() => verifyConfig(config, 'worker'));
  assert.throws(() => verifyConfig({ ...config, enableWecomTest: 'false', kf }, 'api'));
  assert.throws(() => verifyConfig({ ...config, enableWecomTest: true, kf }, 'api'));
  assert.throws(() => verifyConfig({ ...config, bindings: [...config.bindings, config.bindings[0]] }, 'api'));
  assert.throws(() => verifyConfig({ ...config, key: undefined }, 'api'));
  assert.throws(() => verifyConfig({ ...config, port: 65536 }, 'api'));
  assert.doesNotThrow(() =>
    verifyConfig({ ...config, enableWecomTest: true, kf: { ...kf, openKfid: 'kf-demo' } }, 'api')
  );
});
