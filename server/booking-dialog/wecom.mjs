import { timingSafeEqual } from 'node:crypto';
import { WSClient } from '@wecom/aibot-node-sdk';
import crypto from '@wecom/crypto';
import { bindingsFor, candidateScope, problem, validateMessage } from './service.mjs';

const permanent = () => Object.assign(new Error('Channel unavailable for this recipient'), { permanent: true });
const deny = () => problem(403, 'invalid-callback');
const host = 'https://qyapi.weixin.qq.com/cgi-bin/';
const tag = (xml, name) => {
  const match = xml.match(
    new RegExp('<' + name + '>\\s*(?:<!\\[CDATA\\[([^\\]]*)\\]\\]>|([^<]*))\\s*</' + name + '>')
  );
  return match?.[1] || match?.[2]?.trim() || '';
};

function verify(params, body, kf, now) {
  if (!kf) throw deny();
  const timestamp = params.get('timestamp'),
    nonce = params.get('nonce'),
    signature = params.get('msg_signature');
  const encrypted = body === null ? params.get('echostr') : tag(body, 'Encrypt');
  if (
    !/^\d{10}$/.test(timestamp) ||
    Math.abs(now / 1000 - Number(timestamp)) > 300 ||
    !nonce ||
    nonce.length > 128 ||
    !encrypted ||
    !/^[a-f\d]{40}$/.test(signature) ||
    !/^[\w+/]+=*$/.test(encrypted)
  )
    throw deny();
  const expected = crypto.getSignature(kf.token, timestamp, nonce, encrypted);
  if (!timingSafeEqual(Buffer.from(expected), Buffer.from(signature))) throw deny();
  try {
    const decoded = crypto.decrypt(kf.encodingAESKey, encrypted);
    if (decoded.id !== kf.corpId) throw deny();
    return decoded.message;
  } catch {
    throw deny();
  }
}

