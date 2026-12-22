import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createDialogServer } from './http.mjs';
import { openDialogStore } from './store.mjs';
import { createMockProvider } from './provider.mjs';
import { createDialogService } from './service.mjs';
import { createWorker } from './worker.mjs';
import { createWecom } from './wecom.mjs';

const token = () => randomBytes(32).toString('hex');
export function demoConfig() {
  return {
    mode: 'simulation',
    tenant: 'demo',
    key: randomBytes(32).toString('base64'),
    port: 4180,
    tokens: {
      messages: token(),
      results: token(),
      operators: [{ id: 'demo-operator', token: token(), accounts: ['demo-TH', 'demo-ID', 'demo-MY', 'unassigned'] }],
    },
    bindings: ['TH', 'ID', 'MY'].map((region) => ({
      channel: 'wecom_kf',
      channel_account: 'kf-demo',
      sender_id: 'customer-demo',
      region,
      customer: 'demo',
      account: 'demo-' + region,
      userId: 'operator-' + region,
      version: '1',
    })),
  };
}

export function verifyConfig(config, role) {
  if (config?.mode !== 'simulation')
    throw new Error('Only simulation is enabled without an authorized enterprise write adapter');
  if (
    !['api', 'worker', 'local'].includes(role) ||
    !config.tenant ||
    (role !== 'local' && !config.connectionString) ||
    (config.port != null && (!Number.isInteger(config.port) || config.port < 0 || config.port > 65535)) ||
    (config.enableWecomTest !== undefined && typeof config.enableWecomTest !== 'boolean') ||
    typeof config.key !== 'string' ||
    !/^[a-zA-Z\d+/]{43}=$/.test(config.key)
  )
    throw new Error('Invalid deployment');
  if (
    !Array.isArray(config.bindings) ||
    !config.bindings.length ||
    config.bindings.some(
      (row) =>
        !['wecom_kf', 'wecom_bot'].includes(row.channel) ||
        !['ID', 'TH', 'MY'].includes(row.region) ||
        ![row.sender_id, row.channel_account, row.account, row.customer, row.version, row.userId].every(
          (v) => typeof v === 'string' && v.trim()
        )
    )
  ) {
    throw new Error('Missing booking identity');
  }
  const routes = new Set(
    config.bindings.map((b) => JSON.stringify([b.channel, b.channel_account, b.sender_id, b.region]))
  );
  if (routes.size !== config.bindings.length) throw new Error('Duplicate booking identity');
  const all = [
    config.tokens?.messages,
    config.tokens?.results,
    ...(config.tokens?.operators || []).map((op) => op.token),
  ];
  if (
    all.some((v) => typeof v !== 'string' || v.length < 32 || /\s/.test(v)) ||
    new Set(all).size !== all.length ||
    config.tokens.operators?.some((op) => !op.id || !Array.isArray(op.accounts) || !op.accounts.length)
  )
    throw new Error('Invalid credentials');
  if (config.enableWecomTest) {
    if (role === 'local' || (!config.kf && !config.bot))
      throw new Error('WeCom test requires a dedicated deployment');
    if (
      config.kf &&
      (!config.kf.openKfid ||
        !config.kf.corpId ||
        !config.kf.secret ||
        !config.kf.token ||
        !/^[\w+/]{43}$/.test(config.kf.encodingAESKey))
    )
      throw new Error('Invalid customer service configuration');
    if (config.bot && (!config.bot.botId || !config.bot.secret)) throw new Error('Invalid bot configuration');
    if (
      config.bindings.some(
        (b) => b.channel_account !== (b.channel === 'wecom_kf' ? config.kf?.openKfid : config.bot?.botId)
      )
    ) {
      throw new Error('Mismatched WeCom test identity');
    }
  }
}

export async function startDialog(
  config,
  { role = 'local', now = Date.now, send, interval = 300, manual = false } = {}
) {
  verifyConfig(config, role);
  const store = await openDialogStore({
    encryptionKey: Buffer.from(config.key, 'base64'),
    connectionString: config.connectionString,
    dataDir: config.dataDir,
  });
  let server,
    channel,
    timeout,
    busy,
    closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    if (server?.listening) await new Promise((resolve) => server.close(resolve));
    await busy;
    await channel?.stop?.();
    await store.close();
  };
  try {
    const provider = createMockProvider();
    const { bindings, tokens, tenant } = config;
    channel = config.enableWecomTest
      ? createWecom({ store, bindings, now, kf: config.kf, bot: config.bot })
      : { send: send || (async (_target, _text, id) => ({ id })) };
    const deps = { store, provider, channel, bindings, tenant, now };
    const service = createDialogService({ ...deps, canResume: channel.canResume });
    const worker = createWorker({ ...deps, service });
    if (role !== 'worker') {
      server = createDialogServer({ service, tokens, channel: config.enableWecomTest ? channel : undefined });
      server.listen(config.port ?? 4180, '127.0.0.1');
      await once(server, 'listening');
    }
    if (role !== 'api') {
      await channel.start?.();
      const run = () => {
        busy = worker
          .runOnce()
          .catch(() => {
            console.error('Dialog worker failed. Inspect the queue.');
            return false;
          })
          .then((more) => {
            if (!closed) timeout = setTimeout(run, more ? 0 : interval);
          });
      };
      if (!manual) run();
    }
    return { origin: server && 'http://127.0.0.1:' + server.address().port, worker, provider, close };
  } catch (e) {
    await close();
    throw e;
  }
}

async function loadConfig(role) {
  const path = process.env.BOOKING_DIALOG_CONFIG_FILE;
  if (path) return JSON.parse(await readFile(path, 'utf8'));
  if (role !== 'local') throw new Error('BOOKING_DIALOG_CONFIG_FILE required');
  const home = resolve('.local-data/booking-dialog');
  await mkdir(home, { recursive: true, mode: 0o700 });
  const file = resolve(home, 'config.json');
  try {
    const config = { ...demoConfig(), dataDir: resolve(home, 'db') };
    await writeFile(file, JSON.stringify(config, null, 2), { flag: 'wx', mode: 0o600 });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
  }
  return JSON.parse(await readFile(file, 'utf8'));
}

async function start() {
  const role = process.argv[2]?.slice(2) || 'local';
  const config = await loadConfig(role);
  const app = await startDialog(config, { role });
  console.log('[SIMULATION] Booking dialog ' + role + ' ' + (app.origin || 'ready'));
  for (const signal of ['SIGINT', 'SIGTERM'])
    process.once(signal, () =>
      app.close().catch(() => {
        process.exitCode = 1;
      })
    );
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  start().catch((e) => {
    console.error(
      'Booking dialog could not start. Verify configuration, database and port.',
      e.code === 'EADDRINUSE' ? 'Port in use.' : ''
    );
    process.exitCode = 1;
  });
}
