import { createServer, request as httpRequest } from 'node:http';
import { isIP } from 'node:net';
import { pipeline, Readable } from 'node:stream';
import { constants, createBrotliCompress, createGzip } from 'node:zlib';

import { createSlidingWindowLimiter } from './lib/security-middleware.mjs';

const homepage = path => path === '/' || path === '/index.html';
const signIn = '/api/ebooking/session';
// Never infer the public origin from a client header or a machine hostname.
export function publicOrigin(value) {
  const site = URL.parse(value);
  if (!site || site.protocol !== 'https:' || site.origin !== value) {
    throw Object.assign(new Error('需要准确的 HTTPS 来源。'), { code: 'HTTPS_ORIGIN' });
  }
  return site;
}

const queries = new Set([
  '/api/health', '/api/sitc/ports', '/api/sitc/schedules', '/api/sitc/booking-options',
  '/api/sitc/assistant', '/api/sitc/vessels/search', '/api/sitc/vessel-movement',
  '/api/ebooking', signIn + '/status', signIn + '/viewer/frame',
]);
const actions = new Set([
  '/api/tracking/query', '/api/tracking/detail', '/api/tracking/parse-file',
  '/api/export/tracking-xlsx', '/api/export/schedules-xlsx', '/api/export/schedules',
  signIn + '/viewer/input',
]);

// The HttpOnly SITC cookie stays scoped to /api/ebooking. Both operator pages
// and all writeback requests go through that path and are checked independently.
const publicHead = '<head><meta name="sitc-public" content="1">';
const permission = '/api/ebooking/operator';
const officePages = new Map([
  ['/api/ebooking/admin.html', '/admin.html'],
  ['/api/ebooking/admin-writebacks.html', '/admin-writebacks.html?embed=1'],
]);

function officeRoute(path, method) {
  if (method === 'GET' && (officePages.has(path) || path === permission)) return true;
  const resource = path.slice('/api/ebooking/ilog/'.length);
  if (!path.startsWith('/api/ebooking/ilog/')) return false;
  if (method === 'GET') return ['connections', 'writebacks', 'fees'].includes(resource);
  if (method === 'PATCH') return /^connections\/[A-Z]{2}$/.test(resource);
  return method === 'POST' && (/^connections\/[A-Z]{2}\/(connect|test)$/.test(resource) ||
    /^(?:writebacks|fees)\/[a-zA-Z0-9-]+(?:\/[a-zA-Z0-9-]+)?$/.test(resource));
}

function siteCookie(request) {
  return (request.headers.cookie || '').split(/;\s*/)
    .filter(part => /^(sitc_site_session|sitc_login_attempt)=/.test(part));
}

async function operatorStatus(request, port, operators) {
  const tokens = siteCookie(request).filter(p => p.startsWith('sitc_site_session='));
  if (tokens.length !== 1) return 401;
  try {
    const session = await fetch('http://127.0.0.1:' + port + signIn, {
      headers: { cookie: tokens[0] }, redirect: 'error', signal: AbortSignal.timeout(5000),
    });
    if (!session.ok) { await session.body?.cancel(); return 503; }
    const account = (await session.json())?.account;
    if (!account?.id || typeof account.sitcLoginId !== 'string') return 401;
    return operators.has(account.sitcLoginId.toUpperCase()) ? 200 : 403;
  } catch { return 503; }
}

function customerCopy(path) {
  if (homepage(path)) return html => html.replace('<head>', publicHead);
  if (officePages.has(path)) {
    return html => html.replace('<head>', publicHead + '<base href="/">')
      .replaceAll('href="./admin.html"', 'href="/api/ebooking/admin.html#settings"');
  }
  // A preview flag tells the app to request the private rate workbook.
  if (path === '/api/sitc/live/network' || path === '/api/sitc/network') {
    return json => JSON.stringify({ ...JSON.parse(json), preview: false });
  }
}

// The upstream is also used locally for administration. Publish only customer routes.
// /accounts checks the SITC session and the owner of the requested account upstream.
function publicRoute(path, method, read) {
  if (read && (homepage(path) || path === '/manifest.webmanifest' || queries.has(path) ||
      path.startsWith('/assets/') || path.startsWith('/data/') ||
      /^\/api\/sitc\/(?:live\/)?(?:network|ports\/(?:search|reachable|[A-Z]{2}[A-Z0-9]{3}))$/.test(path) ||
      path === '/api/sitc/live/schedules')) return true;
  if (method === 'POST' && actions.has(path)) return true;
  if (/^\/api\/sitc\/(?:live\/)?maritime-route$/.test(path)) return read || method === 'POST';
  if (path === signIn) return ['GET', 'POST', 'DELETE'].includes(method);
  return (path === '/api/ebooking/accounts' || path.startsWith('/api/ebooking/accounts/')) &&
    ['GET', 'POST', 'PATCH', 'DELETE'].includes(method);
}

function reject(response, status, message) {
  response.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify({ message }));
}

function staticEncoding(request, path, status, headers) {
  // Only compress fixed site files. Keep credentials and account-specific API data separate.
  if (request.method !== 'GET' || status !== 200 || headers['content-encoding'] ||
      !/^(?:\/|\/[\w-]+\.html|\/(?:assets|data)\/.+)$/.test(path) ||
      !/^(?:text\/|application\/(?:javascript|json))/.test(headers['content-type'] ?? '')) return;
  headers.vary = [headers.vary, 'Accept-Encoding'].filter(Boolean).join(', ');
  const weights = { br: 0, gzip: 0 };
  for (const option of (request.headers['accept-encoding'] ?? '').toLowerCase().split(',')) {
    const match = option.trim().match(/^(br|gzip)(?:\s*;\s*q=([01](?:\.\d{0,3})?))?$/);
    if (match) weights[match[1]] = Number(match[2] ?? 1);
  }
  if (!weights.br && !weights.gzip) return;
  delete headers['content-length'];
  if (weights.br >= weights.gzip) {
    headers['content-encoding'] = 'br';
    return createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: 5 } });
  }
  headers['content-encoding'] = 'gzip';
  return createGzip();
}

