// Runs inside the Windows service. One process owns the database and both
// loopback listeners. No administrative port or user login is required.
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAccessServer, publicOrigin } from '../../server/https-access.mjs';

let gate, app, stopping = false;
function stop() {
  if (stopping) return;
  stopping = true;
  process.stdin.destroy();
  gate?.close();
  gate?.closeIdleConnections();
  if (app) process.emit('SIGTERM');
}

async function run() {
  const test = process.argv.includes('--test');
  if (!test) process.loadEnvFile();
  const port = test ? Number(process.env.SITC_TEST_PORT) : 4173;
  const accessPort = test ? Number(process.env.SITC_TEST_GATE) : 4174;
  const origin = publicOrigin(test ? 'https://site.example.test' : process.env.SITC_HTTPS_ORIGIN).origin;
  const operators = (process.env.SITC_HTTPS_OPERATORS || '').split(',').map(x => x.trim()).filter(Boolean);
  if (!operators.length || !operators.every(id => /^[A-Za-z0-9][A-Za-z0-9._@-]{1,63}$/.test(id))) {
    throw Object.assign(new Error(), { code: 'OPERATOR_CONFIG' });
  }
  const data = process.env.ILOG_PREVIEW_DIR;
  if (!data || (!test && (!existsSync(join(data, 'storage.key')) || !existsSync(join(data, 'ilog-db'))))) {
    throw Object.assign(new Error(), { code: 'DATABASE_PATH' });
  }
  process.env.HOST = '127.0.0.1';
  process.env.PORT = String(port);
  if (!process.argv.includes('--preview')) throw new Error('Loopback mode required');
  const { start } = await import(pathToFileURL(join(process.cwd(), 'server', 'index.mjs')));
  app = await start();
  if (!app.listening) await once(app, 'listening');
  const url = 'http://127.0.0.1:' + port;
  const get = path => fetch(url + path, { redirect: 'error', signal: AbortSignal.timeout(10000) });
  const health = await get('/api/health');
  const page = await get('/');
  const session = await get('/api/ebooking/session');
  if (!health.ok || (await health.json()).service !== 'sitc-jiaxiang' ||
      !page.ok || (await page.text()) !== readFileSync('index.html', 'utf8') ||
      !session.ok || (await session.json()).account !== null) {
    throw Object.assign(new Error(), { code: 'SITE_CHECK' });
  }
  gate = createAccessServer({ origin, upstreamPort: port, operators });
  gate.listen(accessPort, '127.0.0.1');
  await once(gate, 'listening');
  // The parent closes this private pipe on shutdown or if it exits unexpectedly.
  process.stdin.once('end', stop);
  process.stdin.once('data', stop);
  process.stdin.resume();
  console.log('SITC_READY');
}

run().catch(error => {
  console.error('SITC_START_ERROR ' + (error?.code || error?.name || 'STARTUP'));
  process.exitCode = 1;
  stop();
});
