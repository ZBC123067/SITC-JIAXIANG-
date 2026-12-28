import assert from 'node:assert/strict';
import test from 'node:test';
import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { association, checkOriginal, createAttachmentStore, requiredNumbers, validUpload } from '../server/assistant-attachments.mjs';
import { editCargo, normalizeUNs, reviewCargo, reviewIssues, saveEvidence } from '../server/assistant-cargo.mjs';
import runtime from '../server/vendor/sitc-materials/runtime.cjs';

const readText = value => String(value ?? '').trim();
const original = { name: 'TEST.pdf', base64: Buffer.from('%PDF-1.5 DEMO MSDS').toString('base64') };
const route = { etd: '2027-01-02', vessel: 'DEMO 0101N' };
function dgDoc() {
  const doc = runtime.core.emptyDocument('TH');
  Object.assign(doc.cargo, { type: 'DG', dg: [{ unNo: '0123', imoClass: '9', approvalKey: 'prior' }, { unNo: '0124' }] });
  return doc;
}

test('editing multiple reefer rows, special, SOC and hanging details preserves values and per-row evidence', () => {
  const doc = runtime.core.emptyDocument('ID');
  const cargo = reviewCargo(doc);
  cargo.type = 'REEFER';
  cargo.groups.reefer = { enabled: true, rows: [{ temperatureDegree: 'C', temperature: '-5', ventilation: 'CLOSED' },
    { temperatureDegree: 'F', temperature: '49', ventilation: '20%' }] };
  cargo.groups.hanging = { enabled: true, rows: [{ containerType: '40HC', quantity: '5' }] };
  cargo.groups.soc = { enabled: true, rows: [{ direction: '1' }] };
  cargo.groups.special = { enabled: true, rows: [{ equipmentType: '40FR' }] };
  editCargo(doc, cargo, readText);
  assert.equal(doc.cargo.extraReefers[0].temperature, '49');
  assert.equal(doc.evidence['cargo.extraReefers.0.temperature'][0].source, 'operator-edit');
  assert.equal(reviewCargo(doc).groups.reefer.rows.length, 2);
  assert.equal(doc.cargo.special[0].equipmentType, '40FR');
  assert.equal(doc.cargo.soc[0].direction, '1');
  assert.equal(doc.cargo.hanging[0].quantity, '5');
  assert.equal(reviewIssues(doc, route).some(item => item.path === 'cargo.extraReefers.0.temperature' && item.code === 'required'), false);
  cargo.groups.reefer.rows.pop();
  editCargo(doc, cargo, readText);
  assert.equal(doc.cargo.extraReefers.length, 0);
  assert.throws(() => editCargo(doc, { ...cargo, reeferMode: 'NOR' }, readText), /冷箱/);
  cargo.groups.special.rows = Array(51).fill({});
  assert.throws(() => editCargo(doc, cargo, readText), /50/);
});

test('open questions follow their row when a row above it is removed, and leave with their own', () => {
  const ask = (path, raw) => ({ path, previous: '1', next: '2', source: 'number-format', raw });
  const left = doc => doc.conflicts.map(item => [item.path, item.raw]);
  const dg = () => {
    const doc = runtime.core.emptyDocument('TH');
    Object.assign(doc.cargo, { type: 'DG', dg: [{ unNo: '1263', imoClass: '3', grossWeight: '17500' }, { unNo: '1866', imoClass: '3', grossWeight: '1200' }] });
    doc.conflicts = [ask('cargo.dg.0.grossWeight', '17.500 KGS'), ask('cargo.dg.1.grossWeight', '1.200 KGS'), ask('fields.grossWeight', '18.700 KGS')];
    return doc;
  };
  for (const [removed, expected] of [[0, '1.200 KGS'], [1, '17.500 KGS']]) {
    const doc = dg(), cargo = reviewCargo(doc);
    cargo.groups.dg.rows.splice(removed, 1);
    editCargo(doc, cargo, readText);
    assert.deepEqual(left(doc), [['fields.grossWeight', '18.700 KGS'], ['cargo.dg.0.grossWeight', expected]]);
  }
  // Nothing moves while every row is still there.
  const same = dg(), before = structuredClone(same.conflicts);
  editCargo(same, reviewCargo(same), readText);
  assert.deepEqual(same.conflicts, before);
  // The first reefer stands apart from the others.
  const cold = runtime.core.emptyDocument('ID');
  cold.cargo.type = 'REEFER';
  cold.cargo.reefer = { temperature: '-18', temperatureDegree: 'C', ventilation: 'CLOSED' };
  cold.cargo.extraReefers = [{ temperature: '5', temperatureDegree: 'C', ventilation: '20%' }];
  cold.conflicts = [ask('cargo.extraReefers.0.temperature', '5 / 15')];
  const cargo = reviewCargo(cold);
  cargo.groups.reefer.rows.shift();
  editCargo(cold, cargo, readText);
  assert.deepEqual(left(cold), [['cargo.reefer.temperature', '5 / 15']]);
});

