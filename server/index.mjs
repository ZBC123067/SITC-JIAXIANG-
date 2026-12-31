import { createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { isIP } from "node:net";
import { basename, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { serveFile } from "./static-files.mjs";
import { searchSitcPorts } from "./sitc-ports.mjs";
import { createSitcScheduleService } from "./sitc-schedules.mjs";
import { createLiveApi } from "./lib/live-api-router.mjs";
import { createSitcBookingProvider, SitcBookingError } from "./sitc-booking.mjs";
import { createIlogWriteback, IlogWritebackError } from "./ilog-writeback.mjs";
import { createIlogSessions } from "./ilog-api.mjs";
import { createFeeStore } from "./ilog-fee-store.mjs";
import { handleFees } from "./ilog-fees.mjs";
import { reviewSummary } from "./ilog-review.mjs";
import { changeConnection, checkCompany, companyClients, IlogConnectionError, publicConnection } from "./ilog-connection.mjs";
import { ilogRegions, validateConnectionField } from "../assets/ilog-connection-fields.js";
import { createEbookingStore, ebookingRegions, EbookingStoreError } from "./ebooking-store.mjs";
import { attemptCookie, cookieHeader, EbookingAuthError, ownerFor, readCookie, sessionCookie, validateSignIn } from "./ebooking-auth.mjs";

import { lockPreviewDir, PreviewDirLockedError } from "./preview-lock.mjs";
import { assistantVersion, siteVersion } from "./version.mjs";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const connectionsPath = "/api/ilog/connections";
const writebacksPath = "/api/ilog/writebacks";
const feesPath = "/api/ilog/fees";
const assistantPath = "/api/sitc/assistant";
const ebookingPath = "/api/ebooking";
const assistantActions = new Map([
  ["connect", "open"], ["read", "readMaterials"], ["search", "search"], ["prepare", "prepare"],
  ["tasks", "materialTasks"], ["history", "receiptHistory"], ["attachment", "attachment"],
  ["import", "importMaterials"], ["edit", "editDocument"], ["review", "review"], ["submit", "submit"], ["receipt", "receipt"],
]);
const loopbackHosts = new Set(["127.0.0.1", "localhost", "::1"]);
const loopbackAddresses = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);
const ilogLoginUrl = "https://logistics.sitc.com/mcpapi/api/v1/auth/login";
const bodyLimit = 16 * 1024;
// Bodies up to this size are ordinary requests. Larger ones are uploads, which may take longer.
const uploadLimit = 128 * 1024;

class ApiError extends Error {
  constructor(status, message, errors, code) {
    super(message);
    this.status = status;
    this.errors = errors;
    this.code = code;
  }
}

function sendJson(response, status, value) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  response.end(JSON.stringify(value));
}

async function serveStatic(request, response, path, rootDir) {
  if (request.method !== "GET" && request.method !== "HEAD") throw new ApiError(405, "该页面只支持读取。");
  if (!await serveFile(request, response, path, rootDir)) throw new ApiError(404, "找不到页面。");
}

function previewOrigin(request) {
  const host = request.headers.host;
  if (!loopbackAddresses.has(request.socket.remoteAddress) || !/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host ?? "")) {
    throw new ApiError(403, "本地预览仅供本机使用。");
  }
  return new URL("http://" + host).origin;
}

function checkOrigin(request, allowedOrigin) {
  const origin = request.headers.origin;
  if (request.headers["sec-fetch-site"] === "cross-site" || (origin && origin !== allowedOrigin)) {
    throw new ApiError(403, "请从当前管理后台发起请求。");
  }
}

async function requireAdmin(request, options) {
  const authorization = request.headers.authorization;
  if (!/^Bearer [A-Za-z0-9._-]{1,8192}$/i.test(authorization ?? "")) {
    throw new ApiError(401, "请先登录管理后台。");
  }
  let reply;
  try {
    reply = await options.requestProvider(options.supabaseUrl + "/rest/v1/rpc/is_admin", {
      method: "POST",
      headers: {
        apikey: options.supabasePublishableKey,
        authorization,
        "content-type": "application/json"
      },
      body: "{}",
      redirect: "error",
      signal: AbortSignal.timeout(5000)
    });
  } catch {
    throw new ApiError(503, "暂时无法验证管理员权限，请稍后重试。");
  }
  if (reply.status === 401) throw new ApiError(401, "登录已失效，请重新登录。");
  if (reply.status >= 500) throw new ApiError(503, "暂时无法验证管理员权限，请稍后重试。");
  if (!reply.ok || (await reply.json().catch(() => false)) !== true) {
    throw new ApiError(403, "当前账号没有管理员权限。");
  }
}

async function requireMember(request, options) {
  const authorization = request.headers.authorization;
  if (!/^Bearer [A-Za-z0-9._-]{1,8192}$/i.test(authorization ?? "")) {
    throw new ApiError(401, "请先登录 SITC-JIAXIANG。", undefined, "sign-in-required");
  }
  let reply;
  try {
    reply = await options.requestProvider(options.supabaseUrl + "/auth/v1/user", {
      headers: { apikey: options.supabasePublishableKey, authorization },
      redirect: "error", signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new ApiError(503, "暂时无法确认登录状态，请稍后重试。");
  }
  if (reply.status === 401 || reply.status === 403) {
    throw new ApiError(401, "登录已失效，请重新登录。", undefined, "sign-in-required");
  }
  const user = reply.ok ? await reply.json().catch(() => null) : null;
  if (typeof user?.id !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(user.id)) {
    throw new ApiError(503, "暂时无法确认登录状态，请稍后重试。");
  }
  return { userId: user.id };
}

async function readJson(request, limit = bodyLimit) {
  if (request.headers["content-type"]?.toLowerCase().split(";")[0].trim() !== "application/json") {
    throw new ApiError(415, "请提交 JSON 格式的配置。");
  }
  if (Number(request.headers["content-length"]) > limit) {
    request.resume();
    throw new ApiError(413, "配置内容过长。");
  }
  const chunks = [];
  let length = 0;
  const late = limit > uploadLimit ? undefined : setTimeout(() => request.destroy(new ApiError(408, "接收超时，请重试。")), 15_000);
  try {
    for await (const chunk of request.iterator({ destroyOnReturn: false })) {
      length += chunk.length;
      if (length > limit) {
        request.resume();
        throw new ApiError(413, "配置内容过长。");
      }
      chunks.push(chunk);
    }
  } finally {
    clearTimeout(late);
  }
  let value;
  try {
    value = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new ApiError(400, "配置格式有误，请检查后重试。");
  }
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new ApiError(400, "请提交一组配置字段。");
  return value;
}

function validateConfig(value) {
  const errors = {};
  const fields = {};
  for (const [name, label, max, required] of [
    ["officeId", "组织代码", 128, true],
    ["clientId", "Client ID", 128, true],
    ["clientSecret", "Client Secret", 512, false],
    ["operator", "默认操作员", 128, true],
    ["sales", "默认销售员", 128, false]
  ]) {
    const original = value[name];
    let field = typeof original === "string" ? original.trim() : "";
    if (name === "clientSecret" && field) field = original;
    if ((original !== undefined && typeof original !== "string") || (required && field === "")) {
      errors[name] = `请填写${label}。`;
    } else if (field.length > max || /[\x00-\x1f\x7f]/.test(field)) {
      errors[name] = `${label}应为不超过 ${max} 个字符的单行文本。`;
    }
    fields[name] = field;
  }
  if (validateConnectionField("businessType", value)) errors.businessType = "请选择业务类型。";
  if (typeof value.enabled !== "boolean") errors.enabled = "请选择连接是否启用。";
  if (Object.keys(errors).length) throw new ApiError(422, "请修正标记的字段。", errors);
  return { ...fields, businessType: value.businessType, enabled: value.enabled };
}

async function verifyCredentials(credentials, requestProvider, loginScope) {
  if (credentials.account) {
    if (credentials.verification === "untested") throw new ApiError(409, "请先使用 iLog 账号完成连接。");
    try {
      const { canWrite } = await checkCompany(credentials.region, credentials, credentials.operator,
        credentials.businessType, requestProvider, credentials.officeId, loginScope);
      return { ok: true, canWrite, message: "组织授权和订舱读取测试通过。" };
    } catch (error) {
      if (!(error instanceof IlogConnectionError)) throw error;
      return { ok: false, message: error.message };
    }
  }
  let reply;
  let value;
  try {
    reply = await requestProvider(ilogLoginUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientId: credentials.clientId, clientSecret: credentials.clientSecret }),
      redirect: "error",
      signal: AbortSignal.timeout(8000)
    });
    value = await reply.json().catch(() => null);
  } catch {
    return { ok: false, message: "暂时无法连接 iLog，请检查服务器网络后重试。" };
  }
  if (!reply.ok || String(value?.code) !== "0" || typeof value.data?.token !== "string" || !value.data.token) {
    return { ok: false, message: "iLog 登录验证未通过，请检查已保存的 Client ID 和 Client Secret。" };
  }
  if (!Array.isArray(value.data.officeIds) || !value.data.officeIds.includes(credentials.officeId)) {
    return { ok: false, message: "iLog 凭证未授权此组织，请核对组织代码及权限。" };
  }
  return { ok: true, message: "登录和组织授权验证通过。" };
}

