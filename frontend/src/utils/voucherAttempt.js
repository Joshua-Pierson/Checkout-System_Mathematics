const STORAGE_KEY = 'checkout.pendingVoucherPayment.v1';

// Persist the request fingerprint, random ID, and approved amounts for retries.
export async function voucherAttempt(payload, storage) {
  if (!globalThis.crypto?.subtle || !globalThis.crypto?.randomUUID) throw new Error('Voucher checkout requires HTTPS or localhost in a supported browser.');
  const bytes = new TextEncoder().encode(JSON.stringify({
    cart: [...payload.cart].sort((a, b) => a.item_id - b.item_id || (a.variant_id || 0) - (b.variant_id || 0)), student_id: payload.student_id, employee_id: payload.employee_id, voucher_code: payload.voucher_code,
    staff_id: payload.staff_id || '', second_payment: payload.second_payment || null,
  }));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const fingerprint = Array.from(new Uint8Array(digest), (value) => value.toString(16).padStart(2, '0')).join('');
  let saved;
  try { storage ??= window.sessionStorage; saved = JSON.parse(storage.getItem(STORAGE_KEY) || 'null'); }
  catch { throw new Error('The pending voucher payment could not be read. Do not submit another payment until it has been checked.'); }
  if (saved && saved.fingerprint !== fingerprint) throw new Error('A different voucher payment is awaiting confirmation in this browser tab. Retry the original voucher and cart first.');
  if (saved && typeof saved.request_id === 'string') return saved.request_id;
  const request_id = crypto.randomUUID();
  try { storage.setItem(STORAGE_KEY, JSON.stringify({ fingerprint, request_id, quote: payload.quote })); }
  catch { throw new Error('Browser session storage is unavailable. Voucher payment was not submitted.'); }
  return request_id;
}
export function pendingVoucherQuote(storage) {
  return JSON.parse((storage ?? window.sessionStorage).getItem(STORAGE_KEY) || 'null')?.quote;
}
export function clearVoucherAttempt(storage) {
  try { (storage ?? window.sessionStorage).removeItem(STORAGE_KEY); return true; }
  catch { return false; }
}
export function hasPendingVoucherAttempt(storage) {
  try { return Boolean((storage ?? window.sessionStorage).getItem(STORAGE_KEY)); }
  catch { return true; }
}
