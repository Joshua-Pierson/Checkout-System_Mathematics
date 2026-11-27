export const DISCOUNT_PROFILES = [
  { id: 'student', label: 'Student' },
  { id: 'employee', label: 'Employee' },
];

export function validateDiscountRule(rule) {
  if (!rule || !['percent', 'dollar'].includes(rule.type) ||
      !['number', 'string'].includes(typeof rule.value) || String(rule.value).trim() === '') {
    throw new Error('Choose a discount type and enter a valid amount.');
  }
  const value = Number(rule.value);
  const cents = value * 100;
  if (!Number.isFinite(value) || value < 0 || !Number.isSafeInteger(Math.round(cents)) ||
      Math.abs(cents - Math.round(cents)) > 0.000001 ||
      (rule.type === 'percent' && value > 100) || value > 99999999.99) {
    throw new Error(rule.type === 'percent'
      ? 'Enter a percentage from 0 to 100 with no more than two decimal places.'
      : 'Enter a nonnegative dollar amount with no more than two decimal places.');
  }
  return { type: rule.type, value };
}

export function discountRuleChanged(draft, original) {
  const value = typeof draft.value === 'string' && draft.value.trim() === '' ? NaN : Number(draft.value);
  return draft.type !== original.type || !Number.isFinite(value) || value !== Number(original.value);
}

export async function saveDiscountRules(original, drafts, update) {
  const changes = DISCOUNT_PROFILES.flatMap(({ id, label }) => {
    const draft = drafts[id];
    if (!discountRuleChanged(draft, original[id])) return [];
    try { return [{ id, rule: validateDiscountRule(draft) }]; }
    catch (error) { throw new Error(`${label} discount: ${error.message}`); }
  });
  const saved = [];
  const failed = [];
  for (const { id, rule } of changes) {
    try {
      await update(id, { discount_type: rule.type, discount_value: rule.value });
      saved.push({ id, rule });
    } catch (error) {
      failed.push({ id, message: error.message });
    }
  }
  return { saved, failed };
}