async function ilogContext(request, options) {
  const { preview, ebooking, requestProvider, store } = options;
  // Custom integrations can supply an already scoped store. The PostgreSQL store always
  // resolves the signed-in e-booking identity before exposing a connection or receipt.
  if (!store?.forAccount) return options;
  let account, actor, localBookings;
  if (preview) {
    const current = await ebooking?.auth.current(readCookie(request, sessionCookie));
    if (current) {
      account = await ebooking.store.own(current.owner);
      if (account?.sitcLoginId !== current.loginId) account = null;
      if (account && ebooking.sessions?.get && request.url.startsWith(ebookingPath + "/ilog/writebacks")) {
        localBookings = ebooking.sessions.get(account.id, { ownerId: current.owner, loginId: account.sitcLoginId });
      }
    }
    if (!account) throw new ApiError(401, "请先在订舱前台登录 e-booking 账号。", undefined, "sign-in-required");
  } else {
    actor = await requireMember(request, options);
    account = await options.ebookingStore.own(actor.userId);
    if (!account) throw new ApiError(403, "当前管理员尚未关联 e-booking 账号，请先配置账号和订舱地区。");
  }
  // iLog connections are scoped to the account's region, so a new account sets its region first.
  if (!account.region) {
    throw new ApiError(403, "请先在「网上订舱」的「我的 SITC 账号」里选择订舱地区，再使用 iLog。", undefined, "region-required");
  }
  if (!ebookingRegions.includes(account.region)) throw new ApiError(403, "请核对当前 e-booking 账号的订舱地区。");
  const expected = request.headers["x-ebooking-account"];
  if ((request.method !== "GET" || expected !== undefined) && expected !== account.id) {
    throw new ApiError(409, "e-booking 账号已变更，请重新核对当前账号。", undefined, "ebooking-account-changed");
  }
  const regions = [account.region, "HK"];
  // Shanghai is an additional iLog organization, never a SITC login region.
  // A company credential alone cannot grant a customer access to it.
  if (options.shanghaiAccounts?.has(account.id.toLowerCase())) regions.push("SH");
  const scoped = store.forAccount(account.id, regions);
  const ebookingAccount = { id: account.id, sitcLoginId: account.sitcLoginId, region: account.region };
  const loginScope = preview ? {} : options.ilogSessions.get(account.id, request.headers.authorization);
  return {
    ...options, actor, scope: { ebookingAccount, regions }, store: scoped, loginScope, localBookings,
    fees: createFeeStore(store.query, account.id, account.region),
    ilogWriteback: createIlogWriteback({ store: scoped, preview, requestProvider, loginScope }),
    // Only a legacy company client without a personal binding can seed a new connection.
    async legacyClient(region) {
      const legacy = await store.getCredentials(region);
      if (!legacy?.enabled || legacy.account) return null;
      return { clientId: legacy.clientId, clientSecret: legacy.clientSecret, officeId: legacy.officeId };
    },
  };
}

function checkIlogRegion(region, options) {
  if (options.scope && !options.scope.regions.includes(region)) {
    throw new ApiError(403, "当前 e-booking 账号未获该 iLog 组织授权。");
  }
}

async function handleApi(request, response, path, options) {
  const { preview, requestProvider } = options;
  const allowedOrigin = preview ? previewOrigin(request) : options.publicOrigin;
  checkOrigin(request, allowedOrigin);
  if (!preview) await requireAdmin(request, options);
  // Preview only. Applying rows and publishing the dataset remain separate admin actions.
  if (path === "/api/rates/preview") {
    if (request.method !== "POST") throw new ApiError(405, "请上传 Excel 运价表。");
    const { base64 } = await readJson(request, 3 * 1024 * 1024);
    if (typeof base64 !== "string" || !/^[a-zA-Z0-9+/]+={0,2}$/.test(base64)) {
      throw new ApiError(400, "请上传 .xls 或 .xlsx 格式的运价表。");
    }
    const bytes = Buffer.from(base64, "base64");
    if (bytes.length > 2 * 1024 * 1024) throw new ApiError(413, "单个文件不能超过 2 MB。");
    if (!["d0cf11e0a1b11ae1", "504b0304"].some(signature => bytes.subarray(0, 8).toString("hex").startsWith(signature))) {
      throw new ApiError(422, "无法识别 Excel 文件，请核对格式。");
    }
    const { parseRateWorkbook } = await import("./rate-import.mjs");
    let parsed;
    try { parsed = parseRateWorkbook(bytes); }
    catch { throw new ApiError(422, "未能解析运价表，请核对工作表名称、表头和日期。"); }
    return sendJson(response, 200, parsed);
  }
  if (path.startsWith("/api/ilog/")) options = await ilogContext(request, options);
  const { store, scope } = options;
  if (path === "/api/ilog/session" && request.method === "DELETE" && scope) {
    await options.ilogSessions.clear(scope.ebookingAccount.id, request.headers.authorization);
    return sendJson(response, 200, { cleared: true });
  }
  if (path === writebacksPath || path.startsWith(writebacksPath + "/")) {
    return handleWriteback(request, response, path, options);
  }
  if (path === feesPath || path.startsWith(feesPath + "/")) {
    if (path === feesPath && request.method === "GET") return sendJson(response, 200, await handleFees("", {}, options));
    const action = path.slice(feesPath.length + 1);
    if (!action || request.method !== "POST") throw new ApiError(405, "该接口不支持此请求方式。");
    const limit = action === "import" ? 35 * 1024 * 1024 : action === "export" ? 8 * 1024 * 1024
      : action === "options" ? 2 * 1024 * 1024 : 128 * 1024;
    return sendJson(response, 200, await handleFees(action, await readJson(request, limit), options));
  }
  if (path === connectionsPath && request.method === "GET") {
    return sendJson(response, 200, { mode: preview ? "preview" : "server", ...scope, connections: (await store.list()).map(publicConnection) });
  }
  const match = /^\/api\/ilog\/connections\/([A-Z]{2})(?:\/(test|connect))?$/.exec(path);
  if (!match || !ilogRegions.includes(match[1])) throw new ApiError(404, "找不到该接口或组织。");
  const [, region, action] = match;
  checkIlogRegion(region, options);
  if ((action === "connect" && request.method === "POST") || (!action && request.method === "PATCH")) {
    const connection = await changeConnection(region, await readJson(request), action === "connect", options);
    return sendJson(response, 200, { connection });
  }
  // Legacy API client configuration is available only until an account is bound.
  if (!action && request.method === "PUT") {
    if (scope) throw new ApiError(409, "请使用当前 e-booking 账号对应的 iLog 登录账号连接。");
    const config = validateConfig(await readJson(request));
    try {
      return sendJson(response, 200, { connection: await store.save(region, config) });
    } catch (error) {
      if (error.code === "ACCOUNT_BOUND") throw new ApiError(409, "该组织已绑定 iLog 账号，请刷新后使用账号连接。");
      if (error.code !== "SECRET_REQUIRED") throw error;
      throw new ApiError(422, "请填写 Client Secret。", { clientSecret: "首次配置或更换 Client ID 时，请填写对应的 Client Secret。" });
    }
  }
  if (action === "test" && request.method === "POST") {
    if (preview) throw new ApiError(409, "本地预览可保存配置。请部署后使用实际凭证验证 iLog 连接。");
    const credentials = await store.getCredentials(region);
    if (!credentials) throw new ApiError(409, "请先保存该组织的配置。");
    const result = await verifyCredentials(credentials, requestProvider, options.loginScope);
    const connection = await store.setVerification(region, credentials.revision, result.ok ? "verified" : "failed", result.canWrite);
    if (!connection) throw new ApiError(409, "配置在验证期间发生变化，请重新验证。");
    return sendJson(response, result.ok ? 200 : 422, { connection: publicConnection(connection), message: result.message });
  }
  throw new ApiError(405, "该接口不支持此请求方式。");
}

