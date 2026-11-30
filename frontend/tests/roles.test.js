import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accountRole, canManage, canOverride, authenticateForPortal } from '../src/utils/roles.js';

test('staff and cashier accounts can override but cannot manage', () => {
  for (const role of ['staff', 'cashier', ' STAFF ']) {
    const profile = { staff_id: 'STAFF01', role };
    assert.equal(accountRole(profile), 'staff');
    assert.equal(canOverride(profile), true);
    assert.equal(canManage(profile), false);
  }
});
test('managers inherit staff permissions; missing and unknown roles fail closed', () => {
  for (const role of ['manager', 'admin', 'MANAGER']) {
    assert.equal(canOverride({ role }), true);
    assert.equal(canManage({ role }), true);
  }
  for (const profile of [null, {}, { role: '' }, { role: 'student' }, { role: 'superuser' }]) {
    assert.equal(canOverride(profile), false);
    assert.equal(canManage(profile), false);
  }
});
test('manager portal rejects backend-authenticated staff; ID text cannot grant privileges', async () => {
  const authenticate = async () => ({ status: 'success', staff: { staff_id: 'ADMIN', role: 'cashier' } });
  await assert.rejects(authenticateForPortal('ADMIN', '1234', 'manager', authenticate), /requires a manager account/);
  assert.equal((await authenticateForPortal('ADMIN', '1234', 'staff', authenticate)).role, 'cashier');
});
test('manager account works in both portals and credentials are checked by backend', async () => {
  const calls = [];
  const profile = { staff_id: 'MGR01', role: 'manager' };
  const authenticate = async (...args) => { calls.push(args); return { staff: profile }; };
  assert.equal(await authenticateForPortal('MGR01', '0012', 'manager', authenticate), profile);
  assert.equal(await authenticateForPortal('MGR01', '0012', 'staff', authenticate), profile);
  assert.deepEqual(calls, [['MGR01', '0012'], ['MGR01', '0012']]);
});
test('bad credentials, malformed profiles and unsupported portal do not authenticate', async () => {
  await assert.rejects(authenticateForPortal('STAFF01', 'bad', 'staff', async () => { throw new Error('Invalid Staff ID or PIN.'); }), /Invalid/);
  for (const staff of [{ staff_id: 'X' }, { role: 'manager' }, { staff_id: 'X', role: 'student' }]) {
    await assert.rejects(authenticateForPortal('X', '1234', 'staff', async () => ({ staff })), /no supported/);
  }
  await assert.rejects(authenticateForPortal('X', '1234', 'owner', async () => { assert.fail('No request expected'); }), /Choose Staff or Manager/);
});