function forward(request, response, port, path) {
  const host = '127.0.0.1:' + port;
  const headers = { host };
  for (const name of ['content-type', 'content-length', 'accept', 'authorization']) {
    if (request.headers[name]) headers[name] = request.headers[name];
  }
  if (request.headers.origin) headers.origin = 'http://' + host;
  if (path.startsWith('/api/ebooking/') && !officePages.has(path)) {
    const cookies = siteCookie(request);
    if (cookies.length) headers.cookie = cookies.join('; ');
  }
  if (path.startsWith('/api/ebooking/ilog/') && request.headers['x-ebooking-account']) {
    headers['x-ebooking-account'] = request.headers['x-ebooking-account'];
  }

  // The destination is fixed. Never accept a user-supplied proxy target.
  const upstream = httpRequest({
    hostname: '127.0.0.1', port, method: request.method, path: officePages.get(path) || request.url, headers,
  }, result => {
    result.on('error', () => response.destroy());
    const outgoing = { ...result.headers, 'cache-control': 'private, no-store' };
    for (const name of ['connection', 'keep-alive', 'transfer-encoding', 'upgrade']) delete outgoing[name];
    if (outgoing['set-cookie']) {
      outgoing['set-cookie'] = outgoing['set-cookie'].map(value => value + '; Secure');
    }
    function send(body) {
      const encoder = staticEncoding(request, path, result.statusCode, outgoing);
      response.writeHead(result.statusCode, outgoing);
      if (encoder) pipeline(body, encoder, response, error => { if (error) response.destroy(); });
      else body.pipe(response);
    }
    const transform = result.statusCode === 200 && customerCopy(path);
    if (transform) {
      delete outgoing['content-length'];
      delete outgoing.etag;
    }
    if (transform && request.method === 'GET') {
      let page = '';
      result.setEncoding('utf8');
      result.on('data', chunk => { page += chunk; });
      result.on('end', () => {
        if (response.destroyed) return;
        let body;
        try { body = transform(page); }
        catch { return reject(response, 502, '本机网站返回的数据格式不正确。'); }
        send(Readable.from([body]));
      });
    } else {
      send(result);
    }
  });
  upstream.setTimeout(180000, () => upstream.destroy());
  upstream.on('error', () => {
    if (response.headersSent) response.destroy();
    else if (!response.destroyed) reject(response, 502, '本机网站暂时无法连接。');
  });
  request.on('error', () => upstream.destroy());
  response.on('close', () => { if (!response.writableFinished) upstream.destroy(); });
  request.pipe(upstream);
}

export function createAccessServer({ origin, upstreamPort = 4173, operators = [] }) {
  const site = publicOrigin(origin);
  const loginLimit = createSlidingWindowLimiter({ windowMs: 300000, maxRequests: 8 });
  const allowed = new Set(operators.map(id => id.trim().toUpperCase()).filter(Boolean));
  const server = createServer({ requestTimeout: 180000, headersTimeout: 15000 }, async (req, res) => {
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'same-origin');
    const read = req.method === 'GET' || req.method === 'HEAD';
    const host = req.headers.host?.toLowerCase();
    if ((host !== site.host && (site.port || host !== site.hostname + ':443')) ||
        !/^\/(?![\/\\])/.test(req.url) ||
        ((!read || req.headers.origin !== undefined) && req.headers.origin !== origin)) {
      return reject(res, 403, '请从本网站访问。');
    }
    let path;
    try { path = new URL(req.url, origin).pathname; }
    catch { return reject(res, 400, '请求地址无效。'); }
    if (req.headers['sec-fetch-site'] === 'cross-site' &&
        !(read && homepage(path) && req.headers['sec-fetch-mode'] === 'navigate')) {
      return reject(res, 403, '请从本网站访问。');
    }
    const office = allowed.size > 0 && officeRoute(path, req.method);
    if (req.headers['service-worker'] === 'script' || (!office && !publicRoute(path, req.method, read))) {
      return reject(res, 404, '此功能未对外开放。');
    }
    if (office) {
      const status = await operatorStatus(req, upstreamPort, allowed);
      if (res.destroyed) return;
      if (status === 401) return reject(res, 401, '请先登录 SITC 账号。');
      if (status === 403) return reject(res, 403, '当前 SITC 账号无管理权限。');
      if (status !== 200) return reject(res, 503, '暂时无法核对账号权限。');
      if (path === permission) {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        return res.end('{"allowed":true}');
      }
    }
    if (path === signIn && req.method === 'POST') {
      const peer = req.socket.remoteAddress;
      const forwarded = req.headers['x-forwarded-for']?.split(',').at(-1).trim();
      const source = peer === '127.0.0.1' && forwarded && isIP(forwarded) ? forwarded : peer;
      const quota = loginLimit.check(source);
      if (!quota.allowed) {
        res.setHeader('Retry-After', quota.retryAfterSec);
        return reject(res, 429, '登录请求过于频繁，请稍后重试。');
      }
    }
    forward(req, res, upstreamPort, path);
  });
  server.maxConnections = 256;
  return server;
}