function bookingProvider(options) {
  if (options.preview || !options.sitcBooking || options.sitcBooking.configured === false) {
    throw new ApiError(503, "服务器尚未配置 SITC 授权查询。", undefined, "integration-unavailable");
  }
  return options.sitcBooking;
}

async function handleBookingOptions(request, response, url, options) {
  if (request.method !== "GET") throw new ApiError(405, "该接口只支持查询。");
  checkOrigin(request, options.preview ? previewOrigin(request) : options.publicOrigin);
  const provider = bookingProvider(options);
  const actor = await requireMember(request, options);
  const keys = ["origin", "destination", "startDate", "mode", "receiptPort", "transitPort"];
  const query = Object.fromEntries(keys.map(key => [key, url.searchParams.get(key)]));
  if (url.searchParams.has("rangeWeeks")) query.rangeWeeks = url.searchParams.get("rangeWeeks");
  return sendJson(response, 200, await provider.search(query, actor));
}

async function handleLocalAssistant(request, response, path, options) {
  const browser = options.preview ? options.assistantBrowser : undefined;
  checkOrigin(request, options.preview ? previewOrigin(request) : options.publicOrigin);
  if (path === assistantPath && request.method === "GET") {
    if (browser) response.setHeader("X-SITC-Assistant-Version", assistantVersion);
    return sendJson(response, 200, { enabled: Boolean(browser) });
  }
  // With SITC account sign-in available, booking is only for signed-in customers, each through the browser
  // of their own SITC account; this shared browser is then not used for bookings.
  const auth = options.ebooking?.auth;
  if (auth) {
    if (!await auth.current(readCookie(request, sessionCookie))) {
      throw new ApiError(401, "请先用 SITC 账户登录，登录后才能订舱。", undefined, "sign-in-required");
    }
    throw new ApiError(403, "订舱使用你登录的 SITC 账户，请重新打开一键订舱。", undefined, "use-signed-in-account");
  }
  return runAssistant(request, response, browser, path.slice(assistantPath.length + 1));
}

async function runAssistant(request, response, browser, action) {
  const method = assistantActions.get(action);
  if (!browser || !method || typeof browser[method] !== "function") throw new ApiError(404, "本地 SITC 订舱操作尚未启用。");
  if (request.method !== "POST") throw new ApiError(405, "该接口不支持此请求方式。");
  const limit = ["importMaterials", "readMaterials", "attachment"].includes(method) ? 36 * 1024 * 1024 : method === "editDocument" ? 1024 * 1024 : method === "search" ? 64 * 1024 : bodyLimit;
  const input = await readJson(request, limit);
  if (method === "submit" && input.confirmed !== true) throw new ApiError(422, "请先核对本票资料并确认提交至 SITC。");
  try {
    return sendJson(response, 200, await browser[method](input));
  } catch (error) {
    if (![400, 401, 403, 404, 409, 413, 422, 429, 502, 503, 504].includes(error?.status)) throw error;
    throw new ApiError(error.status, error.message, undefined, error.code);
  }
}

async function assistantCall(operation) {
  try {
    return await operation();
  } catch (error) {
    if (![400, 401, 403, 404, 409, 413, 422, 429, 502, 503, 504].includes(error?.status)) throw error;
    throw new ApiError(error.status, error.message, error.errors, error.code);
  }
}

// Customer sign-in: the SITC ebusiness account and password, verified on the SITC official site.
async function handleSignIn(request, response, parts, { store, sessions, auth }) {
  const setCookies = (...cookies) => response.setHeader("set-cookie", cookies);
  const finish = async attemptId => {
    const { account, value, remember } = await auth.complete(attemptId, async attempt => {
      const owner = ownerFor(attempt.loginId);
      const linked = await store.claim(owner, attempt.loginId, { region: attempt.region });
      if (attempt.saved) await store.saveSession(owner, linked.id, attempt.saved);
      // The account's own browser starts again from the sign-in just made.
      const account = await store.markSignedIn(owner, linked.id);
      await sessions.reset(account.id);
      return account;
    });
    const maxAge = remember ? auth.sessionMaxAge : undefined;
    setCookies(cookieHeader(sessionCookie, value, maxAge), cookieHeader(attemptCookie, "", 0));
    return { signedIn: true, account };
  };
  const step = parts[1] || "";
  if (step === "" && request.method === "GET") {
    const current = await auth.current(readCookie(request, sessionCookie));
    return sendJson(response, 200, { account: current ? await store.own(current.owner) : null });
  }
  if (step === "" && request.method === "DELETE") {
    await auth.endAttempt(readCookie(request, attemptCookie));
    await auth.signOut(readCookie(request, sessionCookie));
    setCookies(cookieHeader(sessionCookie, "", 0), cookieHeader(attemptCookie, "", 0));
    return sendJson(response, 200, { signedIn: false });
  }
  if (step === "" && request.method === "POST") {
    const input = await readJson(request, 2048);
    const { loginId, password, remember } = validateSignIn(input);
    const intent = input.intent ?? "login";
    if (!["login", "register"].includes(intent)) throw new ApiError(422, "请选择登录或注册。");
    // Registration needs no region; it is set later under My SITC account. A region sent by an older page must be valid.
    const region = intent === "register" && input.region ? input.region : undefined;
    if (region !== undefined && !ebookingRegions.includes(region)) {
      throw new ApiError(422, "请选择有效的订舱地区。", { region: "请选择有效的订舱地区。" }, "invalid-account");
    }
    await auth.endAttempt(readCookie(request, attemptCookie));
    if (intent === "login" && !await store.hasLogin(loginId)) {
      setCookies(cookieHeader(attemptCookie, "", 0));
      return sendJson(response, 200, { registrationRequired: true, loginId });
    }
    const { id, attempt } = auth.start(loginId, remember, region);
    try {
      // viewerLogin opens the official page and submits the form in the same isolated browser.
      const result = await assistantCall(() => attempt.browser.viewerLogin({ loginId, password, remember }));
      if (result.signedIn) return sendJson(response, 200, await finish(id));
    } catch (error) {
      await auth.endAttempt(id);
      throw error;
    }
    // SITC asks for its slider check; the customer completes it on the SITC page shown in SITC-JIAXIANG.
    setCookies(cookieHeader(attemptCookie, id, auth.attemptMaxAge));
    return sendJson(response, 200, { signedIn: false, verification: true, loginId });
  }
  const attemptId = readCookie(request, attemptCookie);
  const attempt = auth.attempt(attemptId);
  if (!attempt) throw new ApiError(409, "登录已超时，请重新输入 SITC 账户和密码。", undefined, "sign-in-expired");
  if (step === "status" && parts.length === 2 && request.method === "GET") {
    const status = await assistantCall(() => attempt.browser.status());
    return sendJson(response, 200, status.signedIn ? await finish(attemptId) : { signedIn: false });
  }
  if (step === "viewer" && parts[2] === "frame" && parts.length === 3 && request.method === "GET") {
    return sendJson(response, 200, await assistantCall(() => attempt.browser.viewerFrame()));
  }
  if (step === "viewer" && parts[2] === "input" && parts.length === 3 && request.method === "POST") {
    return sendJson(response, 200, await assistantCall(async () => attempt.browser.viewerInput(await readJson(request, 2048))));
  }
  throw new ApiError(404, "找不到该登录接口。");
}

