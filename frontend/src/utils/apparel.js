export const isApparel = (item) => item.category?.trim().toLowerCase() === 'apparel';
export const cartKey = (item) => item.variant_id != null ? JSON.stringify([String(item.code), item.variant_id]) : item.size && item.color ? JSON.stringify([item.code, item.size, item.color]) : item.code;
export const productQuantity = (cart, code) => cart.filter((item) => item.code === code).reduce((sum, item) => sum + item.quantity, 0);
export function aggregateCart(cart) {
  const groups = new Map();
  for (const item of cart) {
    const id = Number(item.code);
    const key = JSON.stringify([id, item.variant_id ?? null]);
    const group = groups.get(key);
    if (group) group.quantity += item.quantity;
    else groups.set(key, { item_id: id, quantity: item.quantity, ...(item.variant_id != null ? { variant_id: item.variant_id } : {}),
      ...(item.discount_type ? { discount_type: item.discount_type, discount_value: item.discount_value, staff_id: item.staff_id, pin: item.pin } : {}) });
  }
  return [...groups.values()];
}
// Split the server's product total across selections without counting it twice.
export function selectionLineTotal(cart, item, totalCents) {
  const siblings = cart.filter((row) => row.code === item.code && (row.variant_id ?? null) === (item.variant_id ?? null));
  const quantity = siblings.reduce((sum, row) => sum + row.quantity, 0);
  const shares = siblings.map((row) => Math.floor(totalCents * row.quantity / quantity));
  shares[shares.length - 1] += totalCents - shares.reduce((sum, value) => sum + value, 0);
  return shares[siblings.findIndex((row) => cartKey(row) === cartKey(item))];
}

export const selectedVariant = (product, selection = {}) => (product.variants || []).find((variant) => variant.size === selection.size && variant.color === selection.color);
export const variantQuantity = (cart, variantId) => cart.filter((row) => row.variant_id === variantId).reduce((sum, row) => sum + row.quantity, 0);
export function availableSelection(cart, product, selection) {
  if (productQuantity(cart, product.code) >= product.stock) return false;
  if (!isApparel(product)) return true;
  const variant = selectedVariant(product, selection);
  return Boolean(variant && variantQuantity(cart, variant.variant_id) < variant.stock);
}
export function prepareVariants(rows, code) {
  if (rows == null) return [];
  if (!Array.isArray(rows)) throw new Error(`Invalid apparel variants for ${code}.`);
  const seen = new Set(), combinations = new Set();
  return rows.map((row) => {
    const id = Number(row.variant_id), stock = Number(row.stock_quantity);
    const size = typeof row.size === 'string' ? row.size.trim() : '';
    const color = typeof row.color === 'string' ? row.color.trim() : '';
    const key = JSON.stringify([size, color]);
    if (!Number.isSafeInteger(id) || id < 1 || !Number.isSafeInteger(stock) || stock < 0 || row.stock_quantity == null || row.stock_quantity === '' || !size || !color || seen.has(id) || combinations.has(key) || String(row.item_id) !== String(code)) throw new Error(`Invalid apparel variants for ${code}.`);
    seen.add(id); combinations.add(key);
    return { variant_id: id, size, color, stock };
  });
}
