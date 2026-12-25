import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { defaultBusinessType, ilogRegions, validateConnectionField } from '../assets/ilog-connection-fields.js';
import { receiveWith, mapProviderError } from './ilog-api.mjs';
import IlogAccount from './vendor/ilog-account.cjs';
import IlogApi from './vendor/ilog-api-client.cjs';

export class IlogConnectionError extends Error {
  constructor(status, message, errors, code) {
    super(message);
    Object.assign(this, { status, errors, code });
  }
}

// Optional trusted, server-only copy of the assistant's company defaults. Never serve this file as an asset.
export function companyClients(env) {
  let defaults;
  if (env.ILOG_API_DEFAULTS_FILE) {
    try {
      defaults = createRequire(import.meta.url)(resolve(env.ILOG_API_DEFAULTS_FILE));
      if (typeof defaults.clientFor !== 'function') throw new TypeError();
    } catch {
      throw new Error('ILOG_API_DEFAULTS_FILE 应指向服务端可信的订舱助手 ilog-api-defaults.js 文件。');
    }
  }
  const client = code => {
    const prefix = 'ILOG_' + code + '_CLIENT_';
    const clientId = env[prefix + 'ID']?.trim();
    const clientSecret = env[prefix + 'SECRET'];
    if (!clientId && !clientSecret) return null;
    if (!clientId || !clientSecret?.trim()) throw new Error(prefix + 'ID 和 ' + prefix + 'SECRET 须同时设置。');
    return { clientId, clientSecret };
  };
  const local = client('LOCAL');
  // Old extensions sometimes returned the shared client for every unknown
  // region. Only use a dedicated Shanghai default from the new mapping.
  const clients = Object.fromEntries(ilogRegions.map(region => [region,
    client(region) ?? (['HK', 'SH'].includes(region) ? null : local) ??
      (region !== 'SH' || defaults?.businessTypeFor?.('sh') === 'OFC' ? defaults?.clientFor(region.toLowerCase()) : undefined),
  ]));
  if (clients.SH && ilogRegions.some(code => code !== 'SH' && clients[code]?.clientId === clients.SH.clientId))
    throw new Error('ILOG_SH_CLIENT_ID 必须使用获授权的上海专用客户端。');
  return clients;
}

export function publicConnection(connection) {
  if (!connection?.account) return connection;
  const { clientId, hasSecret, ...binding } = connection;
  if (connection.verification === 'untested') {
    // The loopback preview stores only a draft. Its placeholders are never shown as a real identity.
    binding.officeId = '';
    binding.operator = '';
  }
  return binding;
}

function conflict() {
  return new IlogConnectionError(409, '该组织的连接已变更，请刷新页面后重试。');
}

function fieldsFor(region, body, saved, connect, preview) {
  const preferences = ['businessType', 'sales', 'department', 'enabled'];
  const names = connect ? [...preferences, 'account', ...(preview ? [] : ['password'])] : preferences;
  if (Object.keys(body).some(name => name !== 'revision' && !names.includes(name))) {
    throw new IlogConnectionError(422, '请仅提交账号和业务设置。操作员和组织由服务端核验。');
  }
  const sameAccount = !connect || !saved?.account || (typeof body.account === 'string' && saved.account === body.account.trim());
  const values = {
    businessType: saved?.businessType ?? defaultBusinessType(region),
    sales: sameAccount ? saved?.sales ?? '' : '',
    department: sameAccount ? saved?.department ?? '' : '',
    enabled: saved?.enabled ?? true,
    account: '', password: '', ...body, region,
  };
  const errors = {};
  for (const name of names) {
    const error = validateConnectionField(name, values);
    if (error) errors[name] = error;
  }
  if (Object.keys(errors).length) throw new IlogConnectionError(422, '请修正标记的字段。', errors);
  return {
    businessType: values.businessType, sales: values.sales.trim(),
    department: values.department.trim(), enabled: values.enabled,
  };
}

