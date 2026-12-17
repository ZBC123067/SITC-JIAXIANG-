import { randomUUID } from 'node:crypto';
import { readFileSync, rmSync } from 'node:fs';
import { mkdir, open, readFile, rename, rm } from 'node:fs/promises';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';

// One preview data directory serves one server process at a time. PGlite's own postmaster.pid
// cannot enforce this: inside WebAssembly every server reports PID 42, so a second process takes
// the file for a stale one, removes it and opens the same database. Two processes then append to
// one WAL and overwrite each other's checkpoint. This lock records the real process instead.

const lockName = 'server.lock';
// A lock file is created empty and filled straight away. One still empty after this long was left
// by a process that exited in between.
const fillTimeMs = 10_000;
const pipePrefix = '\\\\.\\pipe\\sitc-jiaxiang-preview-';
const heldTokens = new Set();

export class PreviewDirLockedError extends Error {
  constructor(dir, owner) {
    const about = [owner?.pid && `进程 ${owner.pid}`, owner?.address].filter(Boolean).join('，');
    super(`另一个预览服务${about ? `（${about}）` : ''}正在使用这个数据目录：${dir}\n` +
      '两个服务同时写入会损坏本地数据库。请先关闭那个预览服务，或用 ILOG_PREVIEW_DIR 指定其他数据目录。');
    this.name = 'PreviewDirLockedError';
    this.owner = owner;
  }
}

// Takes the directory's lock or throws PreviewDirLockedError while another live server holds it.
// A lock whose process has exited is taken over. Releasing is synchronous, so it can run on exit.
export async function lockPreviewDir(dir, { address } = {}) {
  await mkdir(dir, { recursive: true });
  const file = join(dir, lockName);
  const token = randomUUID();
  const pipe = process.platform === 'win32' ? await ownerPipe(pipePrefix + token) : undefined;
  const text = JSON.stringify({
    pid: process.pid, address, pipe: pipe && pipePrefix + token, token, startedAt: new Date().toISOString(),
  }) + '\n';
  try {
    // Each pass creates the lock or clears a stale one away. Servers starting together may need a few.
    for (let pass = 0; pass < 5; pass++) {
      if (await createLock(file, text)) return lockHandle(file, text, token, pipe);
      const lock = await readLock(file);
      if (!lock) continue;
      if (await ownerRunning(lock)) throw new PreviewDirLockedError(dir, lock.owner);
      await removeStaleLock(file, lock.text);
    }
    throw new PreviewDirLockedError(dir);
  } catch (error) {
    pipe?.close();
    throw error;
  }
}

async function createLock(file, text) {
  let handle;
  try {
    handle = await open(file, 'wx', 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') return false;
    throw error;
  }
  try {
    await handle.writeFile(text);
  } catch (error) {
    await handle.close();
    await rm(file, { force: true });
    throw error;
  }
  await handle.close();
  return true;
}

async function readLock(file) {
  let handle;
  try {
    handle = await open(file, 'r');
  } catch (error) {
    if (error.code === 'ENOENT') return undefined;
    throw error;
  }
  try {
    const { mtimeMs } = await handle.stat();
    const text = await handle.readFile('utf8');
    return { text, owner: parseOwner(text), modified: mtimeMs };
  } finally {
    await handle.close();
  }
}

function parseOwner(text) {
  try {
    const owner = JSON.parse(text);
    if (Number.isInteger(owner?.pid) && owner.pid > 0 && owner.pid <= 0x7fffffff) return owner;
  } catch {}
  return undefined;
}

async function ownerRunning({ owner, modified }) {
  if (!owner) return Math.abs(Date.now() - modified) < fillTimeMs;
  // An earlier process may have had this process's ID.
  if (owner.pid === process.pid) return heldTokens.has(owner.token);
  try {
    process.kill(owner.pid, 0);
  } catch (error) {
    // EPERM: the process exists but belongs to another user.
    if (error.code === 'ESRCH') return false;
  }
  if (process.platform === 'win32' && typeof owner.pipe === 'string' && owner.pipe.startsWith(pipePrefix)) {
    return pipeExists(owner.pipe);
  }
  return true;
}

// Windows soon gives an exited process's ID to another program, so there a running PID does not
// prove that the owner is still alive. The owner also keeps a named pipe open, and Windows removes
// it as soon as the owner exits, however it exits.
async function ownerPipe(name) {
  const server = createServer(socket => socket.on('error', () => {}).end());
  try {
    await new Promise((resolve, reject) => server.once('error', reject).listen(name, resolve));
  } catch {
    return undefined;
  }
  server.on('error', () => {}).unref();
  return server;
}

function pipeExists(name) {
  return new Promise(resolve => {
    const socket = connect(name);
    const settle = exists => {
      socket.destroy();
      resolve(exists);
    };
    socket.once('connect', () => settle(true));
    // Only a missing pipe proves that the owner has exited.
    socket.once('error', error => settle(error.code !== 'ENOENT'));
    socket.setTimeout(2_000, () => settle(true));
  });
}

// The stale lock is moved aside before it is deleted. If another server replaced it after it was
// read, the move takes that server's lock instead, and it goes straight back.
async function removeStaleLock(file, staleText) {
  const aside = `${file}.${randomUUID()}.stale`;
  try {
    await rename(file, aside);
  } catch (error) {
    if (error.code === 'ENOENT') return;
    throw error;
  }
  try {
    if (await readFile(aside, 'utf8') !== staleText) await rename(aside, file);
  } finally {
    await rm(aside, { force: true });
  }
}

function lockHandle(file, text, token, pipe) {
  heldTokens.add(token);
  const release = () => {
    if (!heldTokens.delete(token)) return;
    process.off('exit', release);
    try {
      // Leave the file alone if it is no longer this server's lock.
      if (readFileSync(file, 'utf8') === text) rmSync(file, { force: true });
    } catch {}
    pipe?.close();
  };
  // Also covers process.exit() and uncaught exceptions. A killed process leaves its lock behind,
  // and the next server takes it over once it finds that process gone.
  process.once('exit', release);
  return { file, release };
}
