import assert from 'node:assert/strict';
import test from 'node:test';
import { createSitcClient, SitcApiError, siteText, sitcOrigin } from '../server/sitc-api-client.mjs';

const json = (body, { status = 200, cookies = [] } = {}) => {
  const headers = new Headers({ 'content-type': 'application/json' });
  for (const cookie of cookies) headers.append('set-cookie', cookie);
  return new Response(JSON.stringify(body), { status, headers });
};

function client(answer, { token = 'TOKEN-1', cookies = 'Booking-Token=TOKEN-1' } = {}) {
  const calls = [], stored = [], refused = [];
  const session = { token: () => token, cookies: () => cookies, store: headers => stored.push(...headers), refuse: value => refused.push(value) };
  const api = createSitcClient({ session, requestProvider: async (url, options) => {
    calls.push({ url: new URL(url), ...options });
    return typeof answer === 'function' ? answer(calls.length, options) : answer;
  } });
  return { api, calls, stored, refused };
}

const kind = expected => error => error instanceof SitcApiError && error.kind === expected;

test('A request goes only to SITC with this account\'s token, cookies and no redirect', async () => {
  const { api, calls, stored } = client(json({ success: true, data: [1] }, { cookies: ['route=A; Path=/'] }));
  assert.deepEqual(await api.data('/ebusiness/autocomplete/queryListCode', { query: { type: 'EQUIPMENT', ids: ['A', 'B'], none: undefined } }), [1]);
  const [call] = calls;
  assert.equal(call.url.href, `${sitcOrigin}/api/ebusiness/autocomplete/queryListCode?type=EQUIPMENT&ids=A&ids=B`);
  assert.equal(call.headers.Authorization, 'TOKEN-1');
  assert.equal(call.headers.Cookie, 'Booking-Token=TOKEN-1');
  assert.equal(call.redirect, 'error');
  assert.equal(call.credentials, 'omit');
  assert.deepEqual(stored, ['route=A; Path=/']);
  for (const path of ['//evil.example/x', '/../x', '/1']) await assert.rejects(api.request(path), TypeError);
  await assert.rejects(api.exchange('https://evil.example/api/x'), TypeError);
  assert.equal(calls.length, 1);
});

test('Without a token nothing is sent to SITC', async () => {
  const { api, calls } = client(json({ success: true }), { token: '' });
  await assert.rejects(api.request('/ebusiness/cdmContainerType/queryAll'), kind('login'));
  assert.equal(calls.length, 0);
});

test('SITC\'s answers are told apart and never retried', async () => {
  const cases = [
    [json({ success: false, errorCode: 10000 }), 'login'],
    [json({}, { status: 401 }), 'login'],
    [json({ code: 429 }, { status: 500 }), 'verification'],
    [json({ code: 429 }), 'verification'],
    [json({}, { status: 429 }), 'busy'],
    [json({ success: false, errorMessages: ['起运港无权限'] }), 'refused'],
    [json({ success: false, errorMessages: ['远端服务调用异常:Filter threw Exception'] }), 'unavailable'],
    [json({ success: false, errorMessages: '舱位不足' }, { status: 500 }), 'refused'],
    [json({ message: 'x' }, { status: 502 }), 'unavailable'],
    [new Response('<html></html>', { status: 200 }), 'unavailable'],
    [new Response('bad gateway', { status: 502 }), 'unavailable'],
  ];
  for (const [answer, expected] of cases) {
    const { api, calls, refused } = client(answer);
    await assert.rejects(api.request('/ebusiness/x', { method: 'POST', body: {} }), kind(expected), expected);
    assert.equal(calls.length, 1);
    assert.equal('verify-flag' in calls[0].headers, false);
    // Only an ended sign-in makes the token useless.
    assert.deepEqual(refused, expected === 'login' ? ['TOKEN-1'] : []);
  }
});

test('A lost or late answer is reported as unknown', async () => {
  const lost = client(() => { throw new TypeError('fetch failed'); });
  await assert.rejects(lost.api.request('/ebusiness/x'), kind('unavailable'));
  const late = client((_, { signal }) => new Promise((_, reject) => { signal.addEventListener('abort', () => reject(signal.reason)); }));
  const failure = await late.api.request('/ebusiness/x', { timeout: 20 }).catch(error => error);
  assert.equal(failure.kind, 'unavailable');
  assert.equal(failure.unsent, false);
  assert.match(failure.message, /超时/);
  assert.equal(late.calls.length, 1);
});

