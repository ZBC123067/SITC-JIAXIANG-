// Answers the browser calls of the booking assistant without a browser. A page here is an address and the assistant's own
// scripts. Whatever they did on SITC's page goes to the endpoints behind that page, for the account that signed in there.
import vm from 'node:vm';
import { createSitcClient, sitcOrigin } from './sitc-api-client.mjs';
import { createSitcAccount, createSitcBooking, lookupBooking } from './sitc-api-booking.mjs';

const siteHost = new URL(sitcOrigin).hostname;
const formHash = '#/bookingSpace/bookingSpaceDetail';
const pageKinds = { '#/bookingSpace/bookingSpaceList': 'SCHEDULE_SEARCH', '#/bookingSpace/bookingSpaceMy': 'BOOKING_LIST' };
const tokenCookie = 'Booking-Token';
const openPages = 6;
const signInAgain = 'SITC 登录已失效，请重新登录后再试。';
const notListed = '我的订舱未返回可核实的相同记录，请核对编号。';

const hashOf = address => URL.parse(address)?.hash.split('?')[0] || '';
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

// The cookies and stored items of one sign-in, in the form Playwright saves and restores them.
function createSignIn() {
  const cookies = new Map();
  let items = [], refused;
  const key = ({ name, domain, path }) => [name, domain, path].join('\n');
  const live = ({ expires }) => !(expires > 0 && expires * 1000 <= Date.now());
  // The cookies a browser would send with a request to SITC's endpoints.
  const sent = () => [...cookies.values()].filter(cookie => {
    const host = cookie.domain.replace(/^\./, '');
    return (siteHost === host || cookie.domain.startsWith('.') && siteHost.endsWith(`.${host}`)) &&
      '/api/'.startsWith(cookie.path.replace(/\/*$/, '/')) && live(cookie);
  });
  const rawToken = () => sent().find(cookie => cookie.name === tokenCookie)?.value || '';

  function add(list) {
    for (const { name, value, domain = siteHost, path = '/', expires = -1, httpOnly = false, secure = true, sameSite = 'Lax' } of list) {
      const cookie = { name: String(name), value: String(value ?? ''), domain, path, expires, httpOnly, secure, sameSite };
      if (live(cookie)) cookies.set(key(cookie), cookie);
      else cookies.delete(key(cookie));
    }
  }

  function store(headers) {
    for (const header of headers) {
      const [[name, value], ...rest] = header.split(';').map(part => {
        const at = part.indexOf('=');
        return at < 0 ? [part.trim(), ''] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
      });
      const settings = Object.fromEntries(rest.map(([label, setting]) => [label.toLowerCase(), setting]));
      const parent = (settings.domain || '').replace(/^\./, '').toLowerCase();
      if (!name || parent && siteHost !== parent && !siteHost.endsWith(`.${parent}`)) continue;
      const expires = /^-?\d+$/.test(settings['max-age'] ?? '') ? Math.max(1, Date.now() / 1000 + Number(settings['max-age']))
        : Date.parse(settings.expires) / 1000 || -1;
      add([{ name, value, domain: parent ? `.${parent}` : siteHost, path: settings.path || '/', expires, httpOnly: 'httponly' in settings,
        secure: 'secure' in settings }]);
    }
  }

  return {
    add, store,
    list: sent,
    cookies: () => sent().map(({ name, value }) => `${name}=${value}`).join('; '),
    rawToken,
    token() {
      try { return decodeURIComponent(rawToken()); }
      catch { return rawToken(); }
    },
    // SITC no longer accepts this token. A newer sign-in that arrived in the meantime stays.
    refuse(token) { refused = token; },
    dropRefused() {
      if (refused && refused === this.token()) this.clear(tokenCookie);
      refused = undefined;
    },
    clear(name) {
      for (const [id, cookie] of cookies) if (name === undefined || cookie.name === name) cookies.delete(id);
      if (name === undefined) items = [];
    },
    keepItems(list) { items = list; },
    state: () => ({ cookies: [...cookies.values()].filter(live).map(cookie => ({ ...cookie })),
      origins: items.length ? [{ origin: sitcOrigin, localStorage: items.map(item => ({ ...item })) }] : [] }),
  };
}

// The scripts are the same for every page and account, so they are compiled once.
let compiled;
function runScripts(source, world) {
  if (compiled?.source !== source) compiled = { source, script: new vm.Script(source, { filename: 'sitc-assistant.js' }) };
  compiled.script.runInContext(world);
}

function createPage({ client, signIn, account, onClose }) {
  let address = 'about:blank', closed = false, world, booking, failure;

  // Only what the assistant's scripts need to run. There is no document: a script that turns to the page finds nothing.
  function createWorld() {
    const box = { URL, URLSearchParams, AbortSignal, TextEncoder, TextDecoder, setTimeout, clearTimeout, console, crypto: globalThis.crypto,
      document: {
        get cookie() { return `${tokenCookie}=${signIn.rawToken()}`; },
        querySelector: () => null,
        querySelectorAll(selector) {
          // The endpoint has answered already. Waiting for the page of 我的订舱 to say more would only time out.
          if (selector.includes('listQuery-container')) throw new Error(notListed);
          return [];
        },
      },
      async fetch(url, options) {
        const { ok, status, reply, error } = await client.exchange(url, options);
        failure ||= error;
        if (!status) throw error;
        return { ok, status, async json() {
          if (!reply) throw error;
          return reply;
        } };
      } };
    Object.defineProperty(box, 'location', { get: () => new URL(address), enumerable: true });
    box.window = box.self = box;
    return vm.createContext(box);
  }

  function connect(box) {
    const { ShipmentCore: core, SitcBookingOptions: options, SitcPorts: ports, SitcMyBooking: tracking, SitcPortal: portal } = box;
    const kit = { core, options, ports, tracking, portal, rules: portal.bookingRules };
    const form = () => booking ||= createSitcBooking({ client, kit, account, navigate: url => { address = url; } });
    const inspectPage = () => {
      const nothing = { newBooking: false, identifiers: {}, requiredFields: [], defaults: {}, url: address };
      if (!signIn.token()) return { kind: 'LOGIN_REQUIRED', ...nothing };
      return booking?.context() || { kind: pageKinds[hashOf(address)] || 'UNSUPPORTED', ...nothing };
    };
    // The scripts only notice that an endpoint gave them nothing. The reason is the one SITC gave.
    const explained = read => async (...input) => {
      const result = await read(...input);
      if (result.ok !== false || !failure) return result;
      return { ...result, error: failure.message, code: failure.kind === 'login' ? 'SITC_READ_FAILED' : undefined };
    };

    async function search(...input) {
      if (!signIn.token()) return { ok: false, error: signInAgain, candidates: [], context: inspectPage() };
      const result = await portal.search(...input);
      if (result.ok !== false) return { ...result, context: inspectPage() };
      return { ...result, dictionaryFailure: false, error: failure?.message || result.apiFailure || result.error,
        context: { ...inspectPage(), ...(failure?.kind === 'login' ? { kind: 'LOGIN_REQUIRED' } : {}) } };
    }

    const onForm = Object.fromEntries(['selectSchedule', 'prepareFirstLegTransfer', 'fill', 'reviewPrepared', 'uploadPrepared',
      'submitPrepared', 'capture'].map(name => [name, (...input) => form()[name](...input)]));
    box.SitcPortal = { ...portal, ...onForm, inspectPage, search };
    box.SitcMyBooking = { ...tracking,
      lookup: expected => lookupBooking({ client, kit }, expected).catch(error => ({ ok: false, error: error.message })),
      ...Object.fromEntries(['listBookings', 'readBookingDetail', 'findSameCargo', 'verifyLockedForIlog', 'searchSailingForIlog']
        .map(name => [name, explained(tracking[name])])) };
  }

  async function call(source, input) {
    failure = undefined;
    const operation = vm.runInContext(`(${source})`, world);
    const value = await operation(...vm.runInContext('text => JSON.parse(text)', world)(JSON.stringify(input)));
    // The identity check reports an ended sign-in itself. Anywhere else the assistant learns of it from the missing token.
    if (input[0] !== 'identity') signIn.dropRefused();
    return plain(value);
  }

  const answered = async action => {
    try {
      return { result: { value: await action() } };
    } catch (error) {
      return { exceptionDetails: { exception: { description: `Error: ${error?.message || error}` } } };
    }
  };

  // The few DevTools commands behind the assistant's isolated script world.
  async function send(method, { expression, functionDeclaration, arguments: input = [] } = {}) {
    if (closed) throw new Error('This page has been closed.');
    switch (method) {
      case 'Page.getFrameTree': return { frameTree: { frame: { id: 'main', loaderId: 'sitc-api', url: address } } };
      case 'Page.createIsolatedWorld':
        world = createWorld();
        return { executionContextId: 1 };
      case 'Runtime.evaluate': return answered(() => {
        runScripts(expression, world);
        connect(world);
      });
      case 'Runtime.callFunctionOn': return answered(() => call(functionDeclaration, input.map(item => item.value)));
      default: throw new Error(`The API connection has no browser command ${method}.`);
    }
  }

  const page = {
    url: () => address,
    isClosed: () => closed,
    async goto(url) {
      const next = new URL(url).href;
      // SITC's site keeps its scripts on an address change. Only the open booking form is left behind.
      if (next !== address && hashOf(next) !== formHash) booking = undefined;
      address = next;
    },
    bringToFront: async () => {},
    waitForLoadState: async () => {},
    waitForTimeout: delay => new Promise(resolve => setTimeout(resolve, delay)),
    // The assistant only looks for a slider or stored items here, and this page has neither.
    evaluate: async () => false,
    async close() {
      closed = true;
      world = booking = undefined;
      onClose(page);
    },
  };
  return { page, send };
}

function createContext({ requestProvider }) {
  const signIn = createSignIn(), sessions = new Map(), closing = new Set();
  const client = createSitcClient({ requestProvider, session: signIn });
  let account = createSitcAccount(client);
  const current = { lists: () => account.lists(), accountNo: () => account.accountNo() };

  return {
    pages: () => [...sessions.keys()],
    async newPage() {
      const { page, send } = createPage({ client, signIn, account: current, onClose: closed => sessions.delete(closed) });
      sessions.set(page, { send });
      // The assistant leaves its earlier pages behind, and each one holds a copy of the scripts.
      for (const old of [...sessions.keys()].slice(0, -openPages)) await old.close();
      return page;
    },
    newCDPSession: async page => sessions.get(page),
    cookies: async () => signIn.list().map(cookie => ({ ...cookie })),
    async addCookies(list) {
      signIn.add(list);
      account = createSitcAccount(client);
    },
    clearCookies: async ({ name } = {}) => signIn.clear(name),
    addInitScript: async (script, { items }) => signIn.keepItems(items),
    storageState: async () => signIn.state(),
    on(event, listener) { if (event === 'close') closing.add(listener); },
    async close() {
      for (const page of [...sessions.keys()]) await page.close();
      for (const listener of closing) listener();
      closing.clear();
    },
  };
}

// Takes the place of Playwright's browser type for one account. Signing in needs SITC's own page and is not offered here.
export function createSitcApiBrowser({ requestProvider } = {}) {
  let opened;
  return {
    async launchPersistentContext() {
      const context = createContext({ requestProvider });
      context.on('close', () => { if (opened === context) opened = undefined; });
      return opened = context;
    },
    // A sign-in that was just renewed. The pages stay open, so a booking in progress goes on with it.
    async renew({ cookies, origins }) {
      if (!opened) return;
      await opened.clearCookies();
      await opened.addCookies(cookies);
      await opened.addInitScript(undefined, { items: origins[0]?.localStorage || [] });
    },
  };
}
