import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createEbookingStore } from '../server/ebooking-store.mjs';
import { openIlogStore } from '../server/ilog-store.mjs';

const digest = value => createHash('sha256').update(value).digest('hex');

test('site sessions survive a database reopen, expire, replace prior tokens and revoke on account unlink', async t => {
  const dataDir = await mkdtemp(join(tmpdir(), 'sitc-ebooking-site-session-'));
  const encryptionKey = randomBytes(32);
  let db = await openIlogStore({ dataDir, encryptionKey });
  t.after(async () => {
    await db?.close();
    await rm(dataDir, { recursive: true, force: true });
  });
  let store = createEbookingStore(db.query, { encryptionKey });
  const loginId = 'TEST01';
  const owner = `sitc:${loginId}`;
  const account = await store.claim(owner, loginId);
  const token = randomBytes(32).toString('base64url');
  const tokenHash = digest(token);
  const now = Date.now();
  const expiresAt = now + 60_000;
  await assert.rejects(store.saveSiteSession({ loginId, tokenHash, expiresAt }), { code: 'account-changed' });
  await store.markSignedIn(owner, account.id);
  await store.saveSiteSession({ loginId, tokenHash, expiresAt });

  await db.close();
  db = undefined;
  db = await openIlogStore({ dataDir, encryptionKey });
  store = createEbookingStore(db.query, { encryptionKey });
  assert.deepEqual(await store.getSiteSession(tokenHash, now), { loginId, owner });
  assert.equal(await store.getSiteSession(tokenHash, expiresAt), null);
  assert.equal(await store.getSiteSession(token, now), null);

  const otherOwner = 'sitc:TEST02';
  const otherAccount = await store.claim(otherOwner, 'TEST02');
  await store.markSignedIn(otherOwner, otherAccount.id);
  const otherHash = digest('other account');
  await store.saveSiteSession({ loginId: 'TEST02', tokenHash: otherHash, expiresAt });
  const replacementHash = digest('replacement');
  await store.saveSiteSession({ loginId, tokenHash: replacementHash, expiresAt });
  assert.equal(await store.getSiteSession(tokenHash, now), null);
  assert.deepEqual(await store.getSiteSession(replacementHash, now), { loginId, owner });
  assert.deepEqual(await store.getSiteSession(otherHash, now), { loginId: 'TEST02', owner: otherOwner });
  await store.deleteSiteSession(tokenHash);
  assert.deepEqual(await store.getSiteSession(replacementHash, now), { loginId, owner });
  await store.deleteSiteSession(replacementHash);
  assert.equal(await store.getSiteSession(replacementHash, now), null);

  await store.saveSiteSession({ loginId, tokenHash, expiresAt });
  await store.remove(owner, account.id);
  assert.equal(await store.getSiteSession(tokenHash, now), null);
  await assert.rejects(store.saveSiteSession({ loginId, tokenHash, expiresAt }), { code: 'account-changed' });
});
