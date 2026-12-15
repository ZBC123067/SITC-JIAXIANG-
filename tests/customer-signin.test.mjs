import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

// Run the homepage's actual sign-in and booking gate without loading the map or any external services.
const html = await readFile(new URL('../index.html', import.meta.url), 'utf8');
const source = [
  html.slice(html.indexOf('const sitcAccountPattern'), html.indexOf('function openBookingDrawer')),
  html.slice(html.indexOf('async function requireSignIn'), html.indexOf('$("bookingButton").addEventListener')),
].join('\n');

function signInPage(fetch) {
  const controls = new Map();
  const saved = new Map();
  const $ = id => {
    if (!controls.has(id)) controls.set(id, {
      value: '', dataset: {}, focus() {}, setAttribute() {}, removeAttribute() {},
      classList: { add() {}, remove() {}, toggle() {} },
    });
    return controls.get(id);
  };
  const page = {
    $, fetch, window: {}, state: {}, onlineBooking: null, t: key => key,
    location: new URL('http://127.0.0.1:4173/'), URLSearchParams, CustomEvent, AbortSignal,
    localStorage: {
      getItem: key => saved.get(key), setItem: (key, value) => saved.set(key, value), removeItem: key => saved.delete(key),
    },
    document: { dispatchEvent() {} }, requestAnimationFrame() {}, showToast() {},
  };
  runInNewContext(source, page);
  return { $, saved, auth: page.window.SitcCustomerAuth, submit: () => page.submitCustomerAuth({ preventDefault() {} }) };
}

test('a failed session probe still allows sign-in, retry and resuming the pending booking', async () => {
  const account = { id: 'test-01', sitcLoginId: 'TEST01' };
  const requests = [];
  const { $, saved, auth, submit } = signInPage(async (url, options) => {
    if (options?.method !== 'POST') throw new TypeError('offline');
    requests.push({ url, body: JSON.parse(options.body) });
    if (requests.length === 1) return Response.json({ message: 'Try again' }, { status: 503 });
    return Response.json({ signedIn: true, account });
  });
  let bookings = 0;
  await auth.requireSignIn(() => bookings++);
  $('customerAuthAccount').value = ' test01 ';
  $('customerAuthRemember').checked = true;
  $('customerAuthPassword').value = 'sample';
  await Promise.all([submit(), submit()]);
  assert.deepEqual(requests, [{
    url: './api/ebooking/session', body: { loginId: 'TEST01', password: 'sample', remember: true, intent: 'login' },
  }]);
  assert.equal(auth.signedIn(), false);
  assert.equal(bookings, 0);
  assert.equal(saved.size, 0);
  assert.equal($('customerAuthMessage').textContent, 'Try again');
  assert.equal($('customerAuthSubmitButton').disabled, false);

  $('customerAuthPassword').value = 'sample';
  await submit();
  assert.equal(requests.length, 2);
  assert.equal(auth.account()?.sitcLoginId, account.sitcLoginId);
  assert.equal(bookings, 1);
  assert.equal($('customerAuthPassword').value, '');
  assert.deepEqual([...saved.values()], [account.sitcLoginId]);
});

test('a late signed-out session response cannot overwrite a completed sign-in', async () => {
  const probe = Promise.withResolvers();
  const account = { id: 'test-02', sitcLoginId: 'TEST02' };
  const methods = [];
  const { $, auth, submit } = signInPage((url, { method }) => {
    methods.push(method);
    return method === 'GET' ? probe.promise : Response.json({ signedIn: true, account });
  });
  const pending = auth.requireSignIn();
  auth.open();
  $('customerAuthAccount').value = account.sitcLoginId;
  $('customerAuthPassword').value = 'sample';
  await submit();
  assert.deepEqual(methods, ['GET', 'POST']);
  assert.equal(auth.signedIn(), true);
  probe.resolve(Response.json({ account: null }));
  await pending;
  assert.equal(auth.account()?.sitcLoginId, account.sitcLoginId);
});

test('an invalid response or a different account cannot unlock a protected action', async () => {
  const responses = [
    new Response('<html>Static site</html>'),
    Response.json({ signedIn: true, account: { id: 'other', sitcLoginId: 'OTHER01' } }),
  ];
  const { $, saved, auth, submit } = signInPage((url, options) => {
    if (options.method === 'GET') return Response.json({ account: null });
    assert.equal(options.mode, 'same-origin');
    assert.equal(options.redirect, 'error');
    return responses.shift();
  });
  let opened = false;
  await auth.requireSignIn(() => { opened = true; });
  $('customerAuthAccount').value = 'TEST01';
  $('customerAuthRemember').checked = true;
  for (const message of ['signInUnavailable', 'signInIncomplete']) {
    $('customerAuthPassword').value = 'sample';
    await submit();
    assert.equal($('customerAuthMessage').textContent, message);
    assert.equal(auth.signedIn(), false);
    assert.equal(opened, false);
    assert.equal(saved.size, 0);
  }
});
