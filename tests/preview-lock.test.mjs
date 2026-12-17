import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, realpath, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { get } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { lockPreviewDir, PreviewDirLockedError } from '../server/preview-lock.mjs';

const serverFile = fileURLToPath(new URL('../server/index.mjs', import.meta.url));
const readyLine = 'SITC 系统设置';
const serverTest = { timeout: 120_000 };
// Windows cannot send SIGINT or SIGTERM to another process; kill() ends it at once. The test servers
// instead take a signal's name over IPC and emit it on process, which runs the same handlers.
const signalBridge = 'data:text/javascript,' + encodeURIComponent(
  "process.once('message', signal => { process.disconnect(); process.emit(signal); }); process.channel?.unref();");

// Servers a test launches are killed after it, before its data directories are removed.
function harness(t) {
  const runs = [];
  const dirs = [];
  t.after(async () => {
    for (const { child } of runs) {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    }
    await Promise.all(runs.map(run => run.exited));
    await Promise.all(dirs.map(dir => rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })));
  });
  const launch = (dir, port) => {
    const run = launchServer(dir, port);
    runs.push(run);
    return run;
  };
  return {
    async dataDir() {
      const dir = await mkdtemp(join(await realpath(tmpdir()), 'sitc-preview-lock-'));
      dirs.push(dir);
      return dir;
    },
    launch,
    start: (dir, port) => untilReady(launch(dir, port)),
  };
}

// Runs `node server/index.mjs --preview` on the given data directory, without the SITC browser or live sync.
function launchServer(dir, port) {
  const env = {
    ...process.env, HOST: '127.0.0.1', PORT: String(port), ILOG_PREVIEW_DIR: dir,
    SITC_LOCAL_ASSISTANT: '0', SITC_CLIENT_ID: '', SITC_CLIENT_SECRET: '',
  };
  delete env.NODE_TEST_CONTEXT;
  const child = spawn(process.execPath, ['--import', signalBridge, serverFile, '--preview'],
    { env, stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
  const run = { child, port, stdout: '', stderr: '' };
  child.stdout.setEncoding('utf8').on('data', chunk => { run.stdout += chunk; });
  child.stderr.setEncoding('utf8').on('data', chunk => { run.stderr += chunk; });
  run.exited = new Promise(resolve => child.once('close', code => resolve(code)));
  return run;
}

function untilReady(run) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The preview server did not start.\n' + run.stderr)), 60_000);
    const check = () => {
      if (!run.stdout.includes(readyLine)) return;
      clearTimeout(timer);
      resolve(run);
    };
    run.child.stdout.on('data', check);
    run.exited.then(code => {
      clearTimeout(timer);
      reject(new Error(`The preview server exited with ${code}.\n` + run.stderr));
    });
  });
}

async function freePort() {
  const server = createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise(resolve => server.close(resolve));
  return port;
}

// Every file and directory with its size and modification time.
async function snapshot(dir) {
  const names = await readdir(dir, { recursive: true });
  const rows = await Promise.all(names.map(async name => {
    const info = await stat(join(dir, name));
    return [name, info.isDirectory() ? 'dir' : info.size, info.mtimeMs].join(' ');
  }));
  return rows.sort();
}

const readLock = async dir => JSON.parse(await readFile(join(dir, 'server.lock'), 'utf8'));

function status(port, path) {
  return new Promise((resolve, reject) => {
    get({ host: '127.0.0.1', port, path, agent: false }, response => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject);
  });
}

test('the data directory lock refuses a second holder until it is released', async t => {
  const dir = await harness(t).dataDir();
  const lock = await lockPreviewDir(dir, { address: 'http://127.0.0.1:4173/' });
  t.after(lock.release);
  assert.equal((await readLock(dir)).pid, process.pid);
  await assert.rejects(lockPreviewDir(dir), error => error instanceof PreviewDirLockedError &&
    error.owner.pid === process.pid && error.message.includes(`进程 ${process.pid}，http://127.0.0.1:4173/`));
  lock.release();
  assert.deepEqual(await readdir(dir), []);
  (await lockPreviewDir(dir)).release();
});

test('a lock whose process has exited is taken over', async t => {
  const dir = await harness(t).dataDir();
  const exited = spawn(process.execPath, ['-e', '']);
  await once(exited, 'exit');
  // Left by a process that has exited, and by an earlier process that had this process's ID.
  for (const owner of [{ pid: exited.pid, token: randomUUID() }, { pid: process.pid, token: randomUUID() }]) {
    await writeFile(join(dir, 'server.lock'), JSON.stringify(owner));
    const lock = await lockPreviewDir(dir);
    assert.equal((await readLock(dir)).pid, process.pid);
    assert.deepEqual(await readdir(dir), ['server.lock']);
    lock.release();
  }
});