function client(kf, request, now) {
  let token,
    expires = 0;
  return async function api(method, body, retry = true) {
    const opts = { signal: AbortSignal.timeout(9000), redirect: 'error' };
    if (!token || expires <= now()) {
      const url = new URL('gettoken', host);
      url.searchParams.set('corpid', kf.corpId);
      url.searchParams.set('corpsecret', kf.secret);
      const reply = await request(url, opts);
      if (!reply.ok) throw new Error('WeCom token unavailable');
      const data = await reply.json();
      if (!data.access_token || data.errcode) throw new Error('WeCom token rejected');
      token = data.access_token;
      expires = now() + Math.max(0, Number(data.expires_in || 7200) - 120) * 1000;
    }
    const url = new URL('kf/' + method, host);
    url.searchParams.set('access_token', token);
    const res = await request(url, {
      ...opts,
      signal: AbortSignal.timeout(10000),
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) throw new Error('WeCom request failed');
    const data = await res.json();
    if ([40014, 42001].includes(data.errcode) && retry) {
      token = null;
      return api(method, body, false);
    }
    if ([95001, 95002, 95018, 95019, 48002].includes(data.errcode)) throw permanent();
    if (data.errcode !== 0) throw new Error('WeCom rejected request');
    return data;
  };
}

export function createWecom({ store, kf, bot, sdk, request = fetch, now = Date.now, bindings }) {
  const api = kf && client(kf, request, now);
  const syncKey = kf && store.digest('kf', kf.corpId, kf.openKfid);
  const allowed = (target) => bindingsFor(bindings, target).length > 0;
  const botClient =
    bot &&
    (sdk ||
      new WSClient({
        botId: bot.botId,
        secret: bot.secret,
        maxReconnectAttempts: -1,
        logger: {
          debug() {},
          info() {},
          warn() {},
          error() {
            console.error('WeCom bot connection error');
          },
        },
      }));
  let pending = Promise.resolve(),
    started = false;

  async function callback(params, body) {
    const xml = verify(params, body, kf, now());
    if (body === null) return xml;
    if (tag(xml, 'Event') !== 'kf_msg_or_event' || tag(xml, 'OpenKfId') !== kf.openKfid) throw deny();
    const token = tag(xml, 'Token');
    if (!token) throw deny();
    await store.transaction(async (tx) => {
      if (await tx.put('callback', store.digest(syncKey, params.get('msg_signature')), { at: now() }, true)) {
        await tx.enqueue('sync', syncKey, { token }, now());
      }
    });
    return 'success';
  }

  async function enqueue(tx, input, timestampTrusted = true) {
    // A simulation account is explicitly allow-listed. Never send test messages to other users.
    if (!allowed(input)) return;
    try {
      validateMessage(input, now());
    } catch {
      return;
    }
    const stream = store.digest('incoming', input.channel, input.channel_account, input.sender_id, input.chat_id);
    if (await tx.put('inbound', store.digest(stream, input.message_id), { at: now() }, true))
      await tx.enqueue(
        'inbound',
        stream,
        { input, timestampTrusted, scope: candidateScope(store, bindingsFor(bindings, input)) },
        now()
      );
  }

  async function sync({ token }) {
    for (let page = 0; page < 10; page++) {
      const cursor = (await store.transaction((tx) => tx.get('cursor', syncKey)))?.next;
      const result = await api('sync_msg', { cursor, token, limit: 200, open_kfid: kf.openKfid });
      if (
        !Array.isArray(result.msg_list) ||
        !result.next_cursor ||
        (result.has_more && result.next_cursor === cursor)
      )
        throw new Error('Invalid sync cursor');
      const done = await store.transaction(async (tx) => {
        const saved = await tx.get('cursor', syncKey, true);
        if (saved?.next !== cursor) return false;
        for (const m of result.msg_list) {
          if (m.origin !== 3 || m.open_kfid !== kf.openKfid || m.msgtype !== 'text' || !Number.isInteger(m.send_time))
            continue;
          await enqueue(tx, {
            channel: 'wecom_kf',
            channel_account: m.open_kfid,
            sender_id: m.external_userid,
            message_id: m.msgid,
            sent_at: new Date(m.send_time * 1000).toISOString(),
            text: m.text?.content,
          });
        }
        await tx.put('cursor', syncKey, { next: result.next_cursor });
        return !result.has_more;
      });
      if (done) return;
    }
    await store.transaction((tx) => tx.enqueue('sync', syncKey, { token }, now()));
  }

  function onMessage({ body: m }) {
    if (
      !m ||
      m.aibotid !== bot.botId ||
      !['single', 'group'].includes(m.chattype) ||
      (m.chattype === 'group' && !m.chatid)
    )
      return;
    const timestampTrusted = Number.isInteger(m.create_time) && m.create_time > 0 && m.create_time < 1e10;
    const created = timestampTrusted ? m.create_time * 1000 : now();
    const input = {
      channel: 'wecom_bot',
      channel_account: m.aibotid,
      sender_id: m.from?.userid,
      message_id: m.msgid,
      text: m.text?.content,
      sent_at: new Date(created).toISOString(),
      ...(m.chattype === 'group' ? { chat_id: m.chatid } : {}),
      // An unidentifiable quote cannot authorize a booking.
      ...(m.quote ? { reply_to: m.quote.msgid || 'unknown-quote' } : {}),
    };
    pending = pending
      .then(() => store.transaction((tx) => enqueue(tx, input, timestampTrusted)))
      .catch(() => console.error('WeCom message persistence failed'));
  }
  const identity = (target) => ({ open_kfid: target.channel_account, external_userid: target.sender_id });
  async function canResume(target) {
    if (!allowed(target)) return false;
    if (target.channel === 'wecom_bot')
      return target.channel_account === bot?.botId && (!started || botClient.isConnected);
    if (!api || target.channel_account !== kf.openKfid) return false;
    const data = await api('service_state/get', identity(target));
    return [0, 1].includes(data.service_state);
  }
  async function handoff(target) {
    if (target.channel === 'wecom_kf' && kf && allowed(target) && target.channel_account === kf.openKfid) {
      await api('service_state/trans', { ...identity(target), service_state: 2 });
    }
  }
  async function send(target, text, id) {
    if (!allowed(target)) throw permanent();
    if (target.channel === 'wecom_bot') {
      if (!botClient || target.channel_account !== bot.botId) throw permanent();
      if (!botClient.isConnected) throw new Error('WeCom bot disconnected');
      const reply = await botClient.sendMessage(target.chat_id || target.sender_id, {
        msgtype: 'markdown',
        markdown: { content: text.replace(/([<>])/g, (_, c) => (c === '<' ? '&lt;' : '&gt;')) },
      });
      if (reply?.errcode !== 0) throw new Error('Bot send unconfirmed');
      return { id: reply.body?.msgid || reply.headers?.req_id };
    }
    if (!(await canResume(target))) throw permanent();
    const result = await api('send_msg', {
      touser: target.sender_id,
      open_kfid: kf.openKfid,
      msgid: id,
      msgtype: 'text',
      text: { content: text },
    });
    return { id: result.msgid };
  }

  async function start() {
    if (!botClient || started) return;
    started = true;
    botClient.on('message.text', onMessage);
    botClient.on('error', () => console.error('WeCom bot error'));
    botClient.on('disconnected', () => console.error('WeCom bot disconnected'));
    await botClient.connect();
  }
  async function stop() {
    if (started) {
      botClient.off('message.text', onMessage);
      botClient.disconnect();
      started = false;
    }
    await pending;
  }
  return {
    callback,
    sync,
    send,
    canResume,
    handoff,
    start,
    stop,
    flush: () => pending,
    connected: () => !botClient || botClient.isConnected,
  };
}
