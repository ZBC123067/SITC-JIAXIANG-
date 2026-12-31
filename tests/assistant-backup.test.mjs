import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAssistantBrowser } from '../server/assistant-browser.mjs';
import { createAssistantSubmissionStore } from '../server/assistant-submission-store.mjs';
import { checkOriginal } from '../server/assistant-attachments.mjs';
import { assistantVersion } from '../server/version.mjs';
import runtime from '../server/vendor/sitc-materials/runtime.cjs';

const password = 'backup demonstration only';
const region = 'TH';
async function account(t, expectedLoginId = 'DEMO') {
  const dataDir = await mkdtemp(join(tmpdir(), 'sitc-restore-'));
  t.after(() => rm(dataDir, { recursive: true, force: true }));
  const taskKey = randomBytes(32);
  const open = () => createAssistantBrowser({ dataDir, expectedLoginId, taskKey,
    lookupPort: () => assert.fail('Restoring data must not send any requests'),
    browserType: { launchPersistentContext: () => assert.fail('No real browser') } });
  return { reopen: open, ledger: createAssistantSubmissionStore(join(dataDir, 'assistant-submissions')), ...open() };
}

function backupV2() {
  const state = runtime.store.emptyState();
  const document = runtime.core.parseText('POL: THLCH\nPOD: CNSHA\nShipper: DEMO CUSTOMER\nETD: 2027-01-01\nVVL: DEMO 0101N\nContainer Type & Quantity: 2x20GP', { region });
  const task = runtime.store.createTask(document, { id: 'JX-001', sourceName: 'Demo booking' });
  const input = { name: 'MSDS.pdf', base64: Buffer.from('%PDF-1.5 DEMO DOCUMENT').toString('base64') };
  const { file } = checkOriginal(input);
  task.attachments.push({ ...file, type: file.mimeType, kind: 'MSDS', reviewed: true });
  const submitted = runtime.store.createTask(document, { id: 'JX-002' });
  submitted.execution = { state: 'submitted' };
  submitted.record = { status: 'BKG LOCKED', carrierBookingNo: 'BKSIT99999', applicationNo: 'EGBK11111', source: { verified: true } };
  submitted.receipts = [{ stage: 'booking', version: 1, createdAt: '2027-01-01',
    data: { ...submitted.record, routeName: 'TEST', vessel: 'DEMO 0101N', etd: '2027-01-01', eta: '2027-01-05', containers: [] } }];
  const other = runtime.store.createTask(runtime.core.emptyDocument('ID'), { id: 'JX-003' });
  state.tasks.push(task, submitted, other);
  return { format: 'SITC_ASSISTANT_BACKUP', schemaVersion: 2, version: state.version, state, attachments: [{ id: file.id, taskId: task.id, ...input }] };
}
const restore = (session, backup, extra) => session.backup({ region, action: 'restore', confirmed: true, backup, password, ...extra });

test('v2 import is account scoped, skips duplicate IDs and cannot manufacture a locked booking or trusted MSDS', async t => {
  const browser = await account(t);
  const backup = backupV2();
  await assert.rejects(restore(browser, backup, { confirmed: false }), /确认/);
  const imported = await restore(browser, backup);
  assert.equal(imported.added, 2);
  assert.equal(imported.otherRegion, 1);
  assert.equal(imported.originals, 1);
  assert.equal(imported.records, 1);
  const [first, second] = imported.tasks;
  assert.equal(first.originals[0].reviewed, undefined);
  assert.equal(first.route.origin.code, 'THLCH');
  const item = await browser.materialTasks({ region, action: 'original', materialId: first.materialId, attachmentId: first.originals[0].id });
  assert.equal(item.base64, backup.attachments[0].base64);
  await assert.rejects(browser.materialTasks({ action: 'select', materialId: second.materialId }), /勿重复/);
  const same = await restore(browser.reopen(), backup);
  assert.equal(same.skipped, 2);
  assert.equal(same.records, 0);
  const record = await browser.receipt({ id: second.submissionId });
  assert.equal(record.status, 'pending-verification');
  assert.equal(record.imported, true);
  assert.equal(record.paused, true);
  assert.equal(record.tracking, false);
  assert.equal(record.locked, false);
  assert.equal(record.receipts[0].archived, true);
  assert.match(record.receipts[0].en, /BKSIT99999/);
  assert.deepEqual(await browser.lockedQueue(), []);
  assert.equal((await browser.receiptHistory()).nextId, undefined);
});

test('takes backups of every released assistant version, and none of an unknown one', async t => {
  const browser = await account(t), backup = backupV2();
  assert.equal(backup.version, assistantVersion);
  const saved = version => ({ ...backup, version, state: { ...backup.state, version } });
  await assert.rejects(restore(browser, saved('9.9.9')), { status: 422 });
  for (const [index, version] of ['0.8.47', '0.8.48', assistantVersion].entries()) {
    const { added, skipped } = await restore(browser, saved(version));
    assert.deepEqual([added, skipped], index ? [0, 2] : [2, 0], version);
  }
});