test('an empty lock is respected only while its server could still be writing it', async t => {
  const dir = await harness(t).dataDir();
  const file = join(dir, 'server.lock');
  await writeFile(file, '');
  await assert.rejects(lockPreviewDir(dir), PreviewDirLockedError);
  const minuteAgo = new Date(Date.now() - 60_000);
  await utimes(file, minuteAgo, minuteAgo);
  (await lockPreviewDir(dir)).release();
  assert.deepEqual(await readdir(dir), []);
});

test('releasing leaves a lock that another server has written since', async t => {
  const dir = await harness(t).dataDir();
  const lock = await lockPreviewDir(dir);
  const replacement = JSON.stringify({ pid: process.pid, token: randomUUID() });
  await writeFile(lock.file, replacement);
  lock.release();
  assert.equal(await readFile(lock.file, 'utf8'), replacement);
});

test('a second preview server refuses the data directory of a running one and leaves it untouched', serverTest, async t => {
  const { dataDir, launch, start } = harness(t);
  const dir = await dataDir();
  const first = await start(dir, await freePort());
  assert.equal((await readLock(dir)).pid, first.child.pid);
  const before = await snapshot(dir);

  const held = new RegExp(`另一个预览服务（进程 ${first.child.pid}，http://127\\.0\\.0\\.1:${first.port}/）正在使用这个数据目录`);
  // On another port, and on the same port, where the lock is still the reason given.
  for (const port of [await freePort(), first.port]) {
    const second = launch(dir, port);
    assert.equal(await second.exited, 1);
    assert.match(second.stderr, held);
    assert.doesNotMatch(second.stdout, new RegExp(readyLine));
  }
  assert.deepEqual(await snapshot(dir), before);
  assert.equal(await status(first.port, '/VERSION.txt'), 200);
});

test('a preview server releases its lock when it is stopped', serverTest, async t => {
  const { dataDir, start } = harness(t);
  const dir = await dataDir();
  for (const signal of ['SIGINT', 'SIGTERM']) {
    const run = await start(dir, await freePort());
    assert.equal((await readLock(dir)).pid, run.child.pid);
    run.child.send(signal);
    assert.equal(await run.exited, 0, run.stderr);
    await assert.rejects(stat(join(dir, 'server.lock')), { code: 'ENOENT' });
  }
});

test('a lock left by a server that was killed is taken over by the next server', serverTest, async t => {
  const { dataDir, start } = harness(t);
  const dir = await dataDir();
  const killed = await start(dir, await freePort());
  killed.child.kill('SIGKILL');
  await killed.exited;
  assert.equal((await readLock(dir)).pid, killed.child.pid);

  const next = await start(dir, await freePort());
  assert.equal((await readLock(dir)).pid, next.child.pid);
  assert.equal(await status(next.port, '/VERSION.txt'), 200);
});

test('on Windows, a lock whose process ID now belongs to another program is taken over', {
  ...serverTest, skip: process.platform !== 'win32' && 'only Windows locks check the owner pipe',
}, async t => {
  const { dataDir, start } = harness(t);
  const dir = await dataDir();
  // This test process is running, but it is not a preview server and has no owner pipe.
  await writeFile(join(dir, 'server.lock'), JSON.stringify({
    pid: process.pid, pipe: `\\\\.\\pipe\\sitc-jiaxiang-preview-${randomUUID()}`, token: randomUUID(),
  }));
  const run = await start(dir, await freePort());
  assert.equal((await readLock(dir)).pid, run.child.pid);
});

test('a preview server whose port is taken stops before it opens the database', serverTest, async t => {
  const { dataDir, launch } = harness(t);
  const dir = await dataDir();
  const blocker = createServer();
  await new Promise(resolve => blocker.listen(0, '127.0.0.1', resolve));
  t.after(() => blocker.close());
  const { port } = blocker.address();

  const run = launch(dir, port);
  assert.equal(await run.exited, 1);
  assert.match(run.stderr, new RegExp(`端口 ${port} 已被占用`));
  assert.deepEqual(await readdir(dir), []);
});

test('a preview server reports a local database that cannot be opened', serverTest, async t => {
  const { dataDir, launch } = harness(t);
  const dir = await dataDir();
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite(join(dir, 'ilog-db'));
  await db.exec('SELECT 1');
  await db.close();
  // Without its WAL the database has no checkpoint record to start from.
  const wal = join(dir, 'ilog-db', 'pg_wal');
  for (const name of await readdir(wal)) {
    if (/^[0-9A-F]{24}$/.test(name)) await writeFile(join(wal, name), Buffer.alloc((await stat(join(wal, name))).size));
  }

  const run = launch(dir, await freePort());
  assert.equal(await run.exited, 1);
  assert.match(run.stderr, /无法打开本地数据库：.*ilog-db/);
  assert.doesNotMatch(run.stderr, /另一个预览服务|无法启动服务/);
  await assert.rejects(stat(join(dir, 'server.lock')), { code: 'ENOENT' });
});
