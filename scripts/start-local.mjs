import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { assistantVersion, siteVersion } from '../server/version.mjs';

process.chdir(fileURLToPath(new URL('../', import.meta.url)));
if (existsSync('.env')) process.loadEnvFile();

async function ensureSite() {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 4173);
  if (!['127.0.0.1', 'localhost', '::1'].includes(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('请检查本机网站的 HOST 和 PORT 配置。');
  }
  if (process.env.SITC_LOCAL_ASSISTANT === '0') throw new Error('本机配置已关闭 SITC 登录服务。');
  const site = `http://${host === '::1' ? '[::1]' : host}:${port}/`;
  async function ready() {
    try {
      const response = await fetch(site + 'api/ebooking/session', { redirect: 'error', signal: AbortSignal.timeout(3000) });
      if (response.ok && (await response.json())?.account === null) {
        if (response.headers.get('X-SITC-Site-Version') === siteVersion &&
            response.headers.get('X-SITC-Assistant-Version') === assistantVersion) return true;
        throw Object.assign(new Error('当前端口运行着另一版 SITC 服务。请保存工作并关闭原服务，再启动本版网站。'),
          { code: 'SITC_VERSION_CHANGED' });
      }
    } catch (error) {
      if (error.code === 'SITC_VERSION_CHANGED') throw error;
      if (error.cause?.code === 'ECONNREFUSED') return false;
    }
    throw new Error(`端口 ${port} 上的服务无法提供 SITC 登录，请检查本机网站配置。`);
  }

  // Reuse an existing server so two processes never open the same local database on repeated launches.
  if (await ready()) return site;
  const server = spawn(process.execPath, ['server/index.mjs', '--preview'], {
    detached: true, windowsHide: true, stdio: 'ignore',
  });
  server.unref();
  for (let attempt = 0; attempt < 80 && server.exitCode === null; attempt++) {
    await delay(250);
    if (await ready()) return site;
  }
  throw new Error('网站启动失败，请检查 Node.js、项目依赖和本机数据库。');
}

try {
  const site = await ensureSite();
  console.log(`SITC JIAXIANG  ${site}`);
  if (process.argv.includes('--open')) {
    spawn('explorer.exe', [site], { windowsHide: true, stdio: 'ignore' }).unref();
  }
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
