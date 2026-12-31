// Bookings on the website over SITC's own endpoints: sign in, search, submit, look one up and sign in again halfway.
// SITC is answered from memory, and no browser may open for the account. No real credentials, external requests or submissions.
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';
import { createEbookingAuth, ownerFor } from '../../server/ebooking-auth.mjs';
import { createEbookingSessions } from '../../server/ebooking-sessions.mjs';
import { createEbookingStore } from '../../server/ebooking-store.mjs';
import { openIlogStore } from '../../server/ilog-store.mjs';
import { createIlogServer } from '../../server/index.mjs';
import { createSitcApiSession } from '../../server/sitc-api-session.mjs';
import { createSitcSite, day, letter, sailing, transfer } from '../helpers/sitc-site.mjs';

globalThis.fetch = async address => assert.fail(`Unexpected request to ${address}`);
const viaHongKong = (voyage, etd, eta) => transfer({ legs: [sailing({ to: 'HKHKG', voyage, eta: `${day(14)} 08:00` }),
  sailing({ from: 'HKHKG', vessel: 'SITC MACAO', code: 'MCO', voyage: '2704', etd: `${etd} 12:00`, eta: `${eta} 09:00` })] });
const site = createSitcSite({ loginId: 'DEMO-TH-01', sailings: [sailing(),
  sailing({ voyage: '2703', etd: `${day(12)} 10:00`, eta: `${day(19)} 08:00` }), viaHongKong('2705', day(15), day(18)),
  // The second ship of this service would arrive before it sails. SITC lists such a connection too.
  viaHongKong('2707', day(20), day(18)),
  sailing({ to: 'CNNGB', voyage: '2705', eta: `${day(15)} 08:00` }),
  sailing({ from: 'CNNGB', vessel: 'SITC PENANG', code: 'PNG', voyage: '2706', etd: `${day(16)} 12:00`, eta: `${day(18)} 07:00` })] });
const dataDir = await mkdtemp(join(tmpdir(), 'sitc-api-ui-')), encryptionKey = randomBytes(32), owner = ownerFor(site.loginId);
const database = await openIlogStore({ dataDir: 'memory://', encryptionKey });
const accounts = createEbookingStore(database.query, { encryptionKey });
await accounts.markSignedIn(owner, (await accounts.claim(owner, site.loginId, { region: 'TH' })).id);

// SITC's sign-in page, where the account holder drags the slider. It is only ever opened for that.
let signInPages = 0, openPages = 0;
function signInPage({ saveSession }) {
  let open = true, done = false;
  signInPages++;
  openPages++;
  const state = async () => ({ open, signedIn: done });
  const finish = async () => {
    await saveSession(site.session);
    done = true;
    return state();
  };
  return { status: state, viewerOpen: async () => ({ signedIn: false, loginIdFilled: true }), viewerLogin: finish, viewerInput: finish,
    viewerFrame: async () => ({ width: 1, height: 1, image: 'R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=' }),
    async close() {
      if (open) openPages--;
      open = false;
    } };
}
const sessions = createEbookingSessions({ dataDir, createBrowser: options => createSitcApiSession({ dataDir: options.dataDir,
  requestProvider: site.fetch, createSignIn: signInPage, expectedLoginId: options.loginId, taskKey: encryptionKey,
  loadSession: () => accounts.loadSession(options.ownerId, options.accountId),
  saveSession: session => accounts.saveSession(options.ownerId, options.accountId, session),
  clearSession: () => accounts.clearSession(options.ownerId, options.accountId) }) });
const auth = createEbookingAuth({ dataDir, sessionStore: accounts, createBrowser: signInPage });
const server = createIlogServer({ preview: true, assistantBrowser: {}, store: database, ebooking: { store: accounts, sessions, auth },
  requestProvider: async () => assert.fail('Unexpected external request') });
server.listen(0, '127.0.0.1');
await once(server, 'listening');

const origin = `http://127.0.0.1:${server.address().port}`, errors = [];
const browser = await chromium.launch(process.env.SITC_TEST_BROWSER ? { executablePath: process.env.SITC_TEST_BROWSER }
  : { channel: process.platform === 'win32' ? 'msedge' : 'chrome' });
