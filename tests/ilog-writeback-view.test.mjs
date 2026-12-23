import assert from 'node:assert/strict';
import test from 'node:test';
import { assignmentFields, writebackView } from '../assets/admin-writeback-view.js';

const account = { id: 'test-id', sitcLoginId: 'TEST01', region: 'TH' };
const targets = html => Array.from(html.matchAll(/type="radio" value="([^"]+)"/g), match => match[1]);

test('single and batch writebacks list only the current e-booking region followed by Hong Kong', () => {
  for (const region of ['TH', 'ID', 'MY']) {
    const data = { ebookingAccount: { ...account, region }, regions: ['HK', 'MY', 'TH', 'ID'] };
    assert.deepEqual(targets(writebackView(data)), [region, 'HK']);
    assert.deepEqual(targets(assignmentFields('writeback-row-0', data)), [region, 'HK']);
  }
});

test('Shanghai and encrypted tasks require the corresponding server grants', () => {
  const data = { ebookingAccount: { ...account, region: 'MY' }, regions: ['MY', 'HK', 'SH'], bookingSourceAvailable: true };
  assert.deepEqual(targets(assignmentFields('writeback-row-0', data)), ['MY', 'HK', 'SH']);
  assert.match(writebackView(data), /下载加密任务/);
  assert.doesNotMatch(writebackView({ ...data, ebookingAccount: null }), /下载加密任务/);
  assert.doesNotMatch(writebackView({ ...data, bookingSourceAvailable: false }), /下载加密任务/);
});

test('unknown accounts and mismatched region responses never expose a fallback target', () => {
  for (const data of [undefined, { regions: ['TH', 'HK'] },
    { ebookingAccount: account, regions: ['MY', 'HK'] },
    { ebookingAccount: { ...account, region: 'XX' }, regions: ['XX', 'HK'] },
    { ebookingAccount: { ...account, id: '' }, regions: ['TH', 'HK'] }]) {
    assert.deepEqual(targets(writebackView(data)), []);
    assert.deepEqual(targets(assignmentFields('writeback-row-0', data)), []);
  }
});
