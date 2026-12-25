import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createSitcApiSession } from '../server/sitc-api-session.mjs';
import { createSitcSite, day, letter } from './helpers/sitc-site.mjs';

// The browser that shows SITC's sign-in page. signedIn is set where the account holder finishes signing in there, and
// session holds what that page saved.
function signInBrowser(site) {
  const opened = [];
  const createSignIn = options => {
    const browser = { options, open: true, signedIn: false, inputs: [] };
    const state = async () => {
      if (browser.signedIn) await options.saveSession(browser.session || site.session);
      return { open: browser.open, signedIn: browser.signedIn };
    };
    opened.push(browser);
    return {
      status: state,
      async viewerOpen() {
        await mkdir(options.dataDir, { recursive: true });
        return { signedIn: false, loginIdFilled: true };
      },
      viewerLogin: state,
      viewerFrame: async () => ({ image: 'SLIDER' }),
      viewerInput: async event => { browser.inputs.push(event); },
      close: async () => { browser.open = false; },
    };
  };
  return { opened, createSignIn };
}

async function start(t, { site = createSitcSite(), signedIn = false, ...options } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'sitc-session-')), { opened, createSignIn } = signInBrowser(site);
  const store = { session: signedIn ? site.session : undefined };
  const session = createSitcApiSession({ dataDir, requestProvider: site.fetch, createSignIn, expectedLoginId: site.loginId, taskKey: randomBytes(32),
    loadSession: async () => store.session, saveSession: async value => { store.session = value; },
    clearSession: async () => { store.session = undefined; }, ...options });
  t.after(async () => {
    await session.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  return { site, session, opened, store, profile: join(dataDir, 'sign-in') };
}

const criteria = { origin: 'THLCH', destination: 'CNSHA', mode: 'direct', startDate: day(5), region: 'TH', customerText: letter() };

test('opens SITC’s page for signing in only, and works without a browser from then on', async t => {
  const { site, session, opened, store, profile } = await start(t);
  assert.deepEqual(await session.status(), { open: false, signedIn: false });
  await assert.rejects(session.search(criteria), { code: 'assistant-login-required' });
  assert.equal(opened.length, 0);

  assert.deepEqual(await session.viewerOpen({ loginId: site.loginId }), { signedIn: false, loginIdFilled: true });
  assert.deepEqual([opened.length, opened[0].options.dataDir, opened[0].options.expectedLoginId], [1, profile, site.loginId]);
  assert.deepEqual(await session.viewerFrame(), { image: 'SLIDER' });
  await session.viewerInput({ kind: 'mouse', action: 'down', x: 10, y: 10 });
  assert.equal(opened[0].inputs.length, 1);
  assert.deepEqual(await session.status(), { open: true, signedIn: false });
  assert.equal(existsSync(profile), true);

  opened[0].signedIn = true;
  assert.deepEqual(await session.status(), { open: true, signedIn: true });
  assert.equal(opened[0].open, false);
  assert.equal(existsSync(profile), false);
  assert.equal(store.session.cookies[0].name, 'Booking-Token');
  await assert.rejects(session.viewerFrame(), { code: 'assistant-no-page' });
  await assert.rejects(session.viewerInput({ kind: 'key', key: 'Enter' }), { code: 'assistant-no-page' });

  const { sailings } = await session.search(criteria);
  const { id } = await session.prepare({ id: sailings[0].id });
  assert.equal((await session.submit({ id, confirmed: true })).status, 'submitted');
  assert.equal((await session.viewerOpen()).signedIn, true);
  assert.equal(opened.length, 1);
});

test('resumes a saved sign-in and goes on with a prepared booking after a new one', async t => {
  const { site, session, opened } = await start(t, { signedIn: true });
  assert.equal((await session.status()).signedIn, true);
  const { sailings } = await session.search(criteria);
  const { id } = await session.prepare({ id: sailings[0].id });

  site.token = 'second/token=';
  await assert.rejects(session.submit({ id, confirmed: true }), { code: 'assistant-login-required' });
  assert.equal(site.sent('saveWithChild').length, 0);
  assert.equal(opened.length, 0);
  await session.viewerOpen();
  opened[0].signedIn = true;
  assert.equal((await session.viewerLogin({ password: 'typed by the person' })).signedIn, true);
  assert.equal(opened[0].open, false);
  assert.equal((await session.submit({ id, confirmed: true })).status, 'submitted');
  assert.equal(site.sent('saveWithChild').length, 1);
});

test('says so when SITC’s endpoints refuse a sign-in that its page accepted', async t => {
  const { site, session, opened, profile } = await start(t);
  await session.viewerOpen();
  Object.assign(opened[0], { signedIn: true, session: site.session });
  site.token = 'accepted in that browser only';
  await assert.rejects(session.status(), { code: 'ebooking-api-signin', message: /SITC 接口没有认可这次登录/ });
  assert.equal(opened[0].open, false);
  assert.equal(existsSync(profile), false);
  // The next attempt starts on a fresh page.
  await session.viewerOpen();
  assert.equal(opened.length, 2);
});

test('still opens the sign-in page when SITC does not say who is signed in', async t => {
  const { site, session, opened } = await start(t, { signedIn: true });
  site.replies.getSessionAttrsAndNoPermits = () => site.json({ code: 429 }, 500);
  assert.deepEqual(await session.status(), { open: true, signedIn: false, verification: true, signInNeeded: true });
  assert.equal((await session.viewerOpen()).signedIn, false);
  assert.equal(opened.length, 1);
  // Signed in there, and SITC still wants its slider: the person hears why instead of being asked to sign in once more.
  Object.assign(opened[0], { signedIn: true, session: { ...site.session, cookies: [{ ...site.session.cookies[0], value: 'another' }] } });
  site.token = 'another';
  await assert.rejects(session.status(), { code: 'ebooking-identity-unverified', message: /仍要求人工验证/ });
});

test('opens the sign-in page once a search met SITC’s slider, although the sign-in was confirmed just before', async t => {
  const { site, session, opened } = await start(t, { signedIn: true });
  assert.equal((await session.status()).signedIn, true);
  site.replies.queryVoyagePlanPage = () => site.json({ code: 429 }, 500);
  await assert.rejects(session.search(criteria), { status: 409, code: 'assistant-verification-required' });
  const asked = site.calls.length;
  assert.deepEqual(await session.status(), { open: true, signedIn: false, verification: true, signInNeeded: true });
  assert.equal((await session.viewerOpen()).signedIn, false);
  assert.deepEqual([opened.length, site.calls.length], [1, asked]);
});

test('closes a sign-in page that nobody uses or whose window is gone', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const idle = await start(t, { idleLimit: 1000 });
  await idle.session.viewerOpen();
  t.mock.timers.tick(900);
  await idle.session.viewerInput({ kind: 'key', key: 'Tab' });
  t.mock.timers.tick(900);
  assert.equal(idle.opened[0].open, true);
  t.mock.timers.tick(100);
  assert.deepEqual(await idle.session.status(), { open: false, signedIn: false });
  assert.equal(idle.opened[0].open, false);
  assert.equal(existsSync(idle.profile), false);
  await assert.rejects(idle.session.viewerFrame(), { code: 'assistant-no-page' });

  const gone = await start(t);
  await gone.session.viewerOpen();
  gone.opened[0].open = false;
  assert.equal((await gone.session.status()).signedIn, false);
  await assert.rejects(gone.session.viewerFrame(), { code: 'assistant-no-page' });
  await gone.session.viewerOpen();
  assert.equal(gone.opened.length, 2);
  await gone.session.close();
  assert.equal(gone.opened[1].open, false);
});

