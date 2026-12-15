import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createAssistantBrowser } from '../server/assistant-browser.mjs';

const loginId = 'DEMO-TH';
const site = 'https://ebusiness.sitcline.com';
const cookie = value => ({ name: 'Booking-Token', value, domain: new URL(site).hostname, path: '/' });
const neverLoad = () => assert.fail('A password must not be requested during a session check');

async function fixture(t, { profile, saved, resumeProfile = true } = {}) {
  const dataDir = await mkdtemp(join(tmpdir(), 'sitc-session-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  if (profile) await writeFile(join(dataDir, 'Local State'), '{}');
  const state = { token: profile, challenge: false, launches: 0, visits: 0, forms: 0, clicks: 0, probes: [], stored: [] };
  const field = { filter() { return this; }, async count() { return 1; } };
  const form = {
    ...field,
    locator(name) {
      if (name === 'input[name="username"]') return { ...field, async inputValue() { return loginId; } };
      assert.equal(name, 'input[name="password"]');
      return { ...field, async fill(value) { assert.equal(value, 'sample'); state.filled = true; } };
    },
    getByRole(role) {
      if (role === 'checkbox') return { ...field, async isEnabled() { return true; }, async setChecked(value) { state.keep = value; } };
      assert.equal(role, 'button');
      return { ...field, async click() { state.clicks++; state.challenge = true; } };
    },
  };
  const page = {
    url: () => state.url, isClosed: () => false,
    async goto(url) { state.url = url; state.visits++; },
    async waitForLoadState() {}, async waitForTimeout() {},
    async evaluate() { return state.challenge; },
    locator(selector) { assert.equal(selector, 'form.login-form'); state.forms++; return form; },
  };
  const context = {
    on() {}, async close() {}, pages: () => state.url ? [page] : [], newPage: async () => page,
    cookies: async () => state.token ? [cookie(state.token)] : [],
    async clearCookies() { state.token = undefined; },
    async addCookies(cookies) { state.token = cookies[0].value; },
    async storageState() { return { cookies: await context.cookies() }; },
    async newCDPSession() {
      return { async send(method, input) {
        if (method === 'Page.getFrameTree') return { frameTree: { frame: { id: 'main', url: state.url, loaderId: 'test' } } };
        if (method === 'Page.createIsolatedWorld') return { executionContextId: 3 };
        if (method === 'Runtime.evaluate') return { result: { value: true } };
        const action = input.arguments[0].value;
        if (action === 'identity') {
          state.probes.push(state.token);
          const identity = state.token === 'expired' ? { ids: [], signedOut: true } :
            state.token === 'unknown' ? { ids: [] } : { ids: [loginId] };
          return { result: { value: identity } };
        }
        assert.equal(action, 'bookings');
        return { result: { value: { ok: !state.offline } } };
      } };
    },
  };
  const browser = createAssistantBrowser({
    dataDir, expectedLoginId: loginId, resumeProfile, loadRuntime: async () => '',
    loadSession: async () => saved ? { cookies: [cookie(saved)] } : null,
    saveSession: async session => state.stored.push(session.cookies[0].value),
    browserType: { async launchPersistentContext(dir) { assert.equal(dir, dataDir); state.launches++; return context; } },
  });
  t.after(() => browser.close());
  return { browser, state };
}

test('resumes only an opted-in account profile, never a fresh or temporary sign-in', async t => {
  for (const options of [{}, { profile: 'live', resumeProfile: false }]) {
    const { browser, state } = await fixture(t, options);
    assert.deepEqual(await browser.status(), { open: false, signedIn: false });
    assert.equal(state.launches, 0);
  }
  const { browser, state } = await fixture(t, { profile: 'live' });
  assert.deepEqual(await browser.status(), { open: true, signedIn: true });
  assert.equal(state.url, site + '/#/bookingSpace/bookingSpaceMy');
  assert.deepEqual(state.stored, ['live']);
  assert.equal(state.forms, 0);
});

test('prefers a working profile and tries the saved account session only after explicit expiry', async t => {
  const active = await fixture(t, { profile: 'current', saved: 'older' });
  const restored = await fixture(t, { profile: 'expired', saved: 'recent' });
  for (const { browser, state } of [active, restored]) {
    assert.deepEqual(await browser.viewerLogin({ loginId, loadPassword: neverLoad }), { signedIn: true });
    assert.equal(state.forms, 0);
    assert.equal(state.visits, 1);
  }
  assert.deepEqual(active.state.probes, ['current']);
  assert.deepEqual(restored.state.probes, ['expired', 'recent']);
  assert.deepEqual(restored.state.stored, ['recent']);
});

test('ambiguous SITC identity or unavailable booking history never triggers a login retry', async t => {
  const { browser, state } = await fixture(t, { profile: 'unknown', saved: 'older' });
  const unavailable = { status: 502, code: 'ebooking-identity-unverified' };
  await assert.rejects(browser.status(), unavailable);
  await assert.rejects(browser.viewerLogin({ loginId, loadPassword: neverLoad }), unavailable);
  assert.deepEqual(state.probes, ['unknown', 'unknown']);
  state.token = 'valid';
  state.offline = true;
  await assert.rejects(browser.viewerOpen({ loginId }), unavailable);
  assert.equal(state.forms, 0);
  assert.deepEqual(state.stored, []);
});

test('keeps the same verification tab across a re-open and waits for the user before saving', async t => {
  const { browser, state } = await fixture(t, { profile: 'expired' });
  const waiting = { signedIn: false, verification: true };
  await assert.rejects(browser.viewerLogin({ loginId: 'OTHER', loadPassword: neverLoad }), { code: 'ebooking-account-mismatch' });
  assert.deepEqual(await browser.viewerLogin({ loginId, remember: true, loadPassword: async () => {
    assert.equal(state.forms, 1);
    return 'sample';
  } }), waiting);
  assert.equal(state.filled, true);
  assert.equal(state.keep, true);
  assert.deepEqual(await browser.status(), { open: true, ...waiting });
  assert.deepEqual(await browser.viewerOpen({ loginId }), waiting);
  assert.deepEqual(await browser.viewerLogin({ loginId, loadPassword: neverLoad }), waiting);
  assert.equal(state.clicks, 1);
  assert.deepEqual(state.stored, []);
  state.challenge = false;
  state.token = 'verified';
  assert.deepEqual(await browser.status(), { open: true, signedIn: true });
  assert.deepEqual(state.stored, ['verified']);
  assert.equal(state.visits, 1);
});

test('an account signed in during password retrieval is reused without filling or submitting', async t => {
  const { browser, state } = await fixture(t);
  const result = await browser.viewerLogin({ loginId, loadPassword: async () => {
    state.token = 'now-active';
    return 'sample';
  } });
  assert.deepEqual(result, { signedIn: true });
  assert.equal(state.filled, undefined);
  assert.equal(state.clicks, 0);
});
