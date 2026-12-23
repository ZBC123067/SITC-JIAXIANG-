import test from 'node:test';
import assert from 'node:assert/strict';
import { validateConnectionField } from '../assets/admin-ilog.js';
import { defaultBusinessType, ilogRegions } from '../assets/ilog-connection-fields.js';

test('direct sign-in uses an iLog account, password and region-specific preferences', () => {
  assert.deepEqual(ilogRegions.map(defaultBusinessType), ['OFC', 'OZB', 'OFC', 'OFC', 'OFC']);
  for (const name of ['account', 'password']) {
    assert.match(validateConnectionField(name, { [name]: '  ' }), /请输入/);
    assert.match(validateConnectionField(name, { [name]: 'a\nb' }), /单行/);
    assert.equal(validateConnectionField(name, { [name]: 'test+123' }), '');
  }
  assert.match(validateConnectionField('account', { account: 'a'.repeat(129) }), /128/);
  assert.match(validateConnectionField('password', { password: 'a'.repeat(1025) }), /1024/);
  assert.equal(validateConnectionField('sales', { sales: '测试员工' }), '');
  const department = 'abc123def45678901234';
  assert.equal(validateConnectionField('department', { region: 'TH', department }), '');
  assert.match(validateConnectionField('department', { region: 'TH', department: 'bad' }), /20/);
  assert.match(validateConnectionField('department', { region: 'ID', department }), /泰国/);
});

test('the stored secret can be reused only for the same client ID', () => {
  const saved = { clientId: 'office-a', hasSecret: true };
  assert.equal(validateConnectionField('clientSecret', { clientId: 'office-a', clientSecret: '' }, saved), '');
  assert.match(validateConnectionField('clientSecret', { clientId: 'office-b', clientSecret: '' }, saved), /Client Secret/);
});

test('the form rejects a missing organization and an unknown business type', () => {
  assert.match(validateConnectionField('officeId', { officeId: '  ' }), /组织/);
  assert.match(validateConnectionField('businessType', { businessType: 'OTHER' }), /业务类型/);
  assert.equal(validateConnectionField('businessType', { businessType: 'OFC' }), '');
});
