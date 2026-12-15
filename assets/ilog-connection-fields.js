export const ilogRegions = ['HK', 'TH', 'ID', 'MY'];
export async function clearIlogLogin(client) {
  const { data } = await client.auth.getSession();
  if (!data.session?.access_token) return;
  const headers = { Authorization: 'Bearer ' + data.session.access_token };
  const signal = AbortSignal.timeout(3000);
  const reply = await fetch('./api/ilog/connections', { headers, signal, cache: 'no-store' });
  const id = reply.ok && (await reply.json()).ebookingAccount?.id;
  if (id) await fetch('./api/ilog/session', {
    method: 'DELETE', signal, headers: { ...headers, 'X-Ebooking-Account': id }, cache: 'no-store',
  });
}
export const defaultBusinessType = region => region === 'TH' ? 'OZB' : 'OFC';
const businessTypes = new Set(['OFC', 'OZB', 'IFC', 'OLC', 'ILC', 'SOC', 'COC']);
export function accountRegions({ ebookingAccount, regions } = {}) {
  const { region, id, sitcLoginId } = ebookingAccount || {};
  if (typeof id !== 'string' || !id.trim() || typeof sitcLoginId !== 'string' || !sitcLoginId.trim() ||
      !['TH', 'ID', 'MY'].includes(region) || !Array.isArray(regions)) return [];
  return regions.includes(region) && regions.includes('HK') ? [region, 'HK'] : [];
}
const invalidText = /[\p{Cc}\p{Cs}]/u;

export function validateConnectionField(name, values, saved) {
  const value = values[name];
  if (name === 'enabled') return typeof value === 'boolean' ? '' : '请选择连接是否启用。';
  if (name === 'businessType') return businessTypes.has(value) ? '' : '请选择业务类型。';
  if (typeof value !== 'string') return '请填写有效的文本。';
  const text = value.trim();
  if (name === 'password') {
    if (!text) return '请输入 iLog 密码。';
    return value.length > 1024 || invalidText.test(value) ? '请输入不超过 1024 个字符的单行密码。' : '';
  }
  if (name === 'department') {
    if (!text) return '';
    if (values.region !== 'TH') return '只有泰国组织可填写所在部门。';
    return /^[0-9a-f]{20}$/i.test(text) ? '' : '请输入 20 位十六进制的 iLog 部门 ID。';
  }
  if (name === 'sales') {
    return text.length > 128 || invalidText.test(value) ? '请输入不超过 128 个字符的业务员工号或完整姓名。' : '';
  }
  if (name === 'clientSecret') {
    if (!text && !(saved?.hasSecret && saved.clientId === values.clientId?.trim())) {
      return '请输入此 Client ID 对应的 Client Secret。';
    }
    return value.length > 512 || invalidText.test(value) ? '请输入不超过 512 个字符的单行 Client Secret。' : '';
  }
  const label = { account: 'iLog 账号', officeId: '组织代码', clientId: 'Client ID', operator: '操作员代码' }[name];
  if (!text) return '请输入' + label + '。';
  return text.length > 128 || invalidText.test(value) ? label + '应为不超过 128 个字符的单行文本。' : '';
}
