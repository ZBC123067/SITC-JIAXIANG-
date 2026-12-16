import fs from "node:fs/promises";
import path from "node:path";

const DEFAULT_BASE_URL = "https://logistics.sitc.com/mcpapi";
const TOKEN_REFRESH_MARGIN_MS = 30 * 60 * 1000; // Refresh 30 min before 24h expiry
const REQUEST_TIMEOUT_MS = 30_000;
const MIN_REQUEST_INTERVAL_MS = 650;
const RATE_LIMIT_BACKOFF_MS = [2500, 6000, 12000];

export class SitcApiError extends Error {
  constructor(message, { code = "API_ERROR", status = 500, retryable = false } = {}) {
    super(message);
    this.name = "SitcApiError";
    this.code = code;
    this.status = status;
    this.retryable = retryable;
  }
}

export class SitcConfigError extends SitcApiError {
  constructor(message) {
    super(message, { code: "NOT_CONFIGURED", status: 503, retryable: false });
    this.name = "SitcConfigError";
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function assert90DayWindow(etdFrom, etdTo) {
  const fromMs = Date.parse(`${etdFrom}T00:00:00Z`);
  const toMs = Date.parse(`${etdTo}T00:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) {
    throw new SitcApiError("Invalid etdFrom/etdTo date format (expected yyyy-MM-dd)", {
      code: "INVALID_DATE_RANGE",
      status: 400
    });
  }
  const diffDays = (toMs - fromMs) / 86_400_000;
  if (diffDays < 0 || diffDays > 90) {
    throw new SitcApiError("V21 voyages query requires etdFrom <= etdTo within a 90-day window", {
      code: "WINDOW_EXCEEDS_90_DAYS",
      status: 400
    });
  }
}

export function createSitcClient({
  fetchImpl = fetch,
  baseUrl = process.env.SITC_API_BASE_URL || DEFAULT_BASE_URL,
  clientId = process.env.SITC_CLIENT_ID || "",
  clientSecret = process.env.SITC_CLIENT_SECRET || "",
  cacheDir = path.resolve(process.cwd(), "server/.cache")
} = {}) {
  const cleanBase = String(baseUrl || DEFAULT_BASE_URL).replace(/\/+$/, "");
  const tokenCachePath = path.join(cacheDir, "token-cache.json");

  let memoryToken = null;
  let loginPromise = null;
  let loginCooldownUntil = 0;
  let lastRequestAt = 0;
  let requestChain = Promise.resolve();

  function isConfigured() {
    return Boolean(
      clientId &&
      clientSecret &&
      !clientId.includes("your_client_id") &&
      !clientSecret.includes("your_client_secret")
    );
  }

  async function readDiskToken() {
    try {
      const raw = await fs.readFile(tokenCachePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && parsed.token && parsed.baseUrl === cleanBase && parsed.clientId === clientId) {
        return parsed;
      }
    } catch {
      // Cache miss is expected on first run
    }
    return null;
  }

  async function writeDiskToken(entry) {
    try {
      await fs.mkdir(cacheDir, { recursive: true });
      await fs.writeFile(tokenCachePath, JSON.stringify(entry, null, 2), { mode: 0o600 });
    } catch (err) {
      console.warn("[sitc-client] Unable to persist token cache:", err.message);
    }
  }

  function isTokenUsable(entry) {
    return Boolean(entry && entry.token && Number(entry.expiresAt) - Date.now() > TOKEN_REFRESH_MARGIN_MS);
  }

  async function paceRequest() {
    const wait = Math.max(0, lastRequestAt + MIN_REQUEST_INTERVAL_MS - Date.now());
    if (wait > 0) await sleep(wait);
    lastRequestAt = Date.now();
  }

  function enqueue(fn) {
    const run = requestChain.then(fn, fn);
    requestChain = run.catch(() => {});
    return run;
  }

  async function fetchJson(url, options) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const res = await fetchImpl(url, {
        ...options,
        redirect: "error",
        signal: controller.signal,
        headers: {
          Accept: "application/json",
          "User-Agent": "SITC-JIAXIANG-Platform/2.1",
          ...(options.headers || {})
        }
      });
      const text = await res.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {
        json = null;
      }
      return { status: res.status, json, text };
    } catch (err) {
      if (err.name === "AbortError") {
        throw new SitcApiError("SITC iLog API request timed out", { code: "TIMEOUT", status: 504, retryable: true });
      }
      throw new SitcApiError(`SITC iLog API network error: ${err.message}`, { code: "NETWORK_ERROR", status: 502, retryable: true });
    } finally {
      clearTimeout(timer);
    }
  }

  async function authenticate(forceRefresh = false) {
    if (!isConfigured()) {
      throw new SitcConfigError("Server SITC_CLIENT_ID / SITC_CLIENT_SECRET are not configured.");
    }

    if (!forceRefresh) {
      if (isTokenUsable(memoryToken)) return memoryToken.token;
      const disk = await readDiskToken();
      if (isTokenUsable(disk)) {
        memoryToken = disk;
        return disk.token;
      }
    }

    if (Date.now() < loginCooldownUntil) {
      throw new SitcApiError("SITC auth login is in rate-limit cooldown", {
        code: "AUTH_COOLDOWN",
        status: 429,
        retryable: false
      });
    }

    if (loginPromise) return loginPromise;

    loginPromise = enqueue(async () => {
      await paceRequest();
      const url = `${cleanBase}/api/v1/auth/login`;
      const { status, json } = await fetchJson(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ clientId, clientSecret })
      });

      if (status === 429 || json?.code === "ILG_429" || json?.code === "429") {
        loginCooldownUntil = Date.now() + 15 * 60 * 1000;
        throw new SitcApiError(json?.message || "SITC auth token daily limit reached (429)", {
          code: json?.code || "ILG_429",
          status: 429,
          retryable: false
        });
      }

      if (status === 401 || status === 403 || !json || json.code !== "0" || !json.data?.token) {
        throw new SitcApiError(json?.message || `SITC auth failed (HTTP ${status})`, {
          code: json?.code || "AUTH_FAILED",
          status: status >= 400 ? status : 401,
          retryable: false
        });
      }

      const expiresInSec = Number(json.data.expiresIn) || 86400;
      const entry = {
        baseUrl: cleanBase,
        clientId,
        token: json.data.token,
        obtainedAt: Date.now(),
        expiresAt: Date.now() + expiresInSec * 1000,
        clientName: json.data.clientName || null,
        officeIds: Array.isArray(json.data.officeIds) ? json.data.officeIds : [],
        permissions: Array.isArray(json.data.permissions) ? json.data.permissions : []
      };
      memoryToken = entry;
      await writeDiskToken(entry);
      return entry.token;
    }).finally(() => {
      loginPromise = null;
    });

    return loginPromise;
  }

  async function requestGet(apiPath, params = {}) {
    const qs = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== null && v !== "") qs.set(k, String(v));
    }
    const query = qs.toString();
    const url = `${cleanBase}${apiPath}${query ? `?${query}` : ""}`;

    let refreshedOn401 = false;
    for (let attempt = 0; attempt <= RATE_LIMIT_BACKOFF_MS.length; attempt++) {
      const token = await authenticate(refreshedOn401);
      const result = await enqueue(async () => {
        await paceRequest();
        return fetchJson(url, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` }
        });
      });

      if (result.status === 401 && !refreshedOn401) {
        refreshedOn401 = true;
        memoryToken = null;
        continue;
      }

      const isRateLimited =
        result.status === 429 ||
        result.json?.code === "429" ||
        result.json?.code === "ILG_429";

      if (isRateLimited) {
        if (attempt < RATE_LIMIT_BACKOFF_MS.length) {
          await sleep(RATE_LIMIT_BACKOFF_MS[attempt]);
          continue;
        }
        throw new SitcApiError(result.json?.message || "SITC API rate limit exceeded (429)", {
          code: "RATE_LIMIT",
          status: 429,
          retryable: true
        });
      }

      if (result.status !== 200 || !result.json || result.json.code !== "0") {
        throw new SitcApiError(
          result.json?.message || `SITC API request failed (HTTP ${result.status})`,
          {
            code: result.json?.code || `HTTP_${result.status}`,
            status: result.status >= 400 ? result.status : 502,
            retryable: result.status >= 500
          }
        );
      }

      return result.json.data;
    }

    throw new SitcApiError("SITC API retries exhausted", { code: "RATE_LIMIT", status: 429, retryable: true });
  }

  return {
    isConfigured,
    async getAuthMeta() {
      const current = memoryToken || (await readDiskToken());
      return {
        configured: isConfigured(),
        baseUrl: cleanBase,
        hasCachedToken: Boolean(current?.token),
        tokenValid: isTokenUsable(current),
        expiresAt: current?.expiresAt ? new Date(current.expiresAt).toISOString() : null,
        clientName: current?.clientName || null,
        permissions: current?.permissions || []
      };
    },
    async getCities({ keyword, countryCode, page = 1, pageSize = 100 } = {}) {
      return requestGet("/api/v1/base-data/cities", { keyword, countryCode, page, pageSize });
    },
    async getShips({ keyword, page = 1, pageSize = 100 } = {}) {
      return requestGet("/api/v1/base-data/ships", { keyword, page, pageSize });
    },
    async getVoyages({ etdFrom, etdTo, shipName, voyNo, portId, page = 1, pageSize = 100 } = {}) {
      assert90DayWindow(etdFrom, etdTo);
      return requestGet("/api/v1/base-data/voyages", {
        etdFrom,
        etdTo,
        shipName,
        voyNo,
        portId,
        page,
        pageSize
      });
    }
  };
}