const page = await browser.newPage({ viewport: { width: 1360, height: 920 }, serviceWorkers: 'block', locale: 'zh-CN' });
page.setDefaultTimeout(8000);
page.on('pageerror', error => errors.push(error.message));
page.on('dialog', dialog => dialog.accept());
await page.route('**/*', route => {
  const url = new URL(route.request().url());
  if (url.origin !== origin) return route.abort();
  if (url.pathname === '/assets/config.js') return route.fulfill({ contentType: 'text/javascript', body: 'window.SITC_CLOUD_CONFIG={}' });
  if (url.pathname === '/api/sitc/ports') return route.fulfill({ json: { ports: [] } });
  if (url.pathname === '/api/sitc/schedules') return route.fulfill({ json: { sailings: [] } });
  return route.continue();
});
const byId = id => page.locator('#' + id), get = id => byId('official' + id);
const capture = async name => {
  if (process.env.SITC_TEST_SCREENSHOTS) await page.screenshot({ path: join(process.env.SITC_TEST_SCREENSHOTS, name + '.png'), animations: 'disabled' });
};
// Reads a customer's letter into a new booking.
async function readLetter(text) {
  await page.goto(origin);
  await page.waitForFunction(() => window.SitcEbooking?.selectedAccount?.() && window.SitcOnlineBookingInstance);
  await byId('ebookingButton').click();
  await byId('ebookingNewBooking').click();
  await get('MaterialSection').waitFor();
  await get('CustomerText').fill(text);
  await get('CustomerText').blur();
  await page.waitForFunction(() => document.getElementById('officialOrigin').value.includes('THLCH'));
}
const transports = page.locator('#officialBookingDialog input[name="transport"]');
// Searches the route the letter names, by the given transport or by the one the page chose for it.
async function search(text, transport = 'direct') {
  await readLetter(text);
  await get('StartDate').fill(day(9));
  await get('RangeField').locator('input[value="1"]').check();
  if (transport) await transports.and(page.locator(`[value="${transport}"]`)).check();
  await byId('openOfficialPortal').click();
}
async function choose(vessel) {
  await get('ScheduleList').locator('li').filter({ hasText: vessel }).getByRole('button', { name: '选择此航次' }).click();
  await get('AssistantForm').waitFor();
  assert.equal(await get('BookingTitle').textContent(), vessel);
}

