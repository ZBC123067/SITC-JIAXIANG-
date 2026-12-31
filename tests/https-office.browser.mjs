// A private test origin and an in-memory site session. Never use a real carrier account.
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createAccessServer } from '../server/https-access.mjs';
import { serveFile } from '../server/static-files.mjs';

const folder = resolve(import.meta.dirname, '..');
const site = 'https://site.example.test';
const host = new URL(site).host;
const handlers = [];
async function listen(server) {
  handlers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server.address().port;
}

const operators = ['EXAMPLE-OP'];
const office = '/api/ebooking/ilog/';
const seen = [];
const upstreamPort = await listen(createServer(async (req, res) => {
  const path = new URL(req.url, site).pathname;
  const token = req.headers.cookie?.match(/sitc_site_session=([A-Za-z-]+)/)?.[1];
  const account = token ? { id: '00000000-0000-4000-8000-000000000001', sitcLoginId: token, region: 'TH', sessionSaved: true } : null;
  const send = data => res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(data));
  if (path === '/api/ebooking/session') return send({ account });
  if (path === '/api/ebooking') return send({ enabled: true, regions: ['TH', 'MY', 'ID'] });
  if (path === '/api/ebooking/accounts') return send({ accounts: account ? [account] : [] });
  if (path === '/api/health') return send({ ok: true, service: 'sitc-jiaxiang' });
  if (path.startsWith(office)) {
    seen.push(path);
    const identity = { ebookingAccount: account, regions: ['TH', 'HK'] };
    if (path === office + 'connections') return send({ ...identity, mode: 'preview', connections: [] });
    if (path === office + 'writebacks') return send({ ...identity, preview: true, available: false, records: [], lockedQueue: [] });
  }
  if (path.startsWith('/api/')) return send({ ok: true, enabled: true, ports: {}, routes: [] });
  if (!await serveFile(req, res, path, folder)) res.writeHead(404).end();
}));
const port = await listen(createAccessServer({ origin: site, upstreamPort, operators }));

// Compare the actual controls after each translation, including the tablet breakpoint.
async function checkLanguageLayout(page, width, expected = '#destinationSearch', onFirstSwitch) {
  const button = width <= 840 ? '#mobileLanguageButton' : '#languageButton';
  const measure = () => page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
    const bounds = {};
    for (const selector of ['.nav-tabs', '#ebookingButton', '#customerAccountButton',
      '#adminButton', '#ilogWritebackButton', '#languageButton', '#mobileMoreButton',
      '#mobileLanguageButton', '#mobileAdminLink', '#mobileIlogButton', '.workspace', '#scheduleSources',
      '#previousDeparture', '#nextDeparture', '#todayDeparture', '#scheduleCount',
      '#destinationSearch', '#departureDate', '#estimateRateButton', '#scheduleList',
      '.schedule-card', '#mobileOfficialBookingButton', '#map', '#floatingCard',
      '#liveForm', '#liveDate', '#liveSubmit', '#liveRateOnly', '#livePast', '#liveSource',
      '#vesselForm', '#vesselPrev', '#vesselToday', '#vesselNext', '#vesselSubmit',
      '#trackingForm', '#blInput', '#blHelp', '.live-drop', '#blSubmit', '#blReset']) {
      const element = document.querySelector(selector);
      if (!element?.getClientRects().length) continue;
      const r = element.getBoundingClientRect();
      bounds[selector] = [r.x, r.y, r.width, r.height].map(Math.round);
    }
    return { bounds, overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth };
  });
  await page.waitForSelector(button);
  await page.waitForSelector(expected);
  const initial = await measure();
  assert.ok(initial.bounds[button] && initial.bounds[expected]);
  assert.ok(initial.overflow <= 1, width + 'px initial horizontal overflow');
  for (const lang of ['en', 'zh-CN']) {
    await page.click(button);
    await page.waitForFunction(value => document.documentElement.lang === value, lang);
    if (lang === 'en' && onFirstSwitch) await onFirstSwitch();
    const current = await measure();
    assert.ok(current.overflow <= 1, width + 'px horizontal overflow in ' + lang);
    assert.deepEqual(Object.keys(current.bounds), Object.keys(initial.bounds));
    for (const [selector, before] of Object.entries(initial.bounds)) {
      const after = current.bounds[selector];
      assert.ok(before.every((value, i) => Math.abs(value - after[i]) <= 1),
        width + 'px ' + lang + ' ' + selector + ' moved from ' + before + ' to ' + after);
    }
  }
}

