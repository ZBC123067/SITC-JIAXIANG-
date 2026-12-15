import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { createIlogServer } from '../server/index.mjs';

const userId = 'a688e31b-1a2b-4b0f-8c15-de00535591df';
const authHeaders = { authorization: 'Bearer member-session' };

async function fixture(t, options) {
  const server = createIlogServer({
    preview: false, publicOrigin: 'https://site.example.test',
    supabaseUrl: 'https://accounts.example.test', supabasePublishableKey: 'example-publishable-key',
    requestProvider: async (url, init) => {
      assert.match(url, /^https:\/\/accounts\.example\.test\//);
      if (url.endsWith('/rpc/is_admin')) return Response.json(init.headers.authorization === 'Bearer admin-session');
      assert.match(url, /\/auth\/v1\/user$/);
      return Response.json({ id: userId });
    },
    ...options,
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const base = `http://127.0.0.1:${server.address().port}`;
  return (path, init) => fetch(base + path, init);
}

test('the authorized SITC lookup forwards the verified customer identity and ignores client-supplied identities', async t => {
  let searches = 0;
  const request = await fixture(t, {
    sitcBooking: {
      async search(query, actor) {
        searches++;
        assert.equal(actor.userId, userId);
        assert.equal(query.origin, 'THLCH');
        assert.equal(query.destination, 'CNSHA');
        assert.equal(query.mode, 'direct');
        assert.equal(query.startDate, '2026-12-09');
        return { sailings: [{ vessel: 'SITC FUJIAN', voyage: '2629N', bookable: true }] };
      },
    },
  });
  const path = '/api/sitc/booking-options?origin=THLCH&destination=CNSHA&startDate=2026-12-09&mode=direct&userId=someone-else';
  assert.equal((await request(path)).status, 401);
  assert.equal((await request(path, { headers: { ...authHeaders, origin: 'https://other.example.test' } })).status, 403);
  const reply = await request(path, { headers: authHeaders });
  assert.equal(reply.status, 200);
  assert.equal((await reply.json()).sailings[0].bookable, true);
  assert.equal(reply.headers.get('cache-control'), 'no-store');
  assert.equal(searches, 1);
});

test('iLog writeback rejects client-supplied material and changed SITC source before invoking iLog', async t => {
  const path = '/api/ilog/writebacks';
  let changed = false;
  let writes = 0;
  const request = await fixture(t, {
    sitcBooking: {
      async readLocked({ bookingNo }, actor) {
        assert.equal(actor.userId, userId);
        return {
          ticket: { siteBookingNo: bookingNo, billOfLadingNo: 'SITC10001', status: 'LOCKED' },
          materials: { shipment: { vessel: changed ? 'OTHER NAME' : 'SITC TEST' }, source: { observedAt: new Date().toISOString() } },
        };
      },
    },
    ilogWriteback: {
      async write(input) {
        writes++;
        assert.equal(input.preview.materials.shipment.vessel, 'SITC TEST');
        assert.equal(input.region, 'HK');
        return { status: 'written' };
      },
    },
  });
  const send = (action, data, authorization = 'Bearer admin-session') => request(`${path}/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization }, body: JSON.stringify(data),
  });
  const body = { bookingNo: 'EGBK10001', region: 'HK', principalName: 'Example Customer', shippingConfirmed: true };
  assert.equal((await send('read', body, authHeaders.authorization)).status, 403);
  assert.equal((await send('write', { ...body, preview: { ticket: { source: { verified: true } } } })).status, 422);
  const { revision } = await (await send('read', body)).json();
  assert.match(revision, /^[a-f0-9]{64}$/);
  const verified = { ...body, revision };
  changed = true;
  assert.equal((await send('write', verified)).status, 409);
  assert.equal(writes, 0);
  changed = false;
  assert.equal((await send('write', verified)).status, 200);
  assert.equal(writes, 1);
});

test('iLog exact and voyage lookups return versioned supplements and authorize organization-specific inputs', async t => {
  const path = '/api/ilog/writebacks';
  const writes = [];
  const booking = {
    ticket: { siteBookingNo: 'BKSIT-42', billOfLadingNo: 'SITG0001', status: 'LOCKED' },
    materials: { shipment: { vessel: 'SITC TEST', voyage: '2627N' } },
  };
  const request = await fixture(t, {
    sitcBooking: {
      async readReference(input, actor) {
        assert.equal(actor.userId, userId);
        assert.deepEqual(input, { reference: 'SITG0001' });
        return booking;
      },
      async searchLockedVoyage(input, actor) {
        assert.equal(actor.userId, userId);
        assert.deepEqual(input, { vesselName: 'SITC TEST', voyage: '2627', leg: 'N' });
        return [booking, { ticket: { ...booking.ticket, siteBookingNo: 'BKSIT-43' }, error: '请核对补料。' }];
      },
      async readLocked(input) {
        assert.deepEqual(input, { bookingNo: 'BKSIT-42' });
        return booking;
      },
    },
    ilogWriteback: {
      async list() { return []; },
      async principals(input) {
        assert.deepEqual(input, { region: 'TH', query: 'Example' });
        return { customers: [{ custId: 'CUSTOMER', custName: 'Example' }], complete: true, totalCount: 1 };
      },
      async preflight({ principalId, principalCode, sales, department }) {
        assert.deepEqual({ principalId, principalCode, sales, department },
          { principalId: 'CUSTOMER', principalCode: 'SAP-01', sales: 'Sales person', department: '0123456789abcdef0123' });
        return { ok: true };
      },
      async write({ region, connectionRevision }) {
        writes.push([region, connectionRevision]);
        return { status: 'written' };
      },
    },
  });
  const authorization = 'Bearer admin-session';
  const send = (action, data, token = authorization) => request(`${path}/${action}`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: token }, body: JSON.stringify(data),
  });
  const flags = await (await request(path, { headers: { authorization } })).json();
  assert.equal(flags.voyageAvailable, true);
  assert.equal(flags.principalsAvailable, true);
  assert.equal((await send('voyage', {}, authHeaders.authorization)).status, 403);
  const exact = await send('read', { reference: 'sitg0001' });
  assert.equal(exact.status, 200);
  const { revision, booking: details } = await exact.json();
  assert.equal(details.bookingNo, 'BKSIT-42');
  assert.equal(details.billNo, 'SITG0001');
  const sailing = await send('voyage', { vesselName: 'SITC TEST', voyage: '2627', leg: 'N' });
  assert.equal(sailing.status, 200);
  const { bookings } = await sailing.json();
  assert.equal(bookings[0].revision, revision);
  assert.equal(bookings[1].booking.bookingNo, 'BKSIT-43');
  assert.equal(bookings[1].error, '请核对补料。');
  assert.equal(bookings[1].revision, undefined);
  const customers = await send('principals', { region: 'TH', query: 'Example' });
  assert.equal(customers.status, 200);
  assert.equal((await customers.json()).customers[0].custId, 'CUSTOMER');
  const input = { bookingNo: 'BKSIT-42', revision, region: 'TH', principalName: 'Example',
    principalId: 'CUSTOMER', principalCode: 'SAP-01', sales: 'Sales person', department: '0123456789abcdef0123' };
  assert.equal((await send('preflight', input)).status, 200);
  assert.equal((await send('preflight', { ...input, region: 'HK' })).status, 422);
  assert.equal((await send('preflight', { ...input, department: 'DEPT' })).status, 422);

  const confirmed = { ...input, department: '', shippingConfirmed: true, region: 'MY', connectionRevision: '7' };
  assert.equal((await send('preflight', confirmed)).status, 422);
  assert.equal((await send('write', { ...confirmed, connectionRevision: 7 })).status, 422);
  assert.equal((await send('write', { ...confirmed, operator: 'untrusted' })).status, 422);
  assert.equal((await send('write', confirmed)).status, 200);
  assert.equal((await send('write', { ...confirmed, region: 'ID', connectionRevision: '8' })).status, 200);
  assert.deepEqual(writes, [['MY', '7'], ['ID', '8']]);
});
