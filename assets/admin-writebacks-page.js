const $ = id => document.getElementById(id);
const cloudMode = new URLSearchParams(location.search).get('mode') === 'cloud';
const sitcLoginPattern = /^[A-Z0-9][A-Z0-9._@-]{1,63}$/;
let client = null;
let workspaceSession;
let workspaceUserId;
let authRevision = 0;

function setLoginMessage(message, error = false) {
  const node = $('loginMessage');
  node.textContent = message;
  node.classList.toggle('error', error);
}

function showLogin(message = '') {
  authRevision += 1;
  workspaceSession?.abort();
  workspaceSession = null;
  workspaceUserId = undefined;
  $('writeback-workspace').replaceChildren();
  $('authLoading').classList.add('hidden');
  $('adminView').classList.add('hidden');
  $('loginView').classList.remove('hidden');
  setLoginMessage(message, Boolean(message));
}

async function openWorkspace(authSession, previewOwner) {
  const revision = ++authRevision;
  workspaceSession?.abort();
  workspaceSession = null;
  const userId = authSession?.user?.id;
  if (client) {
    if (!userId) throw new Error('登录已失效，请重新登录。');
    workspaceUserId = userId;
    const { data, error } = await client.rpc('is_admin');
    if (revision !== authRevision) return;
    if (error || !data) throw new Error('该账号没有管理员权限。');
    const { data: current } = await client.auth.getSession();
    if (revision !== authRevision) return;
    if (current.session?.user?.id !== userId) {
      showLogin('管理员账号已切换，请重新登录。');
      return;
    }
  }
  const session = new AbortController();
  workspaceSession = session;
  const workspace = $('writeback-workspace');
  $('loginPassword').value = '';
  $('authLoading').classList.add('hidden');
  $('loginView').classList.add('hidden');
  $('adminView').classList.remove('hidden');
  $('logoutButton').classList.toggle('hidden', !client);
  try {
    const { mountIlogWritebacks } = await import('./admin-writebacks.js?v=26');
    if (!session.signal.aborted) {
      await mountIlogWritebacks({ client, signal: session.signal, userId, historyOwner: userId || previewOwner });
    }
  } catch {
    if (session.signal.aborted) return;
    const message = document.createElement('p');
    message.className = 'message error';
    message.setAttribute('role', 'alert');
    message.textContent = '无法载入 iLog 回写，请刷新页面。';
    workspace.replaceChildren(message);
  }
}

async function getPreviewOwner() {
  try {
    const response = await fetch('./api/ebooking/session', { cache: 'no-store', credentials: 'same-origin' });
    if (!response.ok) return '';
    const { account } = await response.json();
    const loginId = typeof account?.sitcLoginId === 'string' ? account.sitcLoginId.trim().toUpperCase() : '';
    return sitcLoginPattern.test(loginId) ? `sitc:${loginId}` : '';
  } catch {
    return '';
  }
}

function openCustomerSignIn() {
  const signIn = new URL('./index.html?signin=ilog', document.baseURI);
  try {
    if (window.top !== window && window.top.location.origin === location.origin) {
      window.top.location.replace(signIn.href);
      return;
    }
  } catch {
    // A cross-origin parent cannot be redirected by this page.
  }
  location.replace(signIn.href);
}

async function boot() {
  if (!cloudMode) {
    const previewOwner = await getPreviewOwner();
    if (previewOwner) await openWorkspace(undefined, previewOwner);
    else openCustomerSignIn();
    return;
  }
  for (const link of document.querySelectorAll('[data-admin-link]')) {
    const url = new URL(link.href);
    url.searchParams.set('mode', 'cloud');
    link.href = url.href;
  }
  const config = window.SITC_CLOUD_CONFIG || {};
  if (!window.supabase || !config.supabaseUrl || !config.supabasePublishableKey ||
      String(config.supabaseUrl).includes('YOUR_PROJECT') ||
      String(config.supabasePublishableKey).includes('YOUR_PUBLISHABLE')) {
    $('setupBanner').classList.remove('hidden');
    $('loginForm').classList.add('hidden');
    showLogin();
    return;
  }
  client = window.supabase.createClient(config.supabaseUrl, config.supabasePublishableKey, {
    auth: { persistSession: true, autoRefreshToken: true },
  });
  client.auth.onAuthStateChange((event, session) => {
    if (event === 'SIGNED_OUT') showLogin();
    else if (workspaceUserId && workspaceUserId !== session?.user?.id) {
      showLogin('管理员账号已切换，请重新登录。');
    }
  });
  $('loginForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    $('loginButton').disabled = true;
    setLoginMessage('登录中…');
    try {
      const { data, error } = await client.auth.signInWithPassword({
        email: $('loginEmail').value.trim(),
        password: $('loginPassword').value,
      });
      if (error) throw error;
      await openWorkspace(data.session);
    } catch (error) {
      showLogin(error.message);
    } finally {
      $('loginButton').disabled = false;
    }
  });
  $('logoutButton').addEventListener('click', async () => {
    authRevision += 1;
    workspaceSession?.abort();
    workspaceSession = null;
    await import('./ilog-connection-fields.js').then(module => module.clearIlogLogin(client)).catch(() => {});
    const { error } = await client.auth.signOut();
    if (error) showLogin('退出时遇到错误，请重新登录。');
  });

  const { data, error } = await client.auth.getSession();
  if (error) throw error;
  if (data.session) await openWorkspace(data.session);
  else showLogin();
}

boot().catch(error => showLogin(error.message || '无法进入 iLog 回写，请刷新页面。'));
