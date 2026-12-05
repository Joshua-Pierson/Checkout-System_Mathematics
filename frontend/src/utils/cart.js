import { isApparel, selectedVariant, prepareVariants, variantQuantity, cartKey, productQuantity } from './apparel.js';
export const money = (cents) => `$${(cents / 100).toFixed(2)}`;

export function prepareProduct(product) {
  if (!product || typeof product !== 'object') throw new Error('The server returned an invalid product.');
  const code = String(product.item_id ?? '').trim();
  const { name, unit_price: rawPrice, stock_quantity: rawStock } = product;
  if (!code || typeof name !== 'string' || !name.trim() ||
      !['string', 'number'].includes(typeof rawPrice) || !['string', 'number'].includes(typeof rawStock) ||
      String(rawPrice).trim() === '' || String(rawStock).trim() === '') {
    throw new Error(`Product ${code || '(unknown)'} has invalid fields.`);
  }
  const price = Number(rawPrice);
  const priceCents = Math.round(price * 100);
  const stock = Number(rawStock);
  if (!Number.isFinite(price) || price < 0 || !Number.isSafeInteger(priceCents) ||
      !Number.isSafeInteger(stock) || stock < 0) throw new Error(`Product ${code} has an invalid price or stock.`);
  const multiBuy = prepareMultiBuy(product.multi_buy_quantity, product.multi_buy_price, priceCents);
  return { code, name: name.trim(), priceCents, stock, multiBuy, variants: prepareVariants(product.variants, code),
    category: String(product.category ?? '').trim() || 'Uncategorized',
    sale_discount_type: product.sale_discount_type || null,
    sale_discount_value: product.sale_discount_value != null ? Number(product.sale_discount_value) : null };
}

export function prepareInventory(products) {
  if (!Array.isArray(products)) throw new Error('Inventory data must be a JSON array.');
  const catalog = products.map(prepareProduct);
  if (new Set(catalog.map((item) => item.code)).size !== catalog.length) {
    throw new Error('The inventory contains duplicate item IDs.');
  }
  return catalog;
}

export function addToCart(cart, catalog, code, selection = {}) {
  const product = catalog.find((item) => item.code === code);
  if (!product) return { cart, error: `No product found for code "${code}".` };
  const variant = isApparel(product) ? selectedVariant(product, selection) : null;
  if (isApparel(product) && !variant) return { cart, error: `Choose a size and color available for ${product.name}.` };
  if (variant && variantQuantity(cart, variant.variant_id) >= variant.stock) return { cart, error: `Only ${variant.stock} left in ${variant.color}, size ${variant.size}.` };
  const chosen = variant ? { variant_id: variant.variant_id, size: variant.size, color: variant.color, variantStock: variant.stock } : {};
  const quantity = productQuantity(cart, code);
  if (quantity >= product.stock) return { cart, error: product.stock === 0
    ? `${product.name} is out of stock.` : `Only ${product.stock} of ${product.name} are available across all selections.` };
  const key = cartKey({ ...product, ...chosen });
  const existing = cart.find((item) => cartKey(item) === key);
  const next = existing ? cart.map((item) => cartKey(item) === key ? { ...item, quantity: item.quantity + 1 } : item)
    : [...cart, { ...product, ...chosen, quantity: 1 }];
  return { cart: next, message: `${product.name}${chosen.size ? ` (${chosen.size}, ${chosen.color})` : ''} added to the cart.` };
}

function productLines(cart) {
  const grouped = new Map();
  for (const item of cart) {
    if (grouped.has(cartKey(item))) grouped.get(cartKey(item)).quantity += item.quantity;
    else grouped.set(cartKey(item), { ...item });
  }
  return [...grouped.values()];
}

export function cartTotal(cart) {
  return productLines(cart).reduce((sum, item) => sum + linePricing(item).totalCents, 0);
}

export function calculateChange(totalCents, paidCents) {
  if (!Number.isSafeInteger(paidCents) || paidCents < totalCents) return null;
  return paidCents - totalCents;
}

// Deals apply to identical product/variant selections; incomplete bundles use the regular price.
export function prepareMultiBuy(quantity, price, unitPriceCents) {
  const blank = (value) => value == null || value === '';
  if (blank(quantity) && blank(price)) return null;
  const count = Number(quantity);
  const amount = Number(price);
  const cents = Math.round(amount * 100);
  if (blank(quantity) || blank(price) ||
      !['number', 'string'].includes(typeof quantity) ||
      !['number', 'string'].includes(typeof price) ||
      String(quantity).trim() === '' || String(price).trim() === '' ||
      !Number.isSafeInteger(count) || count < 2 || !Number.isFinite(amount) || amount < 0 ||
      !Number.isSafeInteger(cents) || cents >= count * unitPriceCents) {
    throw new Error('Multi-buy requires a whole-number quantity of at least 2 and a bundle price below the regular combined price.');
  }
  return { quantity: count, priceCents: cents };
}

export function linePricing(item) {
  const regularCents = item.priceCents * item.quantity;
  const bundles = item.multiBuy ? Math.floor(item.quantity / item.multiBuy.quantity) : 0;
  const totalCents = item.multiBuy
    ? bundles * item.multiBuy.priceCents + (item.quantity % item.multiBuy.quantity) * item.priceCents
    : regularCents;
  return { regularCents, totalCents, savingsCents: regularCents - totalCents, bundles };
}

export function multiBuySavings(cart) {
  return productLines(cart).reduce((sum, item) => sum + linePricing(item).savingsCents, 0);
}

export function confirmMultiBuy(cart, result) {
  const expected = multiBuySavings(cart);
  if (expected > 0 && (!['number', 'string'].includes(typeof result.multi_buy_discount) ||
      !Number.isFinite(Number(result.multi_buy_discount)) ||
      Math.round(Number(result.multi_buy_discount) * 100) !== expected)) {
    throw new Error('Multi-buy pricing is not confirmed by the backend. Checkout is paused until the server applies the advertised deal.');
  }
}
