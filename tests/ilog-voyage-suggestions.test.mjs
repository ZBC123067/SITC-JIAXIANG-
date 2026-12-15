import assert from 'node:assert/strict';
import test from 'node:test';
import { directionCode, voyagePairs, rememberVoyage } from '../assets/admin-writeback-voyages.js';

test('editable direction names normalize to the official code', () => {
  for (const [input, code] of [['北', 'N'], ['ｎ', 'N'], [' south bound ', 'S'], ['東向', 'E'], ['west', 'W'], ['不限', ''], ['', '']]) {
    assert.equal(directionCode(input), code);
  }
  assert.equal(directionCode('NW'), null);
  assert.equal(directionCode('北向其他'), null);
});

test('published voyages are normalized, split by direction, and deduplicated', () => {
  const leg = { vessel: ' Sunrise  Dragon ', voyage: '2627n' };
  const dataset = { schedules: { JP: [{ legs: [leg, { ...leg }, { vessel: 'N/A', voyage: '2628N' }] }], TH: [null] } };
  assert.deepEqual(voyagePairs(dataset), [{ vesselName: 'SUNRISE DRAGON', voyage: '2627', leg: 'N' }]);
});

test('recent successful searches keep the latest result for the same voyage and direction', () => {
  const first = { vesselName: 'SUNRISE DRAGON', voyage: '2627', leg: 'N', count: 1 };
  const other = { ...first, leg: 'S' };
  const searchedAt = '2026-12-11T03:00:00.000Z';
  assert.deepEqual(rememberVoyage([other, first], first, 3, searchedAt), [{ ...first, count: 3, searchedAt }, other]);
});