test('encrypted native backup works with a new local key for the same login only and preserves originals and paused records', async t => {
  const source = await account(t);
  const data = backupV2();
  const current = await restore(source, data);
  const request = { region, action: 'export', password };
  const { backup, originals, records } = await source.backup(request);
  assert.equal(originals, 1);
  assert.equal(records, 1);
  assert.equal(JSON.stringify(backup).includes('DEMO'), false);
  assert.equal(JSON.stringify(backup).includes(password), false);
  const target = await account(t);
  await assert.rejects(restore(target, backup, { password: 'different password' }), /口令/);
  await assert.rejects(restore(await account(t, 'OTHER'), backup), /账号/);
  await assert.rejects(restore(target, backup, { region: 'ID' }), /地区/);
  const tampered = { ...backup, ciphertext: (backup.ciphertext.startsWith('A') ? 'B' : 'A') + backup.ciphertext.slice(1) };
  await assert.rejects(restore(target, tampered), /损坏/);
  assert.deepEqual((await target.materialTasks()).tasks, []);
  const result = await restore(target, backup);
  assert.equal(result.added, 2);
  assert.equal(result.tasks[0].materialId, current.tasks[0].materialId);
  const reopened = target.reopen();
  const materialId = result.tasks[0].materialId;
  const download = await reopened.materialTasks({ action: 'original', materialId, attachmentId: result.tasks[0].originals[0].id });
  assert.equal(download.base64, data.attachments[0].base64);
  assert.equal((await reopened.receipt({ id: result.tasks[1].submissionId })).receipts[0].archived, true);
  assert.deepEqual(await reopened.lockedQueue(), []);
  const one = await reopened.backup({ ...request, materialId });
  assert.equal(one.count, 1);
  assert.equal(one.records, 0);
  await reopened.materialTasks({ action: 'remove', materialId });
  assert.equal((await restore(reopened, one.backup)).added, 1);
});

test('migrates old attempts conservatively without deriving BKSIT and rejects a bad file before processing any task', async t => {
  const browser = await account(t);
  const damaged = backupV2();
  damaged.attachments[0].base64 = Buffer.from('%PDF-1.5 DAMAGED').toString('base64');
  await assert.rejects(restore(browser, damaged), /校验失败/);
  assert.equal((await browser.materialTasks()).tasks.length, 0);
  assert.equal((await browser.receiptHistory()).total, 0);
  const data = { version: 1, tasks: [{ id: 'legacy-1', attempted: true, bookingNo: 'EGBK7788',
    data: { fields: { pol: 'THLCH', pod: 'CNSHA' } } }] };
  const view = await restore(browser, data);
  const record = await browser.receipt({ id: view.tasks[0].submissionId });
  assert.equal(record.receipt.applicationNo, 'EGBK7788');
  assert.equal(record.receipt.carrierBookingNo, '');
  assert.equal(record.status, 'pending-verification');
  assert.equal(record.canTrack, false);
  assert.equal(record.paused, true);
  assert.equal((await restore(browser, data)).skipped, 1);
});

test('regular split tasks also export and restore with the original customer fields', async t => {
  const source = await account(t);
  const { materialId } = await source.readMaterials({ region, separate: true,
    customerText: 'POL: THLCH\nPOD: CNSHA\nShipper: DEMO CUSTOMER\nContainer Type & Quantity: 2x20GP' });
  const { backup } = await source.backup({ region, action: 'export', password });
  const target = await account(t);
  await restore(target, backup);
  assert.equal((await target.materialTasks({ action: 'select', materialId })).document.fields.shipper, 'DEMO CUSTOMER');
});

test('native recovery preserves duplicate protection and incomplete operator input without trusting the backup', async t => {
  const source = await account(t);
  const id = '071bbdf5-d810-4460-9877-bb6352c80013';
  const documentDigest = 'e'.repeat(64);
  await source.ledger.reserve(id, { taskId: 'JX-A', at: new Date().toISOString(), operation: 'submit',
    route: { vessel: 'DEMO 0101N', etd: '2027-01-01', finalEta: '2027-01-15' }, documentDigest });
  await source.receipt({ id, manual: { verified: true, applicationNo: 'EGBK7788', vessel: 'DEMO 0101N',
    etd: '2027-01-01', status: 'CONFIRMED', reference: 'demo.pdf' } });
  const { backup } = await source.backup({ region, action: 'export', password });
  const target = await account(t);
  await restore(target, backup);
  const recovered = await target.receipt({ id });
  assert.equal(recovered.archivedOperator.reference, 'demo.pdf');
  assert.equal(recovered.archivedOperator.applicationNo, 'EGBK7788');
  assert.equal(recovered.archivedOperator.verified, undefined);
  assert.equal(recovered.hasManual, false);
  assert.equal(recovered.carrierConfirmed, false);
  assert.equal(recovered.receipt, undefined);
  assert.equal(recovered.paused, true);
  assert.doesNotMatch(JSON.stringify(recovered), /documentDigest/);
  assert.equal((await target.ledger.duplicate(documentDigest)).canRepeat, false);
  assert.equal((await target.ledger.get(id)).proof.route.finalEta, '2027-01-15');
  assert.deepEqual(await target.lockedQueue(), []);
});