test('strict UN parsing, conflict resolution, MSDS coverage and declaration changes', () => {
  assert.deepEqual(normalizeUNs('UN 0123,0124、UN0123'), ['0123', '0124']);
  for (const invalid of ['UN123', '00001', '12345678', '2222' + ' '.repeat(465) + 'ABC', 'UN', '１２３４']) {
    assert.throws(() => normalizeUNs(invalid));
  }
  const doc = dgDoc();
  doc.conflicts = [{ path: 'fields.commodity' }, { path: 'cargo.dg.0.unNo' }];
  saveEvidence(doc, 'fields.commodity', 'BOX');
  assert.deepEqual(doc.conflicts, [{ path: 'cargo.dg.0.unNo' }]);
  assert.deepEqual(requiredNumbers(doc), ['0123','0124']);
  const { file } = checkOriginal(original);
  const request = { confirmed: true, attachmentId: file.id, unNos: ['0124', '0123'] };
  const upload = { ...association(file, doc, request), verified: true };
  assert.throws(() => association({ ...file, size: 10 * 1024 * 1024 + 1 }, doc, request), /10 MB/);
  assert.equal(validUpload(upload, doc), true);
  doc.cargo.dg[0].chemicalName = 'Changed';
  assert.equal(validUpload(upload, doc), false);
  const cargo = reviewCargo(doc);
  cargo.groups.dg.rows[0].unNo = '0125';
  editCargo(doc, cargo, readText);
  assert.equal(doc.conflicts.length, 0);
  assert.equal(doc.cargo.dg[0].approvalKey, undefined);
  assert.equal(validUpload(upload, doc), false);
  assert.throws(() => association(file, doc, request), /全部 UN/);
});

test('saved originals are bound to a single account, region and task and verified before download', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'sitc-msds-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const options = { directory, loginId: 'DEMO', key: randomBytes(32) };
  const task = { region: 'TH', materialId: 'this-task' };
  const store = createAttachmentStore(options);
  const file = await store.add(task, original);
  const path = join(directory, 'booking-attachments', file.id + '.enc');
  const encrypted = await readFile(path);
  assert.equal(encrypted.includes('DEMO MSDS'), false);
  const reopened = createAttachmentStore(options);
  assert.equal(await reopened.read(task, file), original.base64);
  await assert.rejects(createAttachmentStore({ ...options, loginId: 'OTHER' }).read(task, file), /校验失败/);
  await assert.rejects(reopened.read({ ...task, materialId: 'other' }, file), /校验失败/);
  await assert.rejects(reopened.read({ ...task, region: 'ID' }, file), /校验失败/);
  encrypted[30] ^= 1;
  await writeFile(path, encrypted);
  await assert.rejects(reopened.read(task, file), /校验失败/);
  await reopened.remove(task, file);
  await assert.rejects(readFile(path), { code: 'ENOENT' });
  for (const invalid of [{ name: '../file.pdf' }, { name: 'file.exe' }, { name: 'file.png' }, { base64: '====' }]) {
    assert.throws(() => checkOriginal({ ...original, ...invalid }), /MSDS/);
  }
});
