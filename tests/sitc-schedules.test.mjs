import assert from 'node:assert/strict';
import test from 'node:test';
import { createSitcScheduleService, searchSitcSchedules } from '../server/sitc-schedules.mjs';
import { searchSitcPorts } from '../server/sitc-ports.mjs';

const directQuery = {
  origin: 'THLCH', destination: 'CNSHA', startDate: '2026-12-09', mode: 'direct',
};
const directRow = {
  voyagePlanId: 'fixture-voyage', vesselName: 'SITC FUJIAN', voyageNo: '2629', voyageLeg: 'N',
  serviceLineCode: 'VTX1', polCode: 'THLCH', polName: 'Laem chabang',
  polTerminalName: 'LCT', podCode: 'CNSHA', podName: 'Shanghai',
  weekEtd: '2026-12-09', weekEta: '2026-12-16', underway: 7,
};
const transferRow = {
  port: 'THLCH->VNSGN->CNSHA', portName: 'LAEM CHABANG->HO CHI MINH->SHANGHAI',
  etdEta: '2026-12-09 06:00->2026-12-28 12:00->2027-01-03 00:00->2027-01-09 09:00',
  vesselVoyageLeg: 'BANGKOK BRIDGE 0519E->HONG AN 2630N', serviceLineCode: 'JTI->CVS2',
  terminalName: 'HUTCHISON LAEM CHABANG TERMINAL->TCM->CLI->WG1',
};
const responseWith = list => Response.json({ success: true, data: { list } });

test('queries the public direct schedule by official port name, bounded dates, and no credentials', async () => {
  const result = await searchSitcSchedules(directQuery, {
    requestProvider: async (url, options) => {
      assert.equal(url.origin, 'https://ebusiness.sitcline.com');
      assert.equal(url.pathname, '/api/equery/voyageInfo/searchPlan');
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        pol: 'LAEM CHABANG', pod: 'SHANGHAI', datefrom: '2026-12-09', dateto: '2026-12-23', type: 'false',
      });
      assert.equal(options.method, 'POST');
      assert.equal(options.credentials, 'omit');
      return responseWith([directRow, { ...directRow, podCode: 'CNSHK' }, { ...directRow, weekEtd: '2026-11-01' }]);
    },
  });
  assert.equal(result.source, 'SITC');
  assert.equal(result.endDate, '2026-12-23');
  assert.equal(result.sailings.length, 1);
  const [sailing] = result.sailings;
  assert.equal(sailing.voyage, '2629N');
  assert.equal(sailing.etd, '2026-12-09');
  assert.equal(sailing.eta, '2026-12-16');
  assert.equal(sailing.bookable, null);
  assert.match(result.voyageUrl, /voyagePlanSearch\?pol=LAEM\+CHABANG&pod=SHANGHAI/);
});

test('preserves transfer ports and each reported sailing leg', async () => {
  const result = await searchSitcSchedules({ ...directQuery, mode: 'transfer' }, {
    requestProvider: async url => {
      assert.equal(url.pathname, '/api/equery/voyageInfo/searchTsPlan');
      return responseWith([transferRow]);
    },
  });
  assert.match(result.voyageUrl, /isTs=true/);
  const [sailing] = result.sailings;
  assert.equal(sailing.eta, '2027-01-09 09:00');
  assert.equal(sailing.via, 'HO CHI MINH');
  assert.deepEqual(sailing.viaCodes, ['VNSGN']);
  assert.deepEqual(sailing.legs, [
    { vessel: 'BANGKOK BRIDGE', voyage: '0519E' },
    { vessel: 'HONG AN', voyage: '2630N' },
  ]);
  assert.equal(sailing.bookable, null);
});

test('resolves an unfamiliar port code in the carrier directory before requesting voyages', async () => {
  const result = await searchSitcSchedules({ ...directQuery, origin: 'AAQ99' }, {
    requestProvider: async url => {
      if (url.pathname === '/api/ebusiness/autocomplete/queryListPort') {
        assert.equal(url.searchParams.get('portCode'), '%AAQ99%');
        return Response.json({ success: true, data: { totalRecord: 1, records: [
          { countryCode: 'AA', portCode: 'AAQ99', portName: 'EXAMPLE PORT' },
        ] } });
      }
      assert.equal(url.pathname, '/api/equery/voyageInfo/searchPlan');
      assert.equal(url.searchParams.get('pol'), 'EXAMPLE PORT');
      return responseWith([{ ...directRow, polCode: 'AAQ99', polName: 'EXAMPLE PORT' }]);
    },
  });
  assert.equal(result.sailings[0].origin, 'AAQ99');
});

test('reports carrier verification with the official continuation URL and never retries', async () => {
  let calls = 0;
  await assert.rejects(searchSitcSchedules(directQuery, {
    requestProvider: async () => {
      calls += 1;
      return Response.json({ code: 429, message: '需要验证', verify_token: '' });
    },
  }), error => error.status === 429 && error.code === 'verification-required' &&
    error.voyageUrl.startsWith('https://ebusiness.sitcline.com/#/topMenu/voyagePlanSearch?'));
  assert.equal(calls, 1);
});

test('rejects invalid calendar dates and distinguishes an unavailable service from zero sailings', async () => {
  const requestProvider = () => assert.fail('No request for invalid criteria');
  await assert.rejects(searchSitcSchedules({ ...directQuery, startDate: '2026-02-30' }, { requestProvider }),
    error => error.status === 400);
  await assert.rejects(searchSitcSchedules(directQuery, {
    requestProvider: async () => Response.json({ success: false }),
  }), error => error.status === 502);
  const empty = await searchSitcSchedules(directQuery, { requestProvider: async () => responseWith([]) });
  assert.deepEqual(empty.sailings, []);
});

