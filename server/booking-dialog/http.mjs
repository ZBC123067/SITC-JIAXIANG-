import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { problem } from './service.mjs';

const base = '/api/booking-dialog/v1/';
const matches = (header, token) => {
  if (!token || token.length < 32 || !header) return false;
  const left = Buffer.from(header),
    right = Buffer.from('Bearer ' + token);
  return left.length === right.length && timingSafeEqual(left, right);
};
async function read(req, max = 65536) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > max) throw problem(413, 'body-too-large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
async function body(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) throw problem(415, 'expected-json');
  const raw = await read(req);
  try {
    return JSON.parse(raw);
  } catch {
    throw problem(400, 'invalid-json');
  }
}

export function createDialogServer({ service, tokens, channel }) {
  const secrets = [tokens.messages, tokens.results, ...(tokens.operators || []).map((x) => x.token)];
  if (
    new Set(secrets).size !== secrets.length ||
    secrets.some((s) => typeof s !== 'string' || s.length < 32 || /\s/.test(s))
  )
    throw problem(500, 'invalid-credentials');
  return createServer({ requestTimeout: 15000 }, async (req, res) => {
    res.setHeader('cache-control', 'no-store');
    res.setHeader('x-content-type-options', 'nosniff');
    const send = (status, data) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(data));
    };
    try {
      const url = new URL(req.url, 'http://localhost');
      const path = url.pathname;
      const get = req.method === 'GET',
        post = req.method === 'POST';
      if (path === '/callbacks/wecom/kf' && channel && (get || post)) {
        const reply = await channel.callback(url.searchParams, get ? null : await read(req));
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' });
        return res.end(reply);
      }
      if (get && path === '/health/live') return send(200, { alive: true });
      if (get && path === '/health/ready') return send(200, await service.ready());
      if (get && path === '/health/worker') {
        const health = await service.workerHealth();
        return send(health.ready ? 200 : 503, health);
      }
      if (!path.startsWith(base)) throw problem(404, 'not-found');
      const auth = req.headers.authorization;
      const action = path.slice(base.length);
      if (post && (action === 'messages' || action === 'results')) {
        if (!matches(auth, tokens[action])) throw problem(401, 'unauthorized');
        const result =
          action === 'messages' ? await service.message(await body(req)) : await service.result(await body(req));
        return send(200, result);
      }
      const task = action.match(/^tasks\/([a-f0-9-]{36})\/resolve$/);
      if ((get && action === 'tasks') || (post && task)) {
        const operator = tokens.operators?.find((op) => matches(auth, op.token));
        if (!operator) throw problem(401, 'unauthorized');
        return send(
          200,
          get ? await service.tasks(operator) : await service.resolveTask(task[1], await body(req), operator)
        );
      }
      throw problem(404, 'not-found');
    } catch (e) {
      if (res.headersSent || res.destroyed) return;
      if (Number.isInteger(e.status) && e.status >= 400 && e.status < 500) return send(e.status, { error: e.code });
      send(503, { error: 'service-unavailable' });
    }
  });
}
