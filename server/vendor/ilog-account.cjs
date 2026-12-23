// From booking-assistant-v2 0.8.47. On the server, bound the login reply and never echo submitted values.
(function (root) {
  'use strict';
  const common = typeof module === 'object' && module.exports;
  const origin = 'https://sea.sitc.com';
  // Every iLog account signs in at sea.sitc.com/ilog; 嘉祥香港 (and 印尼 / 西马 / 上海) book on desktop/jiy, 嘉祥泰国 on desktop/th.
  const branches = Object.freeze({ hk: '/ilog/desktop/jiy/', id: '/ilog/desktop/jiy/', my: '/ilog/desktop/jiy/', sh: '/ilog/desktop/jiy/', th: '/ilog/desktop/th/' });
  const challengeText = /验证码|captcha|二次验证|双重验证|短信|动态码|\botp\b|two-factor|2fa/i;
  const idPattern = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

  // iLog answers with JSON or with an Ext object literal (unquoted keys, single quotes).
  function readReply(text) {
    try {
      return JSON.parse(text);
    } catch {}
    const normalized = String(text).trim()
      .replace(/'((?:\\.|[^'\\])*)'/g, (_, body) => JSON.stringify(body.replace(/\\'/g, "'")))
      .replace(/([{,]\s*)([A-Za-z_$][\w$]*)(\s*:)/g, '$1"$2"$3');
    return JSON.parse(normalized);
  }

  async function verify(target, account, password, fetcher = root.fetch.bind(root)) {
    if (!Object.hasOwn(branches, target)) throw Error('请选择有效的 iLog 公司。');
    const path = branches[target];
    const name = typeof account === 'string' ? account.trim() : '';
    if (!name || !password) throw Error('请填写 iLog 账号和密码。');
    let text;
    try {
      const response = await fetcher(origin + path + 'SysLogin', {
        method: 'POST', credentials: 'omit', redirect: 'error', cache: 'no-store',
        headers: { 'X-Requested-With': 'XMLHttpRequest', 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8' },
        body: new URLSearchParams({ adminUserName: name, adminUserPassword: password, language: 'cn' }).toString(),
        signal: AbortSignal.timeout(15000)
      });
      if (!response.ok) throw Object.assign(Error('iLog 暂时无法访问（HTTP ' + response.status + '），请稍后重试。'), { code: 'NETWORK' });
      const chunks = [];
      let length = 0;
      for await (const chunk of response.body) {
        length += chunk.length;
        if (length > 65536) throw Object.assign(Error('iLog 登录响应过长。'), { code: 'CHANGED' });
        chunks.push(chunk);
      }
      text = Buffer.concat(chunks).toString('utf8');
    } catch (error) {
      if (error.code === 'CHANGED' || error.code === 'NETWORK') throw error;
      throw Object.assign(Error('连不上 iLog（sea.sitc.com），请检查网络后重试。'), { code: 'NETWORK' });
    }
    let reply;
    try {
      reply = readReply(text);
    } catch {
      throw Object.assign(Error(challengeText.test(text || '') ? 'iLog 要求验证码或二次验证，请先在 iLog 网页登录一次再重试。' :
        'iLog 登录接口返回了无法识别的内容，请稍后重试。'), { code: challengeText.test(text || '') ? 'CHALLENGE' : 'CHANGED' });
    }
    if (!reply || typeof reply !== 'object' || typeof reply.success !== 'boolean') {
      throw Object.assign(Error('iLog 登录接口返回了无法识别的内容，请稍后重试。'), { code: 'CHANGED' });
    }
    if (reply.success !== true) {
      const said = typeof reply.result === 'string' ? reply.result : typeof reply.msg === 'string' ? reply.msg : '';
      if (challengeText.test(said)) throw Object.assign(Error('iLog 要求验证码或二次验证，请先在 iLog 网页登录一次再重试。'), { code: 'CHALLENGE' });
      throw Object.assign(Error('iLog 账号或密码不正确，请核对后重试。'), { code: 'BAD_CREDENTIALS' });
    }
    const id = typeof reply.result === 'string' || Number.isSafeInteger(reply.result) ? String(reply.result).trim() : '';
    if (!idPattern.test(id) || id === password.trim()) throw Object.assign(Error('iLog 登录成功，但没有返回有效的 iLog ID。'), { code: 'CHANGED' });
    return { target, account: name, id };
  }

  const api = { origin, branches, readReply, verify };
  if (common) module.exports = api;
  else root.ShipmentIlogAccount = api;
})(globalThis);