const browser = await chromium.launch(process.env.SITC_TEST_BROWSER ?
  { executablePath: process.env.SITC_TEST_BROWSER } : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
try {
  for (const width of [1440, 841, 840, 390]) {
    const mobile = width <= 840;
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch: mobile, locale: 'zh-CN' });
    // Reproduce a customer switching languages before the live network request finishes.
    let finishNetwork;
    const networkResponse = new Promise(resolve => { finishNetwork = resolve; });
    // Route the test host only to the ephemeral loopback gateway. All external requests are blocked.
    await context.route('**/*', async route => {
      const r = route.request(), url = new URL(r.url());
      if (url.origin !== site) return route.abort();
      if (url.pathname === '/api/sitc/live/network') await networkResponse;
      const reply = await new Promise((ok, fail) => {
        const headers = { host, cookie: r.headers().cookie || '' };
        const req = request({ hostname: '127.0.0.1', port, path: url.pathname + url.search, method: r.method(), headers }, res => {
          const data = [];
          res.on('data', bytes => data.push(bytes));
          res.on('end', () => {
            const headers = { ...res.headers };
            for (const key of ['connection', 'transfer-encoding', 'keep-alive', 'content-length']) delete headers[key];
            ok({ status: res.statusCode, headers, body: Buffer.concat(data) });
          });
        });
        req.once('error', fail);
        req.end();
      });
      await route.fulfill(reply);
    });
    const page = await context.newPage(), errors = [];
    page.setDefaultTimeout(8000);
    page.on('pageerror', err => errors.push(err.message));
    const visit = async login => {
      await context.clearCookies();
      if (login) await context.addCookies([{ name: 'sitc_site_session', value: login, domain: host,
        path: '/api/ebooking', httpOnly: true, secure: true, sameSite: 'Strict' }]);
      await page.goto(site);
      await page.waitForFunction(() => document.querySelector('#scheduleSource').textContent);
    };
    const control = async key => {
      if (mobile) {
        await page.click('#mobileMoreButton');
        await page.click('.mobile-more-action[data-action="' + key + '"]');
      } else await page.click(key === 'admin' ? '#adminButton' : '#ilogWritebackButton');
    };
    const count = seen.length;
    await visit();
    const date = page.locator('#departureDate');
    const today = await date.inputValue();
    await date.fill('2031-12-31');
    await page.click('#nextDeparture');
    assert.equal(await date.inputValue(), '2032-01-01');
    await page.click('#previousDeparture');
    assert.equal(await date.inputValue(), '2031-12-31');
    await date.fill('2032-03-01');
    await page.click('#previousDeparture');
    assert.equal(await date.inputValue(), '2032-02-29');
    await page.click('#todayDeparture');
    assert.equal(await date.inputValue(), today);
    if (mobile) {
      await page.click('#mobileMoreButton');
      await page.waitForFunction(() => document.activeElement.id === 'mobileMoreClose');
      await page.keyboard.press('Shift+Tab');
      assert.equal(await page.evaluate(() => document.activeElement.closest('.mobile-more-sheet') !== null), true);
      await page.keyboard.press('Escape');
      assert.equal(await page.getAttribute('#mobileMoreButton', 'aria-expanded'), 'false');
      assert.equal(await page.evaluate(() => document.activeElement.id), 'mobileMoreButton');
    }
    await checkLanguageLayout(page, width);
    await page.click('#scheduleSources label:last-child');
    await checkLanguageLayout(page, width, '#liveSubmit', async () => {
      assert.equal(await page.textContent('#liveSource'), '');
      finishNetwork();
      await page.waitForFunction(() => document.querySelector('#liveSource').textContent);
    });
    for (const [view, control] of [['vessel', '#vesselSubmit'], ['tracking', '#blInput']]) {
      await page.click(mobile ? '[data-mobile-action="' + view + '"]:visible' : '.nav-tab[data-view="' + view + '"]');
      await checkLanguageLayout(page, width, control);
    }
    await control('ilog');
    await page.waitForSelector('#customerAuthForm');
    assert.equal(await page.isVisible('#ilogWritebackDialog'), false);
    await visit('EXAMPLE-GUEST');
    await control('admin');
    await page.waitForFunction(() => document.getElementById('toast').textContent.includes('权限'));
    assert.equal(page.url(), site + '/');
    assert.equal(seen.length, count);
    await visit(operators[0]);
    if (mobile) await page.click('#mobileIlogButton');
    else await control('ilog');
    const frame = page.frameLocator('#ilogWritebackFrame');
    await frame.locator('#writeback-mode-single').waitFor({ state: 'attached' });
    assert.ok(seen.slice(count).includes(office + 'writebacks'));
    await page.click('#closeIlogWriteback');
    if (mobile) await page.click('#mobileAdminLink');
    else await control('admin');
    await page.waitForURL('**/api/ebooking/admin.html#settings');
    await page.waitForSelector('#ilog-layout');
    assert.equal(await page.textContent('#ilog-owner'), operators[0]);
    assert.ok(seen.slice(count).includes(office + 'connections'));
    await page.click('#openFrontend');
    await page.waitForURL(site + '/index.html');
    assert.deepEqual(errors, []);
    console.log(width, 'language layout, guest sign-in, account denial, writeback panel, settings and return link passed');
    await context.close();
  }
} finally {
  await browser.close();
  for (const server of handlers) { server.close(); server.closeAllConnections(); }
}