async function handleEbooking(request, response, path, options) {
  checkOrigin(request, options.preview ? previewOrigin(request) : options.publicOrigin);
  const ebooking = options.preview ? options.ebooking : undefined;
  if (path === ebookingPath && request.method === "GET") {
    return sendJson(response, 200, { enabled: Boolean(ebooking), regions: ebookingRegions });
  }
  if (!ebooking) throw new ApiError(404, "本站暂未启用 SITC 登录服务。", undefined, "ebooking-unavailable");
  const { store, sessions, auth } = ebooking;
  const parts = path.slice(ebookingPath.length + 1).split("/");
  if (parts[0] === "session") {
    response.setHeader("X-SITC-Site-Version", siteVersion);
    response.setHeader("X-SITC-Assistant-Version", assistantVersion);
    return handleSignIn(request, response, parts, ebooking);
  }
  if (parts[0] !== "accounts") throw new ApiError(404, "找不到该 e-booking 接口。");
  // Each customer is signed in as one SITC account, and sees and uses only that account.
  const current = await auth.current(readCookie(request, sessionCookie));
  if (!current) throw new ApiError(401, "请先用 SITC 账户登录。", undefined, "sign-in-required");
  const owner = current.owner;
  const own = await store.own(owner);
  if (parts.length === 1) {
    if (request.method === "GET") return sendJson(response, 200, { accounts: own ? [own] : [] });
    if (request.method === "POST") throw new ApiError(403, "登录的 SITC 账户即为绑定账户，不能绑定其他账户。", undefined, "account-bound-by-sign-in");
    throw new ApiError(405, "该接口不支持此请求方式。");
  }
  const id = parts[1];
  if (!own || own.id !== String(id).toLowerCase()) throw new ApiError(404, "找不到该 e-booking 账号。", undefined, "account-not-found");
  const account = await store.get(owner, id);
  const session = () => sessions.get(account.id, { ownerId: owner, loginId: account.sitcLoginId });
  const action = parts[2];
  if (parts.length === 2) {
    if (request.method === "PATCH") {
      return sendJson(response, 200, { account: await store.update(owner, account.id, await readJson(request)) });
    }
    if (request.method === "DELETE") {
      await sessions.remove(account.id);
      await store.remove(owner, account.id);
      response.setHeader("set-cookie", cookieHeader(sessionCookie, "", 0));
      return sendJson(response, 200, { deleted: true });
    }
    throw new ApiError(405, "该接口不支持此请求方式。");
  }
  if (action === "status" && parts.length === 3 && request.method === "GET") {
    // The account browser can restore either a saved session or its own retained profile.
    const status = await assistantCall(() => session().status());
    const current = status.signedIn ? await store.markSignedIn(owner, account.id) : account;
    return sendJson(response, 200, { ...status, account: current });
  }
  if (action === "bookings" && parts.length === 3 && request.method === "POST") {
    const input = await readJson(request);
    return sendJson(response, 200, await assistantCall(() => session().bookings(input)));
  }
  if (action === "bookings" && parts.length === 4 && request.method === "GET") {
    return sendJson(response, 200, await assistantCall(() => session().bookingDetail({ id: parts[3] })));
  }
  if (action === "viewer" && parts.length <= 4) {
    const browser = session();
    const step = parts[3] || "";
    if (step === "" && request.method === "POST") {
      await readJson(request);
      const opened = await assistantCall(() => browser.viewerOpen({ loginId: account.sitcLoginId }));
      if (opened.signedIn) await store.markSignedIn(owner, account.id);
      return sendJson(response, 200, opened);
    }
    if (step === "login" && request.method === "POST") {
      const { password } = await readJson(request, 2048);
      const result = await assistantCall(() => browser.viewerLogin({ loginId: account.sitcLoginId, password }));
      if (result.signedIn) await store.markSignedIn(owner, account.id);
      return sendJson(response, 200, result);
    }
    if (step === "frame" && request.method === "GET") {
      return sendJson(response, 200, await assistantCall(() => browser.viewerFrame()));
    }
    if (step === "input" && request.method === "POST") {
      return sendJson(response, 200, await assistantCall(async () => browser.viewerInput(await readJson(request, 2048))));
    }
    throw new ApiError(404, "找不到该 e-booking 接口。");
  }
  if (action === "assistant" && parts.length === 4) {
    const browser = session();
    const region = account.region;
    // Customer material is read in the format of the account's region, so these wait until a region is chosen.
    if (!region && ["search", "tasks", "ai", "backup", "read", "import"].includes(parts[3])) {
      throw new ApiError(409, "请先在「网上订舱」的「我的 SITC 账号」里选择订舱地区，再查询航次和读取客户资料。", undefined, "region-required");
    }
    if (parts[3] === "search" && request.method === "POST") {
      // The account's region decides how customer material is read; the request cannot switch it.
      const input = await readJson(request, 64 * 1024);
      if (input.customerText !== undefined && typeof input.customerText !== "string") throw new ApiError(422, "客户资料格式有误。");
      return sendJson(response, 200, await assistantCall(() => browser.search({ ...input, region })));
    }
    if (parts[3] === "tasks" && request.method === "POST") {
      const input = await readJson(request);
      return sendJson(response, 200, await assistantCall(() => browser.materialTasks({ ...input, region })));
    }
    if (parts[3] === "ai" && request.method === "POST" && typeof browser.assistMaterial === "function") {
      const { action, id, materialId, confirmed, dateOrder, customerText } = await readJson(request, 64 * 1024);
      return sendJson(response, 200, await assistantCall(() => browser.assistMaterial({
        action, id, materialId, confirmed, dateOrder, customerText, region,
      })));
    }
    if (parts[3] === "backup" && request.method === "POST" && typeof browser.backup === "function") {
      const input = await readJson(request, 172 * 1024 * 1024);
      return sendJson(response, 200, await assistantCall(() => browser.backup({ ...input, region })));
    }
    if (["read", "import"].includes(parts[3]) && request.method === "POST") {
      // Customer material is read with the bound account's region, before any sailing search.
      const input = await readJson(request, 36 * 1024 * 1024);
      const method = parts[3] === "read" ? "readMaterials" : "importMaterials";
      return sendJson(response, 200, await assistantCall(() => browser[method]({
        id: input.id, separate: method === "readMaterials" && input.separate === true, title: input.title,
        ...(method === "importMaterials" && input.dgExcel === true ? { dgExcel: true } : {}),
        customerText: typeof input.customerText === "string" ? input.customerText : "",
        files: Array.isArray(input.files) ? input.files : [],
        region, dateOrder: ["AUTO", "DMY", "MDY"].includes(input.dateOrder) ? input.dateOrder : "AUTO",
      })));
    }
    return runAssistant(request, response, browser, parts[3]);
  }
  throw new ApiError(404, "找不到该 e-booking 接口。");
}

