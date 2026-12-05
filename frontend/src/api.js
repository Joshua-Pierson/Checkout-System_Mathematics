import { aggregateCart } from './utils/apparel.js';
const baseUrl = 'http://localhost:5001';

async function request(path, { signal, method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`${baseUrl}${path}`, {
      signal, method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Could not connect to Python. Check that the backend is running.');
  }
  let result;
  try { result = await response.json(); }
  catch { throw new Error(`Backend returned an invalid response (${response.status}).`); }
  if (!response.ok || result.status !== 'success') {
    const error = new Error(result.message || `Request failed (${response.status}).`);
    error.status = response.status;
    error.code = result.code;
    throw error;
  }
  return result;
}

export async function fetchDatabaseSnapshot(signal) {
  return request('/api/database/snapshot', { signal });
}

export async function fetchInventory(signal) {
  return (await request('/api/inventory', { signal })).data;
}

export async function fetchCategories(signal) {
  return (await request('/api/categories', { signal })).data;
}

export const createItem = (item) => request('/api/items', { method: 'POST', body: item });
export const updateItem = (id, item) => request(`/api/items/${id}`, { method: 'PUT', body: item });
export const deleteItem = (id) => request(`/api/items/${id}`, { method: 'DELETE' });
export const updateVariantStock = (id, values) => request(`/api/manager/items/${id}/variant-stock`, {
  method: 'PUT', body: values,
});
export const fetchDailySalesReport = (date, staffId, pin, signal) => request('/api/manager/reports/daily-sales', {
  method: 'POST', body: { date, staff_id: staffId, pin }, signal,
}).then(result => result.data);
export const fetchCashDrawer = (staffId, pin, signal) => request('/api/staff/cash-drawer', {
  method: 'POST', body: { staff_id: staffId, pin }, signal,
}).then(result => result.data);
export const updateCashDrawer = (staffId, pin, settings) => request('/api/staff/cash-drawer', {
  method: 'PUT', body: { ...settings, staff_id: staffId, pin },
}).then(result => result.data);
const cartItems = aggregateCart;

export const calculateCart = (cart, studentId, signal, employeeId) => request('/api/cart/calculate', { 
  method: 'POST', body: { items: cartItems(cart), student_id: studentId, employee_id: employeeId }, signal 
});

export const checkout = (cart, cashTendered, studentId, employeeId) => request('/api/checkout/cash', {
  method: 'POST', 
  body: { 
    cart: cartItems(cart),
    cash_tendered: Number(cashTendered),
    student_id: studentId,
    employee_id: employeeId
  }
});

export const checkoutCard = (cart, cardNumber, studentId, employeeId) => request('/api/checkout/card', {
  method: 'POST', 
  body: { 
    cart: cartItems(cart),
    card_number: cardNumber,
    student_id: studentId,
    employee_id: employeeId
  }
});

// --- Discount & Bundle Management Endpoints ---

export const fetchDiscountEligibilities = (signal) => request('/api/discounts/categories', { signal }).then(r => r.data);
export const updateDiscountEligibility = (category, data) => request(`/api/discounts/categories/${encodeURIComponent(category)}`, { method: 'PUT', body: data });

export const fetchDiscountRules = (signal) => request('/api/discounts/rules', { signal }).then(r => r.data);
export const updateDiscountRule = (profile, data) => request(`/api/discounts/rules/${encodeURIComponent(profile)}`, { method: 'PUT', body: data });

export const fetchBundles = (signal) => request('/api/discounts/bundles', { signal }).then(r => r.data);
export const updateBundle = (itemId, data) => request(`/api/discounts/bundles/${itemId}`, { method: 'PUT', body: data });
export const deleteBundle = (itemId) => request(`/api/discounts/bundles/${itemId}`, { method: 'DELETE' });

export const createBundle = (bundle) => request('/api/bundles', { method: 'POST', body: bundle });

export async function fetchCourseSupplies(courseCode, signal) {
  const code = String(courseCode).trim().toUpperCase();
  if (!code) throw new Error('Enter a course number.');
  const result = await request(`/api/courses/${encodeURIComponent(code)}`, { signal });
  if (!Array.isArray(result.supplies)) throw new Error('The backend returned invalid course supplies.');
  return result;
}

export async function validateCourseBundle(courseCode, signal) {
  const result = await request('/api/cart/course', {
    method: 'POST', body: { course_code: String(courseCode).trim().toUpperCase() }, signal,
  });
  if (!Array.isArray(result.added) || !Array.isArray(result.out_of_stock)) {
    throw new Error('The backend returned an invalid course bundle.');
  }
  return result;
}

export const authorizeDiscountOverride = (data) => request('/api/cart/override/discount', {
  method: 'POST', body: data,
});

export const updateItemSale = (id, data) => request(`/api/manager/items/${id}/sale`, {
  method: 'PUT', body: data,
});

export const authorizePriceChange = (data) => request('/api/cart/override/price', {
  method: 'PUT', body: data,
});

export const staffLogin = (staffId, pin) => request('/api/auth/login', {
  method: 'POST', body: { staff_id: staffId.trim(), pin },
});
export const authorizeItemRemoval = (itemId, staffId, pin) => request('/api/cart/override/item', {
  method: 'DELETE', body: { item_id: Number(itemId), staff_id: staffId.trim(), pin },
});

export const approveVoucher = (cart, voucherCode, studentId, employeeId, expectedTotal, approval) => request('/api/checkout/voucher/approve', {
  method: 'POST', body: {
    cart: cartItems(cart), voucher_code: voucherCode.trim(), student_id: studentId.trim(),
    employee_id: employeeId?.trim() || '', expected_total: expectedTotal, ...approval,
  },
});

export const checkoutVoucher = (cart, voucherCode, studentId, employeeId, requestId, expectedTotal, approval = {}, secondPayment = null, expectedVoucherAmount) => request('/api/checkout/voucher', {
  method: 'POST', body: {
    cart: cartItems(cart), voucher_code: voucherCode.trim(), student_id: studentId.trim(),
    employee_id: employeeId?.trim() || '', request_id: requestId, expected_total: expectedTotal,
    expected_voucher_amount: expectedVoucherAmount,
    ...approval, ...(secondPayment ? { second_payment: secondPayment } : {}),
  },
});