async function verifyOperator(region, account, password, requestProvider) {
  try {
    const identity = await IlogAccount.verify(region.toLowerCase(), account, password, requestProvider);
    return identity.id;
  } catch (error) {
    if (error.code === 'BAD_CREDENTIALS') {
      throw new IlogConnectionError(422, 'iLog 账号核验失败。', { password: '请核对所选组织、账号和密码后重试。' }, error.code);
    }
    if (error.code === 'CHALLENGE') {
      throw new IlogConnectionError(422, 'iLog 要求额外验证，请先在 iLog 网页完成验证后重试。', undefined, error.code);
    }
    const message = error.code === 'CHANGED' ? 'iLog 未返回有效的操作员 ID，请稍后重试。'
      : '暂时无法访问 iLog 登录服务，请检查网络后重试。';
    throw new IlogConnectionError(502, message, undefined, error.code);
  }
}

export async function checkCompany(region, client, operator, businessType, requestProvider, previousOffice, loginScope, account = client.account) {
  const api = IlogApi.createClient({ send: receiveWith(requestProvider), isolateOffice: true, expectedOfficeId: previousOffice, loginScope, account });
  let result;
  try {
    // Sales is an optional per-booking preference, separate from the API login profile.
    result = await api.configure(region.toLowerCase(), client.clientId, client.clientSecret, operator, businessType, '');
  } catch (error) {
    if (!(error instanceof IlogApi.RequestError)) throw error;
    if (error.code === 'ILOG_LOGIN_RATE_LIMIT') throw mapProviderError(error);
    if (error.code === 'OFFICE_CHANGED') throw new IlogConnectionError(409, error.message);
    // Upstream errors may include account data or a list of organizations.
    const message = /组织/.test(error.message) ? '公司 API 必须只授权当前组织，请管理员核对 iLog 授权。'
      : /登录失败/.test(error.message) ? '公司 API 登录失败，请管理员检查服务器上的 iLog 凭证。'
      : '无法读取 iLog 订舱列表，请检查公司 API 的读取权限和网络后重试。';
    throw new IlogConnectionError(422, message);
  }
  return { ...result.credentials, canWrite: result.canWrite };
}

export async function changeConnection(region, body, connect, { store, preview, requestProvider, ilogClients, legacyClient, loginScope }) {
  const saved = connect && !preview ? await store.getCredentials(region) : await store.get(region);
  const revision = saved?.revision ?? null;
  if ((body.revision ?? null) !== revision || (!connect && !saved)) throw conflict();
  const settings = fieldsFor(region, body, saved, connect, preview);
  if (!connect) {
    const updated = await store.updateSettings(region, settings, revision);
    if (!updated) throw conflict();
    if (loginScope && !updated.enabled) await IlogApi.clearLogin(loginScope, region.toLowerCase());
    return publicConnection(updated);
  }

  const account = body.account.trim();
  let verified;
  if (preview) {
    verified = {
      preview: true, officeId: 'preview-' + region, operator: 'preview', clientId: 'preview', clientSecret: 'preview',
    };
  } else {
    const draft = saved?.account && saved.verification === 'untested';
    const company = ilogClients?.[region] ?? (!saved || draft ? await legacyClient?.(region) : null);
    // Preserve custom clients. A rotated company secret can replace only its own client ID.
    const client = !saved || draft || company?.clientId === saved.clientId ? company : saved;
    if (!client?.clientId || !client.clientSecret) {
      throw new IlogConnectionError(409, '该组织尚未配置公司 API，请管理员在服务器上配置后重试。');
    }
    const operator = await verifyOperator(region, account, body.password, requestProvider);
    const api = await checkCompany(region, client, operator, settings.businessType, requestProvider, client.officeId ?? (!draft && saved?.officeId), loginScope, account);
    verified = { ...api, operator };
  }
  const updated = await store.saveVerified(region, { ...settings, ...verified, account }, revision);
  if (!updated) throw conflict();
  return publicConnection(updated);
}