function sourceRevision(preview) {
  const { source: ticketSource, ...ticket } = preview.ticket;
  const { source: materialsSource, ...materials } = preview.materials;
  const serialized = JSON.stringify({ ticket, materials }, (_, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map(key => [key, value[key]]));
  });
  return createHash("sha256").update(serialized).digest("hex");
}

function describeLockedBooking({ ticket, materials = {} }) {
  const shipment = materials.shipment || {};
  return {
    bookingNo: ticket.siteBookingNo, billNo: ticket.billOfLadingNo, status: ticket.status,
    vessel: shipment.vessel || ticket.vesselName || ticket.vessel || ticket.vesselCode,
    voyage: shipment.voyage || ticket.voyage,
    etd: shipment.etd || ticket.latestEtd, eta: shipment.eta,
    pol: shipment.pol || ticket.pol, pod: shipment.pod || ticket.pod,
    por: shipment.por, del: shipment.del || ticket.del,
    containers: Array.isArray(materials.containers)
      ? materials.containers.filter(Boolean).map(({ type, quantity, cargoType }) => ({ type, quantity, cargoType })) : [],
    parties: Object.fromEntries(["shipper", "consignee", "notify"].map(role => [role, materials.parties?.[role]?.name])),
    cargo: materials.cargo?.description,
    equipment: Array.isArray(materials.equipment) ? materials.equipment.filter(Boolean).slice(0, 150)
      .map(({ number, containerNo, sealNo, seal, type }) => ({ number: number || containerNo, seal: seal || sealNo, type })) : [],
    ...reviewSummary({ ticket, materials }),
  };
}

const instructionActions = ["review-instructions", "submit-instructions", "check-instructions"];
const receiptId = value => typeof value === "string" && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
async function withReceipts(rows, service) {
  const records = await service?.receiptsFor?.(rows.map(row => row.booking.bookingNo)) || [];
  return rows.map(row => ({ ...row, receipts: records.filter(record =>
    record.bookingNo === row.booking.bookingNo && record.masterBlNo === row.booking.billNo) }));
}

