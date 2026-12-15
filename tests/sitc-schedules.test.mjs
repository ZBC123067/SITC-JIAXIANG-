import assert from 'node:assert/strict';
import test from 'node:test';
import { searchSitcSchedules } from '../server/sitc-schedules.mjs';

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