test('Only a request whose connection never opened is sent again', async () => {
  const refused = cause => Object.assign(new TypeError('fetch failed'), { cause });
  const recovered = client(count => {
    if (count === 1) throw refused({ code: 'UND_ERR_CONNECT_TIMEOUT' });
    return json({ success: true, data: 7 });
  });
  assert.equal(await recovered.api.data('/ebusiness/x', { method: 'POST', body: {} }), 7);
  assert.equal(recovered.calls.length, 2);
  const down = client(() => { throw refused({ errors: [{ syscall: 'connect', code: 'ETIMEDOUT' }] }); });
  const failure = await down.api.request('/ebusiness/x').catch(error => error);
  assert.deepEqual([failure.kind, failure.unsent, down.calls.length], ['unavailable', true, 2]);
  const cut = client(() => { throw refused({ code: 'UND_ERR_SOCKET' }); });
  const unknown = await cut.api.request('/ebusiness/x').catch(error => error);
  assert.deepEqual([unknown.kind, unknown.unsent, cut.calls.length], ['unavailable', false, 1]);
});

test('SITC gets at most six requests at a time, and each of them has its turn', async () => {
  let open = 0, most = 0;
  const { api, calls } = client(async count => {
    most = Math.max(most, ++open);
    await new Promise(resolve => { setTimeout(resolve, 2); });
    open -= 1;
    if (count % 7 === 0) throw new TypeError('fetch failed');
    return json({ success: true, data: count });
  });
  const answers = await Promise.allSettled(Array.from({ length: 20 }, () => api.data('/ebusiness/x')));
  assert.deepEqual([most, open, calls.length], [6, 0, 20]);
  assert.equal(answers.filter(({ status }) => status === 'rejected').length, 2);
});

test('SITC\'s message is shown without markup, class names or control characters', async () => {
  assert.equal(siteText('com.sitc.common.BusinessException: 舱位<b>不足</b><br>请改期\u0007'), '舱位 不足\n请改期');
  assert.equal(siteText(['一', null, ' 二 ']), '一；二');
  const { api } = client(json({ success: false, errorMessages: ['乐观锁异常'] }));
  await assert.rejects(api.request('/ebusiness/x'), /请重新打开本票核对/);
});

test('The signed-in user is the one SITC reports', async () => {
  const { api, calls } = client(json({ success: true, sessionAttrs: { loginUser: { accountNo: 'LILY.TH' } } }));
  assert.deepEqual(await api.sessionUser(), { accountNo: 'LILY.TH' });
  assert.equal(calls[0].url.searchParams.get('pageUrl'), '/index.html');
  await assert.rejects(client(json({ success: true, sessionAttrs: { loginUser: null } })).api.sessionUser(), kind('login'));
  await assert.rejects(client(json({ success: true })).api.sessionUser(), kind('unavailable'));
});

test('The code lists are read with or without success and data around them', async () => {
  const lists = { PAID_TYPE: [{ codeValue: '0', displayValue: 'PREPAID' }] }, bare = client(json(lists));
  assert.deepEqual(await bare.api.dictionaries(['PAID_TYPE', 'DOC_SOCRETURN']), lists);
  assert.equal(bare.calls[0].url.searchParams.get('codeTypes'), 'PAID_TYPE,DOC_SOCRETURN');
  assert.deepEqual(await client(json({ success: true, data: lists })).api.dictionaries(['PAID_TYPE']), lists);
  await assert.rejects(client(json({ success: false, errorCode: 10000 })).api.dictionaries(['PAID_TYPE']), kind('login'));
});

test('A file is uploaded once and only a confirmed file ID counts', async () => {
  const { api, calls } = client(json({ code: 1, fileId: 'F-1', fileName: 'msds.pdf' }));
  assert.deepEqual(await api.upload({ bytes: Buffer.from('%PDF'), name: 'msds.pdf', type: 'application/pdf' }), { fileId: 'F-1', fileName: 'msds.pdf' });
  assert.equal(calls[0].body.get('bucket'), 'commerce');
  assert.equal(calls[0].body.get('file').name, 'msds.pdf');
  assert.equal('Content-Type' in calls[0].headers, false);
  await assert.rejects(client(json({ code: 0, errorMessages: ['文件类型不支持'] })).api.upload({ bytes: Buffer.from('x'), name: 'a.pdf' }), /文件类型不支持/);
});