async function handleWriteback(request, response, path, options) {
  const { ilogWriteback, preview, localBookings } = options;
  const localRead = Boolean(preview && localBookings?.readLockedReference);
  const sourceAvailable = Boolean(!preview && options.sitcBooking && options.sitcBooking.configured !== false);
  const voyageAvailable = Boolean((localRead && localBookings.readLockedVoyage) || (sourceAvailable &&
    typeof options.sitcBooking.searchLockedVoyage === "function" && options.sitcBooking.voyageConfigured !== false));
  const principalsAvailable = !preview && typeof ilogWriteback?.principals === "function";
  if (path === writebacksPath && request.method === "GET") {
    const records = ilogWriteback ? await ilogWriteback.list() : [];
    const lockedQueue = localRead && localBookings.lockedQueue ? await localBookings.lockedQueue() : [];
    return sendJson(response, 200, {
      ...options.scope, records, available: sourceAvailable && Boolean(ilogWriteback),
      ...(localRead ? { localRead, lockedQueue: lockedQueue.filter(row => !records.some(item =>
        item.bookingNo === row.bookingNo && item.masterBlNo === row.billNo && item.state !== "failed")) } : {}),
      voyageAvailable, principalsAvailable, preview: Boolean(preview),
      lookupAvailable: !preview && Boolean(ilogWriteback?.lookup),
      ...(options.scope && !preview && ilogWriteback?.bookingSource ? { bookingSourceAvailable: true } : {}),
      instructionsAvailable: sourceAvailable && Boolean(ilogWriteback?.instructions),
    });
  }
  const action = path.slice(writebacksPath.length + 1);
  if (!["read", "voyage", "principals", "preflight", "write", "reconcile", "lookup", "booking-source", ...instructionActions].includes(action)) {
    throw new ApiError(404, "找不到 iLog 回写操作。");
  }
  if (request.method !== "POST") throw new ApiError(405, "该接口不支持此请求方式。");
  const body = await readJson(request);
  if (action === "reconcile") {
    if (preview || !ilogWriteback) throw new ApiError(409, "部署后可查询 iLog 回执。");
    if (!receiptId(body.id)) {
      throw new ApiError(422, "请选择要核对的 iLog 回执。");
    }
    return sendJson(response, 200, await ilogWriteback.reconcile({ id: body.id, cachedOnly: body.cachedOnly === true }));
  }
  const region = body.region;
  if (region !== undefined) checkIlogRegion(region, options);
  if (action === "booking-source") {
    if (preview || !options.scope || !ilogWriteback?.bookingSource)
      throw new ApiError(409, "请在部署环境绑定 e-booking 账号后读取原单。");
    const reference = typeof body.reference === "string" ? body.reference.trim().toUpperCase() : "";
    if (!ilogRegions.includes(region) || !/^[A-Z0-9][A-Z0-9_./-]{0,63}$/.test(reference) ||
        Object.keys(body).some(key => !["region", "reference", "password"].includes(key)))
      throw new ApiError(422, "请选择已授权组织，输入完整的 iLog 业务编号或船东提单号。");
    return sendJson(response, 200, await assistantCall(() => ilogWriteback.bookingSource({
      region, reference, password: body.password, account: options.scope.ebookingAccount,
    })));
  }
  if (action === "lookup") {
    if (preview || !ilogWriteback?.lookup) throw new ApiError(409, "请在部署环境查询 iLog 原单。");
    if (!ilogRegions.includes(region)) throw new ApiError(422, "请选择 iLog 目标组织。");
    const reference = typeof body.reference === "string" ? body.reference.trim().toUpperCase() : "";
    if (!/^[A-Z0-9][A-Z0-9_./-]{0,63}$/.test(reference)) throw new ApiError(422, "请输入完整的查询编号。");
    return sendJson(response, 200, await ilogWriteback.lookup({ region, reference }));
  }
  if (action === "principals") {
    if (!principalsAvailable) throw new ApiError(503, "部署后可查询 iLog 委托人。");
    if (!ilogRegions.includes(region)) throw new ApiError(422, "请选择 iLog 目标组织。");
    const query = typeof body.query === "string" ? body.query.trim() : "";
    if (!query || query.length > 64 || /[\x00-\x1f\x7f]/.test(query)) throw new ApiError(422, "请输入有效的委托人查询词。");
    return sendJson(response, 200, await ilogWriteback.principals({ region, query }));
  }
  if (action === "voyage") {
    if (!voyageAvailable) {
      throw new ApiError(503, "SITC 授权集成尚未启用船名航次查询。", undefined, "sitc-voyage-unconfigured");
    }
    const { vesselName, voyage, leg } = body;
    const criteria = { vesselName, voyage, leg };
    const rows = localRead
      ? await assistantCall(() => localBookings.readLockedVoyage(criteria))
      : await bookingProvider(options).searchLockedVoyage(criteria, options.actor ?? await requireMember(request, options));
    return sendJson(response, 200, { bookings: await withReceipts(rows.map(row => ({
      booking: describeLockedBooking(row),
      ...(row.error ? { error: row.error } : { revision: sourceRevision(row) }),
    })), ilogWriteback) });
  }
  const allowedFields = ["bookingNo", "region", "principalName", "shippingConfirmed", "revision", "sales", "department",
    "principalId", "principalCode"];
  if (action === "read") allowedFields.push("reference");
  if (action === "write") allowedFields.push("connectionRevision");
  if (instructionActions.includes(action)) allowedFields.push("id", "approval", "confirmed");
  if (Object.keys(body).some(key => !allowedFields.includes(key))) {
    throw new ApiError(422, "请按订舱号从 SITC 读取补料。");
  }
  const byReference = action === "read" && body.reference !== undefined;
  const reference = typeof body.reference === "string" ? body.reference.trim().toUpperCase() : "";
  if (byReference && (body.bookingNo !== undefined || !/^[A-Z0-9][A-Z0-9_/-]{1,19}$/.test(reference))) {
    throw new ApiError(422, "请输入完整的 SITC 订舱号或船东提单号。");
  }
  const bookingNo = typeof body.bookingNo === "string" ? body.bookingNo.trim().toUpperCase() : "";
  if (!byReference && !/^[A-Z0-9][A-Z0-9_/-]{1,19}$/.test(bookingNo)) throw new ApiError(422, "请输入完整的 SITC 订舱号。");
  if (action !== "read" && !ilogRegions.includes(region)) throw new ApiError(422, "请选择 iLog 目标组织。");
  if (localRead && action === "read") {
    const source = await assistantCall(() => localBookings.readLockedReference({ reference: byReference ? reference : bookingNo }));
    const [row] = await withReceipts([{ booking: describeLockedBooking(source), readOnly: true }], ilogWriteback);
    return sendJson(response, 200, row);
  }
  const provider = bookingProvider(options);
  const actor = options.actor ?? await requireMember(request, options);
  if (action !== "read" && !/^[a-f0-9]{64}$/.test(body.revision ?? "")) {
    throw new ApiError(409, "请先读取并核对 SITC 补料。");
  }
  const source = byReference && typeof provider.readReference === "function"
    ? await provider.readReference({ reference }, actor)
    : await provider.readLocked({ bookingNo: byReference ? reference : bookingNo }, actor);
  const revision = sourceRevision(source);
  if (action === "read") {
    const [row] = await withReceipts([{ revision, booking: describeLockedBooking(source) }], ilogWriteback);
    return sendJson(response, 200, row);
  }
  if (revision !== body.revision) throw new ApiError(409, "SITC 补料已变化，请重新读取并核对。");
  if (!ilogWriteback) throw new ApiError(503, "服务器尚未启用 iLog 回写。");
  if (instructionActions.includes(action)) {
    if (!receiptId(body.id) || !ilogWriteback.instructions) throw new ApiError(422, "请选择已核对的回写回执。");
    if (action === "submit-instructions" && (body.confirmed !== true || body.shippingConfirmed !== true ||
        typeof body.approval !== "string" || !/^[a-f0-9]{64}$/.test(body.approval))) {
      throw new ApiError(422, "请先比较原单和补料，并确认出运和正式提交。");
    }
    return sendJson(response, 200, await ilogWriteback.instructions({ action, preview: source, revision, region,
      id: body.id, approval: body.approval, confirmed: body.confirmed, shippingConfirmed: body.shippingConfirmed }));
  }
  const principalName = typeof body.principalName === "string" ? body.principalName.trim() : "";
  if (!principalName || principalName.length > 256 || /[\x00-\x1f\x7f]/.test(principalName)) {
    throw new ApiError(422, "请输入 iLog 委托人名称。");
  }
  const assignments = {};
  if (action === "write" && body.connectionRevision !== undefined) {
    if (typeof body.connectionRevision !== "string" || !/^[1-9]\d{0,18}$/.test(body.connectionRevision)) {
      throw new ApiError(422, "请重新预检并确认 iLog 账号。");
    }
    assignments.connectionRevision = body.connectionRevision;
  }
  for (const [name, label] of [["sales", "iLog 业务员"], ["department", "iLog 部门 ID"],
    ["principalId", "委托人客户 ID"], ["principalCode", "委托人 SAP 编码"]]) {
    if (body[name] === undefined) continue;
    const value = typeof body[name] === "string" ? body[name].trim() : null;
    if (value === null || value.length > 128 || /[\x00-\x1f\x7f]/.test(value)) {
      throw new ApiError(422, `请输入有效的${label}。`, { [name]: `${label}应为不超过 128 个字符的单行文本。` });
    }
    assignments[name] = value;
  }
  if (assignments.department && (region !== "TH" || !/^[0-9a-f]{20}$/i.test(assignments.department))) {
    const message = region === "TH" ? "请输入 20 位十六进制 iLog 部门 ID。" : "只有泰国组织可填写所在部门。";
    throw new ApiError(422, message, { department: message });
  }
  if (assignments.principalId && !/^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,127}$/.test(assignments.principalId)) {
    throw new ApiError(422, "请输入有效的委托人客户 ID。", { principalName: "请重新选择 iLog 委托人。" });
  }
  if (action === "write" && body.shippingConfirmed !== true) throw new ApiError(422, "请确认本票会出运。");
  return sendJson(response, 200, await ilogWriteback[action]({
    region, preview: source, principalName, shippingConfirmed: body.shippingConfirmed === true, ...assignments,
  }));
}

async function handleSitcLookup(request, response, url, options, live) {
  if (request.method !== "GET") throw new ApiError(405, "该接口只支持查询。");
  const allowedOrigin = options.preview ? previewOrigin(request) : options.publicOrigin;
  checkOrigin(request, allowedOrigin);
  if (!live.allow(request, response, url.pathname.endsWith("/ports") ? "query" : "heavy")) return;
  try {
    const result = url.pathname === "/api/sitc/ports"
      ? await searchSitcPorts(url.searchParams.get("q"), { requestProvider: options.requestProvider })
      : await options.siteSchedules.lookup(
        Object.fromEntries(["origin", "destination", "startDate", "mode"].map(key => [key, url.searchParams.get(key)])));
    return sendJson(response, 200, result);
  } catch (error) {
    if ([400, 429, 502, 504].includes(error.status)) {
      const code = error.code === "verification-required" ? error.code : undefined;
      return sendJson(response, error.status, { message: error.message, code });
    }
    throw error;
  }
}