// SITC's side for the shared search: one direct sailing a week, counted by the dates it was asked for.
function carrier({ now = 0 } = {}) {
  const site = { now, asked: [], reply: undefined };
  site.service = createSitcScheduleService({ now: () => site.now, requestProvider: async url => {
    const [from, to] = ['datefrom', 'dateto'].map(name => url.searchParams.get(name));
    site.asked.push([url.pathname.split('/').at(-1), from, to].join(' '));
    if (site.reply) return site.reply();
    const list = [];
    for (let day = Date.parse('2026-12-03'); day <= Date.parse(to); day += 7 * 86400000) {
      const etd = new Date(day).toISOString().slice(0, 10);
      if (etd >= from) list.push({ ...directRow, voyagePlanId: etd, weekEtd: etd });
    }
    return responseWith(list);
  } });
  site.search = (from, to, more) => site.service.search({ origin: 'THLCH', destination: 'CNSHA', mode: 'direct', from, to, ...more });
  site.days = async (...period) => (await site.search(...period)).sailings.map(sailing => sailing.etd);
  return site;
}

test('answers up to four weeks with one request and reuses it for ten minutes', async () => {
  const site = carrier();
  const all = ['2026-12-03', '2026-12-10', '2026-12-17', '2026-12-24'];
  // Two visitors with the same search at the same moment share one request.
  assert.deepEqual(await Promise.all([site.days('2026-12-01', '2026-12-28'), site.days('2026-12-01', '2026-12-28')]), [all, all]);
  assert.deepEqual(site.asked, ['searchPlan 2026-12-01 2026-12-29']);
  site.now = 9 * 60000;
  assert.deepEqual(await site.days('2026-12-08', '2026-12-21'), ['2026-12-10', '2026-12-17']);
  assert.equal(site.asked.length, 1);
  assert.equal((await site.search('2026-12-08', '2026-12-21')).queriedAt, 0);
  site.now = 10 * 60000;
  await site.search('2026-12-08', '2026-12-21');
  assert.deepEqual(site.asked.slice(1), ['searchPlan 2026-12-08 2026-12-22']);
});

test('asks for the missing days only, and then for enough to look around', async () => {
  const site = carrier();
  assert.deepEqual(await site.days('2026-12-01', '2026-12-14'), ['2026-12-03', '2026-12-10']);
  assert.deepEqual(await site.days('2026-12-08', '2026-12-21'), ['2026-12-10', '2026-12-17']);
  assert.deepEqual(await site.days('2026-12-15', '2027-01-11'), ['2026-12-17', '2026-12-24', '2026-12-31', '2027-01-07']);
  assert.deepEqual(site.asked, ['searchPlan 2026-12-01 2026-12-15', 'searchPlan 2026-12-15 2027-01-12']);
  // Five weeks at once take the two requests they need.
  const other = carrier();
  assert.equal((await other.days('2026-12-01', '2027-01-04')).length, 5);
  assert.deepEqual(other.asked, ['searchPlan 2026-12-01 2026-12-29', 'searchPlan 2026-12-29 2027-01-05']);
});

test('sends nothing more while SITC wants a person, and still shows what it knows', async () => {
  const site = carrier();
  await site.search('2026-12-01', '2026-12-14');
  site.reply = () => Response.json({ code: 429, message: '需要验证', verify_token: '' });
  const partial = await site.search('2026-12-01', '2026-12-28');
  assert.deepEqual([partial.sailings.length, partial.problem.code, partial.problem.retryAfterMs], [2, 'verification-required', 600000]);
  assert.equal(site.asked.length, 2);
  site.reply = undefined;
  site.now = 4 * 60000;
  const waiting = await site.search('2026-12-01', '2026-12-14', { mode: 'transfer' });
  assert.deepEqual([waiting.problem.status, waiting.problem.code, waiting.problem.retryAfterMs], [429, 'verification-required', 360000]);
  assert.equal((await site.search('2026-12-01', '2026-12-14')).problem, undefined);
  assert.equal(site.asked.length, 2);
  site.now = 11 * 60000;
  assert.equal((await site.search('2026-12-01', '2026-12-28')).sailings.length, 4);
});

test('does not keep a failed answer or a refused search', async () => {
  const site = carrier();
  site.reply = () => Response.json({ success: false }, { status: 500 });
  assert.equal((await site.search('2026-12-01', '2026-12-14')).problem.status, 502);
  site.reply = undefined;
  assert.equal((await site.days('2026-12-01', '2026-12-14')).length, 2);
  assert.equal((await site.search('2026-12-01', '2026-12-14', { origin: 'CNSHA' })).problem.status, 400);
  await assert.rejects(site.service.lookup({ origin: 'THLCH', destination: 'CNSHA', startDate: null, mode: 'direct' }), { status: 400 });
  assert.equal((await site.service.lookup({ origin: 'THLCH', destination: 'CNSHA', startDate: '2026-12-01', mode: 'direct' })).endDate, '2026-12-15');
  assert.equal(site.asked.length, 2);
});

test('asks for the same port once', async () => {
  let calls = 0, broken = true;
  const requestProvider = async () => {
    calls++;
    if (broken) return Response.json({}, { status: 500 });
    return Response.json({ success: true, data: { totalRecord: 1, records: [{ countryCode: 'AA', portCode: 'AAQ99', portName: 'EXAMPLE PORT' }] } });
  };
  await assert.rejects(searchSitcPorts('example', { requestProvider }), { status: 502 });
  broken = false;
  const [one, two] = await Promise.all([searchSitcPorts('example', { requestProvider }), searchSitcPorts(' EXAMPLE ', { requestProvider })]);
  assert.deepEqual([one.ports[0].code, two.ports[0].code, calls], ['AAQ99', 'AAQ99', 2]);
});