try {
  await page.goto(origin);
  await byId('customerAccountButton').click();
  // The window moves the focus to this field one frame after it opens. Typing before that could end up in the wrong field.
  await page.waitForFunction(() => document.activeElement?.id === 'customerAuthAccount');
  await byId('customerAuthAccount').fill(site.loginId);
  await byId('customerAuthPassword').fill('test-only-' + randomUUID());
  await byId('customerAuthSubmitButton').click();
  await page.waitForFunction(() => window.SitcCustomerAuth.signedIn());
  assert.deepEqual([signInPages, openPages], [1, 0]);

  await search(letter());
  await get('ScheduleList').locator('li').nth(1).waitFor();
  await capture('sitc-api-sailings');
  await choose('SITC SHUNDE 2701N');
  assert.deepEqual([await get('Review-shipper').inputValue(), await get('Review-grossWeight').inputValue()], ['ACME EXPORT CO LTD', '12000']);
  assert.equal(await get('AssistantSubmit').isDisabled(), true);
  // SITC's notice about the lane does not stand in the way of the booking, so the title calls nothing missing.
  assert.deepEqual([await get('AssistantBannerTitle').textContent(), await get('AssistantSubmit').textContent()],
    ['订舱资料已齐，另有 1 项提示请核对', '提交订舱']);
  assert.equal(await page.locator('.assistant-question, .assistant-unused').count(), 0);
  await capture('sitc-api-review');
  assert.equal(site.sent('saveWithChild').length, 0);
  await get('AssistantConfirm').check();
  await get('AssistantSubmit').click();
  await get('AssistantReceipt').getByText('EGBK2701001').first().waitFor();
  assert.match(await get('AssistantReceipt').innerText(), /官网状态\s+申请(?!\S)/);
  await capture('sitc-api-receipt');
  assert.equal(site.sent('saveWithChild').length, 1);
  await byId('closeOfficialBooking').click();

  await byId('ebookingButton').click();
  await byId('ebookingRows').getByRole('button', { name: 'EGBK2701001' }).click();
  await byId('ebookingDetailBody').getByText('PLASTIC TOYS').waitFor();
  assert.match(await byId('ebookingDetailBody').innerText(), new RegExp(`THLCH\\s+CNSHA\\s+${day(10)} 10:00:00\\s+${day(17)} 08:00:00`));
  await capture('sitc-api-detail');

  // The account already has this cargo on another ship. The person is told, and can still book.
  await search(letter({ Commodity: 'PAPER BOXES' }));
  await choose('SITC SHUNDE 2703N');
  await get('AssistantPending').getByText(new RegExp('^「我的订舱」已有 1 票货物资料相近的订舱，请核对是否同一票：' +
    `SITC SHUNDE 2701N，${day(10)} 开航，.+，状态 申请，订舱号 EGBK2701001，货描不同。$`)).waitFor();
  assert.equal(await get('AssistantBannerTitle').textContent(), '订舱资料已齐，另有 2 项提示请核对');
  await capture('sitc-api-same-cargo');
  await get('AssistantConfirm').check();
  await get('AssistantSubmit').click();
  await get('AssistantReceipt').getByText('EGBK2701002').first().waitFor();
  assert.deepEqual(site.sent('saveWithChild').map(({ body }) => [body.voyageNo, body.status]), [['2701', 11], ['2703', 11]]);
  assert.deepEqual([signInPages, openPages], [1, 0]);

  // A transfer shows where the cargo changes ships, then each leg, before the person confirms it.
  await search(letter({ Commodity: 'GLASS' }), 'transfer');
  await get('ScheduleList').locator('li').nth(1).waitFor();
  assert.equal(await get('ScheduleList').locator('li').filter({ hasText: /经 .*HKHKG/ }).count(), 2);
  await capture('sitc-api-transfers');
  await choose('SITC SHUNDE 2707N');
  assert.deepEqual(await get('AssistantLegs').locator('li').evaluateAll(items => items.map(item => [...item.children].map(part => part.textContent))), [
    ['THLCH → HKHKG · SITC SHUNDE 2707N', `ETD ${day(10)} · ETA ${day(14)}`], ['HKHKG → CNSHA · SITC MACAO 2704N', `ETD ${day(20)} · ETA ${day(18)}`]]);
  await get('AssistantPending').getByText(`SITC 中转第 2 程 HKHKG→CNSHA 的抵港日 ${day(18)} 早于开航日 ${day(20)}`).waitFor();
  await capture('sitc-api-legs');

  // The letter names another transfer port. The legs on the form follow it, and the freight estimate follows the form.
  await search(letter({ Commodity: 'STEEL PARTS', POT: 'NINGBO' }), 'transfer');
  await choose('SITC SHUNDE 2705N');
  assert.deepEqual(await get('AssistantLegs').locator('li strong').allTextContents(),
    ['THLCH → CNNGB · SITC SHUNDE 2705N', 'CNNGB → CNSHA · SITC PENANG 2706N']);
  await page.evaluate(() => {
    const { route } = window.SitcRateView;
    window.SitcRateView.route = (dataset, sailing) => route(dataset, window.estimated = sailing);
  });
  await page.locator('#officialAssistantReviewTitle + .booking-estimate button').click();
  assert.deepEqual(await page.evaluate(() => window.estimated.viaCodes), ['CNNGB']);

  // Letters for direct sailings often repeat the final port as the POT and the loading port as the POR. The page says that the POT does
  // not count, in the language of the page, and looks for a direct sailing first.
  const repeating = { Commodity: 'CANDLES', POR: 'LAEM CHABANG', POT: 'SHANGHAI' };
  await search(letter(repeating), '');
  await choose('SITC SHUNDE 2701N');
  await get('BookingBack').click();
  await get('BookingBack').click();
  assert.equal(await transports.and(page.locator(':checked')).inputValue(), 'auto');
  assert.match(await get('MaterialSummary').textContent(), /托书中转港 CNSHA 与起运港或目的港相同，不算中转港。/);
  await get('MaterialSummary').scrollIntoViewIfNeeded();
  await capture('sitc-api-repeated-port');
  await byId('languageButton').evaluate(button => button.click());
  await readLetter(letter(repeating));
  assert.match(await get('MaterialSummary').textContent(), /The transshipment port CNSHA in the letter is the loading or final port, so it does not count as one\./);
  await byId('languageButton').evaluate(button => button.click());
  // A place of receipt of its own does ask for a transfer.
  await readLetter(letter({ ...repeating, POR: 'SAHATHAI' }));
  assert.deepEqual([await transports.and(page.locator(':checked')).inputValue(), await get('ReceiptPort').inputValue()], ['transfer', 'THSHT']);

  // SITC ends the sign-in while a booking is being checked. Nothing is sent, and the next search opens SITC's page to sign in
  // again. That page closes afterwards, and the customer's letter is still there.
  await search(letter({ Commodity: 'COTTON' }));
  await choose('SITC SHUNDE 2701N');
  site.token = 'second.sign-in';
  await get('AssistantConfirm').check();
  await get('AssistantSubmit').click();
  await get('AssistantReviewStatus').filter({ hasText: /请先完成 SITC 官网登录/ }).waitFor();
  assert.equal(site.sent('saveWithChild').length, 2);
  await get('BookingBack').click();
  await get('BookingBack').click();
  await byId('openOfficialPortal').click();
  await byId('ebookingViewerPassword').fill('test-only-' + randomUUID());
  assert.deepEqual([signInPages, openPages], [2, 1]);
  await capture('sitc-api-signin');
  await byId('ebookingViewerLoginButton').click();
  await byId('ebookingViewerDialog').waitFor({ state: 'hidden' });
  await choose('SITC SHUNDE 2701N');
  assert.deepEqual([signInPages, openPages], [2, 0]);
  assert.equal(await get('Review-commodity').inputValue(), 'COTTON');
  await get('AssistantConfirm').check();
  await get('AssistantSubmit').click();
  await get('AssistantReceipt').getByText('EGBK2701003').first().waitFor();
  assert.equal(site.sent('saveWithChild').length, 3);

  // The ship along the letter arrives later than the listed service, and SITC keeps the date of that service in the header. The person
  // sees both dates and can book.
  site.sailings.at(-1).podEtaStr = `${day(20)} 07:00:00`;
  await search(letter({ Commodity: 'MARBLE', POT: 'NINGBO' }), 'transfer');
  await choose('SITC SHUNDE 2705N');
  await get('AssistantPending').getByText(`SITC 表头的 CNSHA 抵港日为 ${day(18)}，与航段的 ${day(20)} 不一致`).waitFor();
  await capture('sitc-api-header-date');
  await get('AssistantConfirm').check();
  await get('AssistantSubmit').click();
  await get('AssistantReceipt').getByText('EGBK2701004').first().waitFor();
  const { status, eta, webBkRoutingComs: legs } = site.sent('saveWithChild')[3].body;
  assert.deepEqual([status, eta.slice(0, 10), ...legs.map(leg => leg.eta.slice(0, 10))], [11, day(18), day(15), day(20)]);

  // The letter can be read in two ways, contradicts itself and says more than the form holds. A person settles each point where it
  // stands, in the field or in the list above, before anything is sent.
  await search(letter({ Commodity: 'TEAK CHAIRS', 'Gross Weight': '18.000 KGS' }) + '\nGross Weight: 20000\n\nVolume: 2x40HC\nContract No: TS-DEMO-1\nTELEX RELEASE');
  await choose('SITC SHUNDE 2703N');
  const notes = page.locator('.assistant-question'), listed = get('AssistantPending').locator('.assistant-choice');
  assert.match(await get('AssistantBannerTitle').textContent(), /^\d 项需要补全或核对$/);
  assert.deepEqual([await notes.count(), await listed.count()], [2, 2]);
  const doubts = /总毛重 KG：原文「18\.000 KGS」可能是 18000，也可能是 18。.*来源冲突：18\.000 KGS \/ 20000/;
  assert.match(await notes.first().innerText(), doubts);
  assert.match(await get('AssistantPending').innerText(), doubts);
  assert.ok((await get('Review-grossWeight').getAttribute('aria-describedby')).split(' ').includes(await notes.first().getAttribute('id')));
  assert.deepEqual(await page.locator('.assistant-unused li span').allTextContents(), ['Contract No: TS-DEMO-1', 'TELEX RELEASE']);
  await notes.first().scrollIntoViewIfNeeded();
  await capture('sitc-api-questions');
  await page.setViewportSize({ width: 390, height: 920 });
  await capture('sitc-api-questions-390');
  assert.deepEqual(await page.locator('#officialAssistantForm, .assistant-question, .assistant-unused, .official-review-section')
    .evaluateAll(boxes => boxes.filter(box => box.scrollWidth > box.clientWidth + 1).map(box => box.className)), []);
  await page.setViewportSize({ width: 1360, height: 920 });
  // The right number of containers answers the question about them. The weight is right as it stands.
  await page.locator('[data-container-field=quantity]').fill('2');
  assert.deepEqual([await notes.count(), await listed.count()], [1, 1]);
  await notes.getByRole('button', { name: '已核对，保留当前值' }).click();
  assert.deepEqual([await notes.count(), await listed.count()], [0, 0]);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.path), 'fields.grossWeight');
  assert.equal(await get('AssistantConfirm').isDisabled(), true);
  await get('AssistantSave').click();
  await get('AssistantSave').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.assistant-unused li').count(), 2);
  await get('AssistantConfirm').check();
  await get('AssistantSubmit').click();
  await get('AssistantReceipt').getByText('EGBK2701005').first().waitFor();
  const { cargoGrossWeight, webBkPreContainerComs: boxes } = site.sent('saveWithChild')[4].body;
  assert.deepEqual([cargoGrossWeight, boxes.map(box => [box.containerType, box.quantity])], [18000, [['40HC', 2]]]);
  assert.deepEqual(errors, []);
  console.log('Booking over SITC endpoints passed.');
} catch (error) {
  console.error(errors, (await page.locator('dialog[open], .customer-account-backdrop.show').allInnerTexts()).join('\n').slice(-1800));
  await capture('sitc-api-error');
  throw error;
} finally {
  await browser.close();
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await sessions.closeAll();
  await auth.closeAll();
  await database.close();
  await rm(dataDir, { recursive: true, force: true });
}