export function createIlogServer({ rootDir = projectRoot, requestProvider = fetch, ...settings }) {
  const options = { ...settings, requestProvider, ilogSessions: createIlogSessions(settings.store?.loginVault),
    siteSchedules: createSitcScheduleService({ requestProvider }) };
  async function publicRpc(name, args) {
    const result = await requestProvider(options.supabaseUrl + "/rest/v1/rpc/" + name, {
      method: "POST", headers: { apikey: options.supabasePublishableKey, "content-type": "application/json" },
      body: JSON.stringify(args), redirect: "error", signal: AbortSignal.timeout(10000)
    });
    if (!result.ok) throw new Error("Public price lookup failed");
    return result.json();
  }
  const live = createLiveApi({
    rootDir, requestProvider, readJson, sendJson, siteSchedules: options.siteSchedules, trustedProxies: settings.trustedProxies, ...settings.live,
    preview: Boolean(settings.preview),
    publishedAgreement: code => publicRpc("lookup_agreement", { p_code: code }),
    publishedDataset: () => publicRpc("get_public_dataset", {})
  });
  if (!options.preview && options.store?.forAccount) {
    options.ebookingStore = createEbookingStore(options.store.query);
  }
  // An upload over a slow connection has 5 minutes. readJson ends other requests after 15 seconds.
  const server = createServer({ headersTimeout: 15_000, requestTimeout: 300_000 }, async (request, response) => {
    response.setHeader("x-content-type-options", "nosniff");
    response.setHeader("referrer-policy", "strict-origin-when-cross-origin");
    try {
      if (!request.url?.startsWith("/") || request.url.startsWith("//")) throw new ApiError(400, "请求地址无效。");
      if (options.preview) previewOrigin(request);
      const url = new URL(request.url, "http://local.server");
      const path = url.pathname;
      const pageRequest = request.method === "GET" || request.method === "HEAD";
      // Keep the site's existing HttpOnly cookie confined to /api/ebooking, including existing sessions.
      if (options.preview && path.startsWith(ebookingPath + "/ilog/")) {
        await handleApi(request, response, "/api" + path.slice(ebookingPath.length), options);
      } else if (path === ebookingPath || path.startsWith(ebookingPath + "/")) {
        await handleEbooking(request, response, path, options);
      } else if (path === assistantPath || path.startsWith(assistantPath + "/")) {
        await handleLocalAssistant(request, response, path, options);
      } else if (path === "/api/sitc/booking-options") {
        await handleBookingOptions(request, response, url, options);
      } else if (path === "/api/sitc/ports" || path === "/api/sitc/schedules") {
        await handleSitcLookup(request, response, url, options, live);
      } else if (live.handles(path)) {
        const adminRate = path.startsWith("/api/rates/") ||
          (path.startsWith("/api/agreements") && path !== "/api/agreements/lookup");
        // Pages on static hosting may read schedules, vessels and tracking here. They get nothing that needs a sign-in.
        if (!adminRate && options.pageOrigins?.has(request.headers.origin)) {
          response.setHeader("access-control-allow-origin", request.headers.origin);
          response.setHeader("vary", "origin");
          if (request.method === "OPTIONS") {
            return void response.writeHead(204, { "access-control-allow-methods": "GET, POST",
              "access-control-allow-headers": "content-type", "access-control-max-age": 86400 }).end();
          }
        } else checkOrigin(request, options.preview ? previewOrigin(request) : options.publicOrigin);
        if (!options.preview && adminRate) await requireAdmin(request, options);
        await live.handle(request, response, url);
      } else if (path.startsWith("/api/")) {
        await handleApi(request, response, path, options);
      } else if (pageRequest && ["/admin-ilog.html", "/admin-writebacks.html/admin.html"].includes(path)) {
        const relativeDirectory = path === "/admin-ilog.html" ? "./" : "../";
        const mode = options.preview ? "" : "?mode=cloud";
        const location = relativeDirectory + "admin.html" + mode + "#settings";
        response.writeHead(302, { location, "cache-control": "no-store" }).end();
      } else if (pageRequest && (path === "/admin-writebacks.html/" ||
          (["/admin.html", "/admin-writebacks.html"].includes(path) && !options.preview && url.searchParams.get("mode") !== "cloud"))) {
        if (!options.preview) url.searchParams.set("mode", "cloud");
        const relativeDirectory = path.endsWith("/") ? "../" : "./";
        response.writeHead(302, { location: relativeDirectory + basename(path) + url.search, "cache-control": "no-store" }).end();
      } else {
        await serveStatic(request, response, path, rootDir);
      }
    } catch (error) {
      if (response.headersSent || response.destroyed) return;
      if (error instanceof ApiError || error instanceof SitcBookingError || error instanceof IlogWritebackError || error instanceof IlogConnectionError ||
          error instanceof EbookingStoreError || error instanceof EbookingAuthError) {
        if (error.retryAfterMs > 0) response.setHeader("Retry-After", Math.ceil(error.retryAfterMs / 1000));
        sendJson(response, error.status, { message: error.message, errors: error.errors, code: error.code,
          retryAfterMs: error.retryAfterMs, loginQuota: error.loginQuota });
      } else {
        // Only the local preview prints where it failed: the error type and code locations, never the message,
        // which can repeat values typed into SITC.
        console.error("服务无法完成请求。", options.preview ? [error?.name, ...String(error?.stack || "").split("\n").slice(1, 4).map(line => line.trim())].join(" | ") : "");
        sendJson(response, 500, { message: "服务器处理失败，请稍后重试。" });
      }
    }
  });
  if (settings.syncLive) server.once("listening", () => live.startSync(server));
  return server;
}

function requiredEnv(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`请设置 ${name}。`);
  return value;
}

function secureOrigin(name, raw = requiredEnv(name)) {
  const url = URL.parse(raw);
  if (url?.protocol !== "https:" || ![url.origin, url.origin + "/"].includes(raw)) {
    throw new Error(`${name} 必须为 HTTPS 网站来源，且不含路径。`);
  }
  return url.origin;
}

const listEnv = name => (process.env[name] ?? "").split(",").map(item => item.trim()).filter(Boolean);

function trustedProxies() {
  const addresses = listEnv("TRUSTED_PROXIES");
  if (!addresses.every(isIP)) throw new Error("TRUSTED_PROXIES 只能填代理服务器的 IP 地址，多个用英文逗号隔开。");
  return new Set(addresses);
}

