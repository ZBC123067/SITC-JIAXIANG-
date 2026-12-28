import assert from 'node:assert/strict';
import test from 'node:test';
import { createMaterialAI } from '../server/assistant-ai.mjs';
import { createAssistantBrowser } from '../server/assistant-browser.mjs';
import runtime from '../server/vendor/sitc-materials/runtime.cjs';

const customerText = ['POL: THLCH', 'POD: CNSHA', 'For attention of NEW PARTY', 'Material reference 761699',
  'Password: never-send-this', 'Cookie: secret-sample', 'EGBK999999', 'Registration: secret-test-header', 'Shipper: LOCAL PARTY'].join('\n');
const service = { endpoint: 'https://example.invalid/v1/chat/completions', model: 'company-demo', apiKey: 'secret-test-header' };
const region = 'TH';
function demo(config = {}) {
  return createAssistantBrowser({ aiConfig: { ...service, ...config }, expectedLoginId: 'TEST-TH',
    browserType: { launchPersistentContext: () => assert.fail('No browser session needed') } });
}
const response = suggestions => Response.json({ choices: [{ message: { content: JSON.stringify({ suggestions }) } }] });

test('AI only sends the displayed redacted text to the configured endpoint with consent and never auto-applies a suggestion', async () => {
  const sent = [];
  const browser = demo({ async fetchImpl(url, options) {
    sent.push({ url, options });
    return response([{ path: 'fields.hsCode', value: '761699', raw: 'Material reference 761699' },
      { path: 'fields.shipper', value: 'NEW PARTY', raw: 'For attention of NEW PARTY' },
      { path: 'fields.grossWeight', value: '5000', raw: 'Material reference 761699' },
      { path: 'fields.siteBookingNo', value: 'BKSIT100', raw: 'hello' }]);
  } });
  const { materialId } = await browser.readMaterials({ region, customerText, separate: true });
  const read = async () => (await browser.materialTasks({ region, action: 'select', materialId })).document;
  const run = (action, id, extra = {}) => browser.assistMaterial({ action, region, materialId, id, ...extra });
  const preview = await run('preview');
  assert.equal(sent.length, 0);
  assert.equal(preview.origin, 'https://example.invalid');
  assert.doesNotMatch(JSON.stringify(preview), /secret-|EGBK|never-send/);
  await assert.rejects(run('extract', preview.id), /重新查看/);
  await assert.rejects(run('extract', preview.id, { region: 'ID', confirmed: true }), /重新查看/);
  assert.equal(sent.length, 0);
  const found = await run('extract', preview.id, { confirmed: true, endpoint: 'https://unapproved.invalid', customerText: 'changed' });
  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, service.endpoint);
  const { options } = sent[0];
  assert.equal(options.redirect, 'error');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.headers.Authorization, 'Bearer ' + service.apiKey);
  assert.equal(JSON.parse(options.body).messages[1].content, preview.text);
  assert.doesNotMatch(options.body, /secret-|never-send|EGBK999999/);
  assert.equal(found.suggestions.find(row => row.path === 'fields.hsCode').value, '761699');
  assert.equal(found.suggestions.find(row => row.path === 'fields.shipper').conflict, true);
  assert.equal(found.warnings.length, 2);
  assert.doesNotMatch(JSON.stringify(found), /secret-/);
  assert.equal((await read()).fields.hsCode, '');
  await assert.rejects(run('apply', found.id), /重新查看/);
  await run('apply', found.id, { confirmed: true });
  const result = await read();
  assert.equal(result.fields.hsCode, '761699');
  assert.equal(result.fields.shipper, 'LOCAL PARTY');
  assert.equal(result.fields.grossWeight, '');
  assert.equal(result.fields.siteBookingNo, undefined);
  await assert.rejects(run('apply', found.id, { confirmed: true }), /重新查看/);
  assert.equal(sent.length, 1);
});

test('a figure that can be read in two ways stays a question when AI finds it', async () => {
  const raw = 'The goods come to 18.000 KGS altogether, please check', quote = { path: 'fields.grossWeight', raw };
  const document = structuredClone(runtime.core.parseText(['POL: THLCH', 'POD: CNSHA', 'Container: 1x40HC', raw].join('\n'), { region }));
  assert.equal(document.fields.grossWeight, '');
  for (const [value, quotes] of [['18000', [quote]], ['18', [quote]], ['18000', [quote, quote]]]) {
    const { run } = createMaterialAI({ config: { ...service, fetchImpl: async () => response(quotes.map(item => ({ ...item, value }))) },
      resolve: async () => ({ document, fileNames: [], warnings: [] }), apply: async item => item.document });
    const preview = await run({ action: 'preview', region });
    const found = await run({ action: 'extract', region, id: preview.id, confirmed: true });
    assert.deepEqual(found.suggestions.map(row => row.value), ['18000'], value);
    const applied = await run({ action: 'apply', region, id: found.id, confirmed: true });
    assert.equal(applied.fields.grossWeight, '18000');
    assert.deepEqual(applied.conflicts.map(row => [row.path, row.previous, row.next, row.source]),
      [['fields.grossWeight', '18000', '18', 'number-format']], value);
  }
});

test('no configuration, unsupported service origins, changed tickets and bad responses preserve the local result', async () => {
  for (const endpoint of ['', 'http://example.invalid/v1/chat/completions', 'https://key@example.invalid/chat/completions',
    'https://example.invalid/chat/completions?secret=1']) {
    const browser = demo({ endpoint, fetchImpl: () => assert.fail('must not call service') });
    assert.equal((await browser.materialTasks()).ai, null);
    await assert.rejects(browser.assistMaterial({ action: 'preview', customerText, region }), /本地/);
  }
  const browser = demo({ fetchImpl: () => Response.json({ invalid: true }) });
  const first = await browser.assistMaterial({ action: 'preview', customerText, region });
  const local = await browser.readMaterials({ customerText, region });
  await assert.rejects(browser.assistMaterial({ action: 'extract', id: first.id, region, confirmed: true }), /重新查看/);
  const { materialId } = local;
  const next = await browser.assistMaterial({ action: 'preview', materialId, region });
  const reply = await browser.assistMaterial({ action: 'extract', materialId, region, id: next.id, confirmed: true });
  assert.equal(reply.id, undefined);
  assert.match(reply.warnings[0], /保留本地/);
  const text = await browser.assistMaterial({ action: 'preview', materialId, region });
  assert.equal(text.text, next.text);
});
