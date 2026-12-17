// An isolated browser profile, fictitious credentials and intercepted HTTP only.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
  : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
const page = await browser.newPage({ serviceWorkers: 'block', locale: 'zh-CN', viewport: { width: 1360, height: 900 } });
page.setDefaultTimeout(6500);
const site = 'http://127.0.0.1:19571';
// A newly registered account has no booking region until one is chosen under My SITC account.
const account = { id: randomUUID(), sitcLoginId: 'DEMO-MY-01', region: null, sessionSaved: true };
const draft = { loginId: account.sitcLoginId, password: 'test-only-' + randomUUID() };
const errors = [], submissions = [];
let active = null, known = false, verificationDone = false, status = 'valid';
let checks = 0, viewers = 0, logins = 0, bookings = 0;
const byId = id => page.locator('#' + id);
const remember = byId('customerAuthRemember');
const submit = byId('customerAuthSubmitButton');
const registration = byId('customerRegistration');
const password = byId('customerAuthPassword');
const login = byId('customerAuthAccount');
const readDraft = () => page.evaluate(() => window.SitcRegistration.read());
const waitSignedIn = () => page.waitForFunction(() => window.SitcCustomerAuth.signedIn());
const openAccount = async () => {
  if (!await byId('customerAccountBackdrop').isVisible()) {
    if (await byId('mobileMoreButton').isVisible()) {
      await byId('mobileMoreButton').click();
      await page.locator('#mobileMoreBackdrop [data-action=ebooking]').click();
    } else await byId('customerAccountButton').click();
  }
  await byId('customerAuthForm').waitFor();
};

page.on('pageerror', error => errors.push(error.message));
await page.route('**/*', route => {
  const request = route.request();
  const url = new URL(request.url());
  if (url.origin !== site) return route.abort();
  const path = url.pathname;
  const json = (data, code = 200) => route.fulfill({ json: data, status: code });
  if (path === '/assets/config.js') return route.fulfill({ contentType: 'text/javascript', body: 'window.SITC_CLOUD_CONFIG={}' });
  if (path === '/' || /^\/assets\/[\w./-]+\.(js|css)$/.test(path)) {
    return route.fulfill({ path: fileURLToPath(new URL('../..' + (path === '/' ? '/index.html' : path), import.meta.url)) });
  }
  if (path === '/api/ebooking/session') {
    if (request.method() === 'DELETE') { active = null; return json({ signedIn: false }); }
    if (request.method() === 'GET') return json({ account: active });
    const body = request.postDataJSON();
    submissions.push(body);
    if (!known && body.intent === 'login') return json({ registrationRequired: true, loginId: body.loginId });
    if (!known) return json({ signedIn: false, verification: true, loginId: body.loginId });
    active = account;
    return json({ signedIn: true, account });
  }
  if (path === '/api/ebooking/session/status') {
    if (!verificationDone) return json({ signedIn: false, verification: true });
    active = account;
    known = true;
    return json({ signedIn: true, account });
  }
  if (path === '/api/ebooking/accounts') return json({ accounts: active ? [active] : [] });
  if (path.endsWith('/viewer/frame')) return json({ width: 1, height: 1, image: 'R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=' });
  if (path.endsWith('/viewer/input')) return json({ ok: true });
  if (path.startsWith('/api/ebooking/accounts/' + account.id + '/')) {
    if (path.endsWith('/status')) {
      checks++;
      if (status === 'unverified') return json({ code: 'ebooking-identity-unverified', message: 'Check failed' }, 502);
      return json({ account, open: true, signedIn: status === 'valid', verification: status === 'verification' });
    }
    if (path.endsWith('/viewer')) {
      viewers++;
      return json({ signedIn: status === 'valid', verification: status === 'verification', loginIdFilled: true });
    }
    if (path.endsWith('/viewer/login')) {
      logins++;
      status = 'verification';
      return json({ signedIn: false, verification: true });
    }
    if (path.endsWith('/bookings')) { bookings++; return json({ bookings: [] }); }
    return json({ receipts: [], total: 0 });
  }
  if (path.startsWith('/api/sitc/')) return json({ ports: [], sailings: [], enabled: true });
  if (path.startsWith('/data/')) return json({ type: 'FeatureCollection', features: [], paths: {} });
  return route.abort();
});