async function loadPreviewKey(dir) {
  await mkdir(dir, { recursive: true });
  const file = join(dir, "storage.key");
  try {
    await writeFile(file, randomBytes(32), { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
  }
  const key = await readFile(file);
  if (key.length !== 32) throw new Error("本地数据库加密密钥无效。");
  return key;
}

function productionKey() {
  const value = requiredEnv("ILOG_ENCRYPTION_KEY");
  if (!/^[A-Za-z0-9+/]{43}=$/.test(value)) throw new Error("ILOG_ENCRYPTION_KEY 必须是 Base64 编码的 32 字节密钥。");
  return Buffer.from(value, "base64");
}

// A startup failure whose message is safe to print: it names the cause, never a key or connection string.
class StartupError extends Error {}

async function claimPreviewDir(dir, address) {
  try {
    return await lockPreviewDir(dir, { address });
  } catch (error) {
    if (error instanceof PreviewDirLockedError) throw new StartupError(error.message, { cause: error });
    throw new StartupError(`无法使用数据目录：${dir}（${error.code || error.name}）`, { cause: error });
  }
}

function listenFailure(error, port) {
  if (error.code === "EADDRINUSE") return `端口 ${port} 已被占用。请关闭占用它的程序，或设置其他 PORT。`;
  if (error.code === "EACCES") return `没有权限使用端口 ${port}，请设置其他 PORT。`;
  return `无法启动 HTTP 服务（${error.code || error.name}）。`;
}

// Binds the port once and lets it go, so a busy port stops startup before the database is opened.
async function checkPort(port, host) {
  const probe = createServer();
  try {
    await new Promise((resolve, reject) => probe.once("error", reject).listen(port, host, resolve));
  } catch (error) {
    throw new StartupError(listenFailure(error, port), { cause: error });
  }
  await new Promise(resolve => probe.close(resolve));
}

async function openStore({ connectionString, dataDir }, encryptionKey) {
  const { openIlogStore } = await import("./ilog-store.mjs");
  try {
    return await openIlogStore({ connectionString, dataDir, encryptionKey });
  } catch (error) {
    if (dataDir) {
      // PGlite reports problems with the local files and never sees the key.
      const cause = error?.message || error?.code || error?.name || "未知错误";
      throw new StartupError(`无法打开本地数据库：${dataDir}（${cause}）\n` +
        "数据库文件可能已损坏或无法读写。处理前请先备份整个数据目录。", { cause: error });
    }
    // Database driver messages can repeat the host and user from DATABASE_URL, so only the code is shown.
    throw new StartupError(`无法连接数据库${error?.code ? `（${error.code}）` : ""}，请检查 DATABASE_URL 和数据库服务。`,
      { cause: error });
  }
}

export async function start() {
  const preview = process.argv.slice(2).includes("--preview");
  const host = process.env.HOST || "127.0.0.1";
  const port = Number(process.env.PORT || 4173);
  if (preview && !loopbackHosts.has(host)) throw new Error("本地预览只能绑定到回环地址。");
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT 必须是有效端口。");
  const options = preview ? { preview } : {
    preview,
    publicOrigin: secureOrigin("ILOG_PUBLIC_ORIGIN"),
    pageOrigins: new Set(listEnv("CORS_ALLOWED_ORIGINS").map(origin => secureOrigin("CORS_ALLOWED_ORIGINS", origin))),
    trustedProxies: trustedProxies(),
    ilogClients: companyClients(process.env),
    supabaseUrl: secureOrigin("SUPABASE_URL"),
    supabasePublishableKey: requiredEnv("SUPABASE_PUBLISHABLE_KEY")
  };
  const previewDir = resolve(projectRoot, process.env.ILOG_PREVIEW_DIR || ".local-data");
  const displayHost = host.includes(":") ? `[${host}]` : host;
  // Claim the data directory before anything in it is read or written: PGlite cannot keep a second
  // process out of its database, and two processes writing to it corrupt it.
  const lock = preview ? await claimPreviewDir(previewDir, `http://${displayHost}:${port}/`) : undefined;
  let store, server, assistantBrowser, ebookingSessions, ebookingAuth;
  try {
    await checkPort(port, host);
    const sitcBooking = createSitcBookingProvider(preview ? {} : {
      baseUrl: process.env.SITC_BOOKING_API_URL?.trim(), apiKey: process.env.SITC_BOOKING_API_KEY?.trim(),
      voyageSearch: process.env.SITC_BOOKING_VOYAGE_SEARCH === "1",
    });
    if (preview && process.env.SITC_LOCAL_ASSISTANT !== "0") {
      const { createAssistantBrowser } = await import("./assistant-browser.mjs");
      assistantBrowser = createAssistantBrowser({ dataDir: join(previewDir, "sitc-browser") });
    }
    const key = preview ? await loadPreviewKey(previewDir) : productionKey();
    store = await openStore(preview ? { dataDir: join(previewDir, "ilog-db") } :
      { connectionString: requiredEnv("DATABASE_URL") }, key);
    let ebooking;
    if (assistantBrowser) {
      const { createAssistantBrowser } = await import("./assistant-browser.mjs");
      const { createEbookingSessions } = await import("./ebooking-sessions.mjs");
      const { createSitcApiSession } = await import("./sitc-api-session.mjs");
      const ebookingStore = createEbookingStore(store.query, { encryptionKey: key });
      // Each account works over SITC's own endpoints. A browser without a window opens for signing in only, shown inside
      // SITC-JIAXIANG. With SITC_EBOOKING_API=0 the account's browser stays open instead and does the work on SITC's page.
      const createSession = process.env.SITC_EBOOKING_API === "0" ? createAssistantBrowser : createSitcApiSession;
      ebookingSessions = createEbookingSessions({
        dataDir: join(previewDir, "ebooking"),
        createBrowser: ({ dataDir, accountId, ownerId, loginId }) => createSession({
          dataDir, headless: process.env.SITC_EBOOKING_HEADLESS !== "0", expectedLoginId: loginId, taskKey: key, resumeProfile: true,
          aiConfig: { endpoint: process.env.SITC_ASSISTANT_AI_ENDPOINT, model: process.env.SITC_ASSISTANT_AI_MODEL,
            apiKey: process.env.SITC_ASSISTANT_AI_API_KEY },
          loadSession: () => ebookingStore.loadSession(ownerId, accountId),
          saveSession: session => ebookingStore.saveSession(ownerId, accountId, session),
          clearSession: () => ebookingStore.clearSession(ownerId, accountId),
        }),
      });
      const { createEbookingAuth } = await import("./ebooking-auth.mjs");
      // Sign-in attempts use their own empty profiles, apart from every bound account's saved sign-in.
      ebookingAuth = createEbookingAuth({
        dataDir: join(previewDir, "ebooking"),
        sessionStore: ebookingStore,
        createBrowser: ({ dataDir, expectedLoginId, saveSession }) => createAssistantBrowser({
          dataDir, headless: process.env.SITC_EBOOKING_HEADLESS !== "0", expectedLoginId, saveSession,
        }),
      });
      ebooking = { store: ebookingStore, sessions: ebookingSessions, auth: ebookingAuth };
    }
    const shanghaiAccounts = new Set((process.env.ILOG_SH_EBOOKING_ACCOUNT_IDS || "").toLowerCase()
      .split(",").map(id => id.trim()).filter(Boolean));
    server = createIlogServer({ ...options, store, sitcBooking, assistantBrowser, ebooking, shanghaiAccounts, syncLive: true });
  } catch (error) {
    await store?.close().catch(() => {});
    lock?.release();
    throw error;
  }
  // Another program can still take the port between the check and here.
  server.once("error", async error => {
    await store.close().catch(() => {});
    lock?.release();
    console.error(listenFailure(error, port));
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const address = preview
      ? `http://${displayHost}:${port}/admin.html#settings`
      : `${options.publicOrigin}/admin.html?mode=cloud#settings`;
    console.log(`SITC 系统设置 ${address}`);
  });
  for (const signal of ["SIGINT", "SIGTERM"]) {
    process.once(signal, () => server.close(async () => {
      try {
        await assistantBrowser?.close?.();
        await ebookingSessions?.closeAll();
        await ebookingAuth?.closeAll();
        await store.close();
        // The database is closed, so another server may open it now. If closing failed, the lock
        // stays until this process exits.
        lock?.release();
      } catch {
        console.error("关闭数据库时发生错误。");
        process.exitCode = 1;
      }
    }));
  }
  return server;
}

const configErrorPrefixes = ["请设置 ", "PORT ", "ILOG_", "SITC_BOOKING_API_", "SUPABASE_URL ", "CORS_ALLOWED_ORIGINS ", "TRUSTED_PROXIES ", "本地"];

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  start().catch(error => {
    const message = String(error?.message ?? "");
    if (error instanceof StartupError || configErrorPrefixes.some(prefix => message.startsWith(prefix))) {
      console.error(message);
    } else {
      console.error(`无法启动服务（${error?.code || error?.name || "未知错误"}），请检查配置后重试。`);
    }
    process.exitCode = 1;
  });
}
