// One e-booking account worked over SITC's own endpoints. A browser opens for signing in only: SITC wants a person to drag
// its slider there, so the account holder does that on SITC's page, and the browser closes once SITC confirms the sign-in.
import { rm } from 'node:fs/promises';
import { join } from 'node:path';
import { AssistantBrowserError, createAssistantBrowser } from './assistant-browser.mjs';
import { createSitcApiBrowser } from './sitc-api-browser.mjs';
import { searchSitcPorts } from './sitc-ports.mjs';

const noPage = () => new AssistantBrowserError(409, 'assistant-no-page',
  '当前没有打开 SITC 登录页。登录后的查询和订舱直接通过 SITC 接口完成，没有页面画面。');

// Answers like createAssistantBrowser, whose options it takes. createSignIn opens the browser for SITC's sign-in page.
export function createSitcApiSession({ requestProvider, createSignIn = createAssistantBrowser, idleLimit = 15 * 60000, ...options }) {
  const connection = createSitcApiBrowser({ requestProvider });
  let latest, signIn, queue = Promise.resolve();

  async function keep(session) {
    latest = session;
    await options.saveSession?.(session);
  }
  const lookupPort = term => searchSitcPorts(term, { requestProvider });
  const assistant = createAssistantBrowser({ lookupPort, ...options, browserType: connection, headless: true, resumeProfile: false,
    loadSession: async () => latest ?? options.loadSession?.(), saveSession: keep,
    clearSession: async () => {
      latest = undefined;
      await options.clearSession?.();
    } });

  function serial(operation) {
    const result = queue.then(operation);
    queue = result.catch(() => {});
    return result;
  }

  async function endSignIn() {
    const ending = signIn;
    signIn = undefined;
    if (!ending) return;
    clearTimeout(ending.timer);
    await ending.browser.close().catch(() => {});
    // The profile holds a SITC sign-in that nothing uses any more.
    await rm(ending.dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }

  // A sign-in page that nobody uses closes by itself.
  function stillUsed() {
    clearTimeout(signIn.timer);
    const timer = signIn.timer = setTimeout(() => serial(async () => {
      if (signIn?.timer === timer) await endSignIn();
    }), idleLimit);
    timer.unref();
    return signIn.browser;
  }

  async function openSignIn() {
    if (signIn) return stillUsed();
    const dir = join(options.dataDir, 'sign-in');
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
    const opened = signIn = { dir, saved: undefined, browser: createSignIn({ dataDir: dir, headless: options.headless,
      expectedLoginId: options.expectedLoginId, saveSession: async session => { opened.saved = session; } }) };
    return stillUsed();
  }

  // SITC's page has confirmed the sign-in. From here on the endpoints carry it.
  async function handOver(state) {
    if (!state.signedIn) return state;
    const { saved } = signIn;
    if (!saved) throw new AssistantBrowserError(502, 'ebooking-identity-unverified', '暂时无法保存 SITC 登录状态，请稍后重试。');
    await connection.renew(saved);
    await keep(saved).catch(() => {});
    await endSignIn();
    const accepted = await assistant.status();
    if (accepted.verification) {
      throw new AssistantBrowserError(502, 'ebooking-identity-unverified', '已在 SITC 官网登录，但 SITC 仍要求人工验证，请过几分钟再试。');
    }
    if (!accepted.signedIn) {
      throw new AssistantBrowserError(502, 'ebooking-api-signin', '已在 SITC 官网登录，但 SITC 接口没有认可这次登录，请重新登录；如再次出现，请联系管理员。');
    }
    return accepted;
  }

  // SITC may want something from the person that only its page can show, so an unanswered check does not stop the sign-in.
  async function signedInAlready() {
    if (signIn) return undefined;
    const state = await assistant.status().catch(error => {
      if (error.code !== 'ebooking-identity-unverified') throw error;
    });
    return state?.signedIn ? { signedIn: true } : undefined;
  }

  const onSignInPage = step => input => serial(async () =>
    await signedInAlready() || handOver(await (await openSignIn())[step](input)));

  return {
    ...assistant,
    status: () => serial(async () => {
      if (!signIn) {
        const state = await assistant.status();
        // There is no page here to drag SITC's slider on, so the person signs in on SITC's page again.
        return state.verification ? { ...state, signInNeeded: true } : state;
      }
      const state = await signIn.browser.status();
      // The person closed the window of the sign-in page.
      if (!state.open) await endSignIn();
      return handOver(state);
    }),
    viewerOpen: onSignInPage('viewerOpen'),
    viewerLogin: onSignInPage('viewerLogin'),
    async viewerFrame() {
      if (!signIn) throw noPage();
      return signIn.browser.viewerFrame();
    },
    async viewerInput(event) {
      if (!signIn) throw noPage();
      return stillUsed().viewerInput(event);
    },
    close: () => serial(async () => {
      await endSignIn();
      await assistant.close();
    }),
  };
}