try {
  await page.goto(site);
  // Forget must win over a pending save. No JSON password, exported key, or unauthenticated ciphertext.
  assert.equal(await page.evaluate(async details => {
    const store = window.SitcRegistration;
    await Promise.all([store.save(details), store.clear()]);
    return store.read();
  }, draft), null);
  // A region kept by an older draft is dropped: registration no longer asks for one.
  await page.evaluate(details => window.SitcRegistration.save({ ...details, region: 'MY' }), draft);
  assert.deepEqual(await readDraft(), draft);
  assert.equal(await page.evaluate(async () => {
    const db = await new Promise(resolve => {
      const req = indexedDB.open('sitc-ebooking-registration');
      req.onsuccess = () => resolve(req.result);
    });
    const tx = db.transaction('registration', 'readwrite');
    const store = tx.objectStore('registration');
    const key = store.get('key'), record = store.get('draft');
    record.onsuccess = () => {
      new Uint8Array(record.result.data)[0] ^= 1;
      store.put(record.result, 'draft');
    };
    await new Promise(resolve => { tx.oncomplete = resolve; });
    db.close();
    return !key.result.extractable && key.result.algorithm.name === 'AES-GCM' && record.result.data instanceof ArrayBuffer;
  }), true);
  assert.equal(await readDraft(), null);

  for (const action of ['change', 'back', 'forget']) {
    await page.evaluate(details => window.SitcRegistration.save(details), draft);
    await page.reload();
    await openAccount();
    await registration.waitFor();
    assert.equal(await password.inputValue(), draft.password);
    if (action === 'change') await login.fill('OTHER-DEMO');
    if (action === 'back') await byId('customerRegistrationBack').click();
    if (action === 'forget') await byId('customerAuthForget').click();
    assert.equal(await registration.isVisible(), false);
    assert.equal(await password.inputValue(), '', action + ' must remove the old password');
    assert.equal(await readDraft(), null);
    await byId('closeCustomerAccountButton').click();
  }

  await openAccount();
  await login.fill(draft.loginId);
  await password.fill(draft.password);
  await remember.check();
  await password.press('Enter');
  await registration.waitFor();
  assert.equal(await login.inputValue(), draft.loginId);
  assert.equal(await password.inputValue(), draft.password);
  assert.equal(await remember.isChecked(), true);
  // Registration asks only for the SITC sign-in. The booking region is chosen after signing in.
  assert.equal(await registration.locator('input, select').count(), 0, 'Registration must not ask for a booking region');
  assert.match(await registration.textContent(), /我的 SITC 账号/);
  await page.waitForFunction(() => document.activeElement?.id === 'customerAuthSubmitButton');
  assert.equal(submissions.length, 1);
  await password.fill(draft.password + '-edited');
  assert.equal(await readDraft(), null, 'Do not keep the old draft or save a partial password during editing');
  await password.blur();
  assert.equal((await readDraft())?.password, draft.password + '-edited');
  await password.fill(draft.password);
  await password.blur();
  await page.waitForFunction(async secret => (await window.SitcRegistration.read())?.password === secret, draft.password);
  assert.deepEqual(await readDraft(), draft);
  assert.equal(await page.evaluate(secret => [localStorage, sessionStorage].every(s => !JSON.stringify(s).includes(secret)), draft.password), true);
  await byId('closeCustomerAccountButton').click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await openAccount();
  await registration.waitFor();
  assert.equal(await password.inputValue(), draft.password);
  assert.equal(await remember.isChecked(), true);
  assert.deepEqual(submissions.map(x => x.intent), ['login'], 'Reopening a draft must not register or log in');
  for (const lang of ['zh-CN', 'en']) {
    if (lang === 'en') await byId('languageButton').evaluate(el => el.click());
    assert.equal(await page.locator('html').getAttribute('lang'), lang);
    assert.match(await submit.textContent(), lang === 'en' ? /Register/ : /注册/);
    assert.match(await byId('customerAuthMessage').textContent(), lang === 'en' ? /Sign in/ : /登录/);
    for (const [width, theme] of [[1360, 'light'], [841, 'dark'], [390, 'light'], [390, 'dark']]) {
      await page.setViewportSize({ width, height: 900 });
      await page.evaluate(theme => { document.documentElement.dataset.theme = theme; }, theme);
      const overflow = await page.locator('#customerAuthForm, #customerRegistration, .customer-account-card').evaluateAll(
        nodes => nodes.filter(el => el.scrollWidth > el.clientWidth + 1).map(el => el.id || el.className));
      assert.deepEqual(overflow, [], 'Registration overflow at ' + width + ' in ' + lang);
      if (process.env.SITC_TEST_SCREENSHOTS) {
        const file = ['registration', lang, width, theme].join('-') + '.png';
        await page.screenshot({ path: join(process.env.SITC_TEST_SCREENSHOTS, file), animations: 'disabled' });
      }
    }
  }
  await page.setViewportSize({ width: 1360, height: 900 });
  await remember.uncheck();
  assert.equal(await readDraft(), null);
  await remember.check();
  await page.waitForFunction(async () => Boolean(await window.SitcRegistration.read()));
  await submit.click();
  await byId('customerSignInVerify').waitFor();
  assert.equal(await password.inputValue(), '');
  assert.deepEqual(submissions.map(x => x.intent), ['login', 'register']);
  assert.deepEqual(submissions[1], { ...draft, remember: true, intent: 'register' });
  assert.equal(viewers + logins, 0);
  const backgroundCheck = page.waitForResponse(response => response.url().endsWith('/accounts/' + account.id + '/status'));
  verificationDone = true;
  await waitSignedIn();
  await backgroundCheck;
  assert.equal(await readDraft(), null);
  assert.equal(await registration.isVisible(), false);

  // Background restoration must not open a sign-in window or submit another password.
  const previous = checks;
  await page.reload();
  await waitSignedIn();
  await page.waitForLoadState('networkidle');
  assert.equal(checks, previous + 1);
  assert.equal(viewers + logins, 0);
  await byId('ebookingButton').click();
  await byId('ebookingBookings').waitFor();
  await page.waitForLoadState('networkidle');
  assert.ok(bookings > 0);
  assert.match(await byId('ebookingAccountList').textContent(), /No booking region yet|未选择订舱地区/,
    'A new account shows that its booking region is still to be chosen');
  await byId('closeEbooking').click();

  status = 'unverified';
  await byId('ebookingButton').click();
  await byId('ebookingConnect').click();
  await page.waitForLoadState('networkidle');
  assert.equal(viewers + logins, 0, 'An inconclusive probe must only retry the probe');
  status = 'expired';
  await byId('ebookingConnect').click();
  await byId('ebookingConnect').click();
  await byId('ebookingViewerPassword').fill('test-only-reconnect');
  await byId('ebookingViewerLoginButton').click();
  await byId('ebookingViewerLogin').waitFor({ state: 'hidden' });
  assert.equal(await byId('ebookingViewerPassword').inputValue(), '');
  await byId('closeEbookingViewer').click();
  await byId('ebookingConnect').click();
  await byId('ebookingViewerImage').waitFor();
  await byId('ebookingViewerStatus').filter({ hasText: /slider|滑块/i }).waitFor();
  assert.equal(await byId('ebookingViewerLogin').isVisible(), false);
  assert.equal(viewers, 2);
  assert.equal(logins, 1);
  status = 'valid';
  await byId('ebookingViewerDialog').waitFor({ state: 'hidden' });
  await byId('closeEbooking').click();
  await byId('customerAccountButton').click();
  await byId('customerSignOutButton').click();
  await byId('customerAccountBackdrop').waitFor({ state: 'hidden' });
  await openAccount();
  assert.equal(await password.inputValue(), '');
  await login.fill(draft.loginId);
  await password.fill(draft.password);
  await submit.click();
  await waitSignedIn();
  assert.deepEqual(submissions.map(x => x.intent), ['login', 'register', 'login']);
  assert.equal(await registration.isVisible(), false);
  assert.deepEqual(errors, []);
  console.log('e-booking registration, encrypted drafts, session restoration and verification passed');
} finally {
  await browser.close();
}
