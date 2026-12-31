import assert from 'node:assert/strict';
import test from 'node:test';
import { chinaTime } from '../server/lib/china-day.mjs';
import { createEbusinessClient } from '../server/lib/ebusiness-client.mjs';
import { buildScheduleExcelXml } from '../server/lib/excel-export.mjs';
import { parseXlsxBuffer } from '../server/lib/intake/xlsx-safe-reader.mjs';
import { formatQueryTimestamp } from '../server/lib/tracking/tracking-service.mjs';
import { buildTrackingExportFilename } from '../server/lib/tracking/xlsx-tracking-export.mjs';
import { buildScheduleExportFilename, buildScheduleXlsxBuffer } from '../server/lib/xlsx-schedule-export.mjs';

// A server can be set to any time zone. Here it stands in New York, where it is still the day before.
process.env.TZ = 'America/New_York';
const moment = '2026-12-15T17:05:09Z';

test('writes the time of a search and of a file in China time on any server', t => {
  assert.equal(new Date(moment).getHours(), 12, 'This computer does not follow the time zone of the test.');
  assert.deepEqual([chinaTime(moment), chinaTime(new Date(moment), true), chinaTime('no time')], ['2026-12-16 01:05', '2026-12-16 01:05:09', '']);
  assert.deepEqual([formatQueryTimestamp(moment), formatQueryTimestamp('no time')], ['2026-12-16 01:05', '-']);
  assert.equal(buildTrackingExportFilename(moment), 'TRACKING_LIST_SITC_16.12.2026_0105.xlsx');
  assert.equal(buildScheduleExportFilename('MYKCH', 'CNSHA', moment), 'SITC_Schedule_MYKCH_CNSHA_20261216.xlsx');

  const search = { originCode: 'MYKCH', destinationCode: 'CNSHA', dateFrom: '2026-12-16', dateTo: '2026-12-30', schedules: [], fetchedAt: moment };
  const [[title]] = parseXlsxBuffer(buildScheduleXlsxBuffer(search)).tables[0].rows;
  assert.match(title, / · Updated 2026-12-16 01:05$/);
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(moment) });
  assert.match(buildScheduleExcelXml(search), /V21 更新时间: 2026-12-16 01:05 \| 导出时间: 2026\/12\/16 01:05:09 /);
});

test('compares the clock of a port with the time in China on any server', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse(moment) });
  const asked = [], rows = ['2026-12-16 00:50:00', '2026-12-16 02:00:00'].map(eta => ({ portCode: 'CNSHA', voyageNo: '2650N', eta }));
  const client = createEbusinessClient({ fetchImpl: async url => {
    asked.push(new URL(url).searchParams);
    return Response.json({ success: true, data: { result1: [], result2: rows } });
  } });
  const vessel = { vesselCode: 'STHT', vesselName: 'SITC HAKATA' };
  // The first call was due a quarter of an hour ago, the second one is an hour away.
  assert.deepEqual((await client.getVesselMovement(vessel)).calls.map(call => call.callPhase), ['expected', 'planned']);
  await client.getVesselMovement({ ...vessel, dateFrom: '2026-12-10', dateTo: '2026-12-20T12:00:00' });
  assert.deepEqual(asked.map(query => [query.get('dateFrom'), query.get('dateTo')]),
    [['2026-11-25-00-00-00', '2027-01-20-23-59-59'], ['2026-12-10-00-00-00', '2026-12-20-23-59-59']]);
});
