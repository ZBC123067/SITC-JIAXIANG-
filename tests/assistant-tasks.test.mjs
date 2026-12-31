import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAssistantBrowser } from '../server/assistant-browser.mjs';
import { createAssistantTasks } from '../server/assistant-tasks.mjs';

const text = (pod, shipper) => ['POL: THLCH', 'POD: ' + pod, 'Shipper: ' + shipper, 'ETD: 01/02/2027',
  'Cargo Desc: BOXES', 'Container Type & Quantity: 2x20GP'].join('\n');

test('merged supplements are only stored on an explicit stage action, and cannot be staged twice or in another region', async () => {
  const browser = createAssistantBrowser({ lookupPort: async () => ({ ports: [] }) });
  const read = await browser.readMaterials({ customerText: text('CNXMN', 'DEMO'),
    files: [{ name: 'extra.txt', base64: Buffer.from('Consignee: RECEIVER').toString('base64') }] });
  const input = { action: 'stage', materialId: read.materialId };
  assert.equal((await browser.materialTasks()).tasks.length, 0);
  await assert.rejects(browser.materialTasks({ ...input, region: 'ID' }), { code: 'assistant-refresh-required' });
  const { tasks, materialId } = await browser.materialTasks(input);
  assert.equal(tasks.length, 1);
  assert.notEqual(materialId, read.materialId);
  await assert.rejects(browser.materialTasks(input), { code: 'assistant-refresh-required' });
  const { document } = await browser.materialTasks({ action: 'select', materialId });
  assert.equal(document.fields.consignee, 'RECEIVER');
  assert.equal(document.fields.shipper, 'DEMO');
});

test('a task list asks for the receipt of a submitted task only', async () => {
  const asked = [];
  const store = createAssistantTasks({ receipt: async id => { asked.push(id); return id === 'known' ? { status: 'submitted' } : undefined; } });
  const item = { document: { fields: {} }, route: {}, warnings: [], fileNames: [] };
  const { tasks: [first, second, third] } = await store.add('TH', [item, item, item]);
  assert.deepEqual([first.receipt, asked], [undefined, []]);
  await store.reserve('TH', first.materialId, 'known');
  await store.reserve('TH', second.materialId, 'unknown');
  const { tasks } = await store.list('TH');
  assert.deepEqual(tasks.map(task => [task.materialId, task.submissionId, task.receipt]),
    [[first.materialId, 'known', { status: 'submitted' }], [second.materialId, 'unknown', undefined], [third.materialId, undefined, undefined]]);
  assert.deepEqual(asked, ['known', 'unknown']);
});

test('account-specific staged tasks survive restart encrypted, remain separate and preserve attempted saves', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'sitc-task-test-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const taskKey = randomBytes(32), expectedLoginId = 'DEMO.TEST';
  const create = () => createAssistantBrowser({ dataDir, taskKey, expectedLoginId });
  const browser = create();
  const file = { name: 'shipping.txt', base64: Buffer.from(text('CNXMN', 'SECOND_CUSTOMER')).toString('base64') };
  const input = { customerText: text('KRPUS', 'FIRST_CUSTOMER'), files: [file], region: 'TH', dateOrder: 'DMY', separate: true };
  const { materialId, tasks, added, persistent } = await browser.readMaterials(input);
  assert.equal(added, 2);
  assert.equal(persistent, true);
  assert.deepEqual(tasks.map(item => item.route.destination.code), ['KRPUS', 'CNXMN']);
  assert.equal(tasks[0].route.etd, '2027-02-01');
  assert.equal(JSON.stringify(tasks).includes('FIRST_CUSTOMER'), false);
  assert.ok(!(await readFile(join(dataDir, 'booking-tasks.enc'))).includes('SECOND_CUSTOMER'));
  const reopened = create();
  const get = (action, id = materialId, other = {}) => reopened.materialTasks({ region: 'TH', action, materialId: id, ...other });
  assert.equal((await get('select')).document.fields.shipper, 'FIRST_CUSTOMER');
  assert.equal((await get('select', tasks[1].materialId)).document.fields.shipper, 'SECOND_CUSTOMER');
  assert.equal((await get('list', materialId, { region: 'ID' })).tasks.length, 0);
  await assert.rejects(get('select', materialId, { region: 'ID' }), /其他订舱地区/);
  assert.equal((await get('rename', materialId, { title: 'Test booking' })).tasks[0].title, 'Test booking');
  await assert.rejects(createAssistantBrowser({ dataDir, taskKey, expectedLoginId: 'OTHER' }).materialTasks({}), /加密任务/);
  const store = createAssistantTasks({ directory: dataDir, key: taskKey, loginId: expectedLoginId });
  await store.reserve('TH', materialId, 'attempt-1');
  await assert.rejects(create().search({ region: 'TH', materialId }), /核对|回执/);
  await assert.rejects(store.reserve('TH', materialId, 'attempt-2'), /已有提交/);
  await store.release('TH', materialId, 'attempt-2');
  await assert.rejects(store.get('TH', materialId), /勿重复/);
  await store.release('TH', materialId, 'attempt-1');
  await store.remove('TH', materialId);
  const latest = await create().readMaterials({ ...input, files: [] });
  assert.equal(latest.tasks.length, 2);
  assert.ok(latest.tasks[0].title.endsWith('3'));
});
