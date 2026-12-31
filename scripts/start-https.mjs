// Windows owns the two loopback listeners. Tailscale owns only the fixed HTTPS route.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { get as httpGet } from 'node:http';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { parseEnv } from 'node:util';
import { publicOrigin } from '../server/https-access.mjs';

const siteRoot = join(import.meta.dirname, '..');
const cli = join(process.env.ProgramFiles, 'Tailscale', 'tailscale.exe');
const sc = join(process.env.SystemRoot, 'System32', 'sc.exe');
const netstat = join(process.env.SystemRoot, 'System32', 'netstat.exe');
let site, key;
const target = 'http://127.0.0.1:4174';
const params = { encoding: 'utf8', timeout: 15000, windowsHide: true };
function status(...args) {
  return JSON.parse(execFileSync(cli, [...args, '--json'], params));
}
function ours(config) {
  const handlers = config.Web?.[key]?.Handlers;
  return config.AllowFunnel?.[key] && handlers?.['/']?.Proxy === target &&
    Object.keys(handlers).length === 1 && config.TCP?.['443']?.HTTPS === true;
}

async function stopPublic() {
  const config = status('funnel', 'status');
  if (ours(config)) {
    execFileSync(cli, ['funnel', '--https=443', 'off'], params);
  }
  for (let n = 0; n < 20; n++) {
    const routes = status('funnel', 'status');
    if (![routes, ...Object.values(routes.Foreground ?? {})].some(ours)) {
      console.log('SITC public HTTPS stopped. Local site remains available.');
      return;
    }
    await delay(500);
  }
  throw new Error('未能关闭本网站的公网入口，请核对 Tailscale 状态。');
}

function gatewayReady() {
  return new Promise(resolve => {
    const req = httpGet({ hostname: '127.0.0.1', port: 4174, path: '/api/health',
      headers: { host: site }, signal: AbortSignal.timeout(3000) }, res => {
      let text = '';
      res.on('data', chunk => { text += chunk; });
      res.on('error', () => resolve(false));
      res.on('end', () => {
        try { resolve(res.statusCode === 200 && JSON.parse(text).service === 'sitc-jiaxiang'); }
        catch { resolve(false); }
      });
    });
    req.on('error', () => resolve(false));
  });
}

async function ensureSite(config) {
  const lock = join(config.ILOG_PREVIEW_DIR, 'server.lock');
  const queryService = () => execFileSync(sc, ['query', 'SITCJiaxiang'], params);
  queryService();
  if (!await gatewayReady()) {
    const start = spawnSync(sc, ['start', 'SITCJiaxiang'], params);
    if (start.error) throw start.error;
  }
  for (let n = 0; n < 90; n++) {
    if (existsSync(lock) && await gatewayReady()) {
      const pid = JSON.parse(readFileSync(lock, 'utf8')).pid;
      const listeners = execFileSync(netstat, ['-ano', '-p', 'tcp'], params).split('\n')
        .map(line => line.trim().split(/\s+/));
      if (![4173, 4174].every(port => listeners.some(cols => cols[1] === '127.0.0.1:' + port &&
          cols[2] === '0.0.0.0:0' && Number(cols.at(-1)) === pid))) {
        throw new Error('网站端口不属于当前网站进程，未发布到公网。');
      }
      const response = await fetch('http://127.0.0.1:4173/', {
        signal: AbortSignal.timeout(5000), redirect: 'error',
      });
      if (response.ok && (await response.text()) === readFileSync(join(siteRoot, 'index.html'), 'utf8')) return;
      throw new Error('网站首页与安装目录不一致，未发布到公网。');
    }
    await delay(700);
  }
  throw new Error('网站服务未就绪，请检查 Windows 服务 SITCJiaxiang。');
}

async function startPublic() {
  const current = status('status');
  if (current.BackendState !== 'Running' || !current.Self?.Online ||
      current.Self.DNSName?.toLowerCase().replace(/\.$/, '') !== site) {
    throw new Error('原域名尚未连接，未在其他地址发布网站。');
  }
  const routes = status('funnel', 'status');
  if (!ours(routes)) {
    if ([routes, ...Object.values(routes.Foreground ?? {})].some(c => c.TCP?.['443'] || c.Web?.[key])) {
      throw new Error('443 已有服务，未改动原配置。');
    }
    execFileSync(cli, ['funnel', '--bg', '--https=443', target], { ...params, timeout: 45000 });
    if (!ours(status('funnel', 'status'))) throw new Error('Tailscale 未确认网站入口。');
  }
  console.log('SITC JIAXIANG  https://' + site + '/');
}

try {
  const installed = readFileSync(join(process.env.ProgramFiles, 'SITC-JIAXIANG', 'site.path'), 'utf8').trim();
  if (realpathSync(installed) !== realpathSync(siteRoot)) {
    throw new Error('请在 Windows 服务已注册的站点目录中运行。');
  }
  const config = parseEnv(readFileSync(join(siteRoot, '.env'), 'utf8'));
  const origin = publicOrigin(config.SITC_HTTPS_ORIGIN);
  if (origin.port) throw new Error('公网入口需要使用标准 HTTPS 端口。');
  site = origin.hostname;
  key = site + ':443';
  if (process.argv.includes('--stop')) await stopPublic();
  else {
    await ensureSite(config);
    if (process.argv.includes('--local')) {
      spawn('explorer.exe', ['http://127.0.0.1:4173/'], { windowsHide: true, stdio: 'ignore' }).unref();
    } else await startPublic();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
