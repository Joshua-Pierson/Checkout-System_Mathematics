import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchDiscountRules, updateDiscountRule } from '../src/api.js';
import { discountRuleChanged, saveDiscountRules, validateDiscountRule } from '../src/utils/discountRules.js';

const original = {
  student: { type: 'percent', value: 15 },
  employee: { type: 'percent', value: 20 },
};

test('percent and dollar rules validate and reject invalid values', () => {
  assert.deepEqual(validateDiscountRule({ type: 'percent', value: '12.5' }), { type: 'percent', value: 12.5 });
  assert.deepEqual(validateDiscountRule({ type: 'dollar', value: '5.00' }), { type: 'dollar', value: 5 });
  for (const rule of [
    { type: 'percent', value: '100.01' },
    { type: 'dollar', value: '-1' },
    { type: 'percent', value: '1.001' },
    { type: 'invalid', value: '5' },
    { type: 'dollar', value: '' },
  ]) assert.throws(() => validateDiscountRule(rule));
});

test('only changed profile rules are sent using backend percent/dollar fields', async () => {
  const drafts = {
    student: { type: 'dollar', value: '8.50' },
    employee: { type: 'percent', value: '20.00' },
  };
  const calls = [];
  const result = await saveDiscountRules(original, drafts, async (...args) => calls.push(args));
  assert.equal(discountRuleChanged(drafts.student, original.student), true);
  assert.equal(discountRuleChanged(drafts.employee, original.employee), false);
  assert.deepEqual(calls, [['student', { discount_type: 'dollar', discount_value: 8.5 }]]);
  assert.deepEqual(result, { saved: [{ id: 'student', rule: { type: 'dollar', value: 8.5 } }], failed: [] });
});

test('invalid drafts stop before writes and partial failures can be retried', async () => {
  const invalid = { student: { type: 'percent', value: '101' }, employee: { type: 'dollar', value: '5' } };
  const calls = [];
  await assert.rejects(saveDiscountRules(original, invalid, async (...args) => calls.push(args)), /Student discount/);
  assert.deepEqual(calls, []);

  const drafts = {
    student: { type: 'dollar', value: '8' },
    employee: { type: 'percent', value: '25' },
  };
  const result = await saveDiscountRules(original, drafts, async (profile) => {
    if (profile === 'student') throw new Error('Database unavailable');
  });
  assert.deepEqual(result.failed, [{ id: 'student', message: 'Database unavailable' }]);
  assert.deepEqual(result.saved, [{ id: 'employee', rule: { type: 'percent', value: 25 } }]);
});

test('discount-rule API loads profiles and updates percent/dollar configuration', async () => {
  const originalFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ status: 'success', data: original }) };
  };
  try {
    assert.deepEqual(await fetchDiscountRules(), original);
    await updateDiscountRule('student', { discount_type: 'dollar', discount_value: 8.5 });
    assert.equal(calls[0].url, 'http://localhost:5001/api/discounts/rules');
    assert.equal(calls[0].options.method, 'GET');
    assert.equal(calls[1].url, 'http://localhost:5001/api/discounts/rules/student');
    assert.equal(calls[1].options.method, 'PUT');
    assert.deepEqual(JSON.parse(calls[1].options.body), { discount_type: 'dollar', discount_value: 8.5 });
  } finally { globalThis.fetch = originalFetch; }
});