test('keeps every account to its own sign-in, also when they work at the same time', async t => {
  const accounts = await Promise.all(['LILY.TH', 'SOMCHAI.TH', 'ANAN.TH'].map(loginId =>
    start(t, { site: createSitcSite({ loginId, token: `token of ${loginId}` }), signedIn: true })));
  await Promise.all(accounts.map(async ({ session, site }) => {
    const { sailings } = await session.search(criteria);
    const { id } = await session.prepare({ id: sailings[0].id });
    assert.equal((await session.submit({ id, confirmed: true })).status, 'submitted');
    assert.equal(site.bookings.size, 1);
    for (const { headers, name } of site.calls) {
      if (name !== 'queryListPort') assert.equal(headers.Authorization, site.token);
      assert.equal(headers.Cookie, `Booking-Token=${encodeURIComponent(site.token)}`);
    }
  }));

  // Another user's sign-in is not used for this account.
  const [lily, somchai] = accounts, { session, store } = await start(t, { site: lily.site });
  store.session = somchai.site.session;
  assert.equal((await session.status()).signedIn, false);
  const mixed = createSitcSite({ loginId: 'OTHER.TH' });
  const wrong = await start(t, { site: mixed, signedIn: true, expectedLoginId: 'LILY.TH' });
  await assert.rejects(wrong.session.search(criteria), { code: 'ebooking-account-mismatch' });
  assert.equal(mixed.sent('queryVoyagePlanPage').length, 0);
  assert.equal(wrong.store.session, undefined);
});
