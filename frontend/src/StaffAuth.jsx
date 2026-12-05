import { createContext, useContext, useRef, useState } from 'react';
import * as api from './api.js';
import { saveStaffPriceChange } from './utils/priceChange.js';
import { authenticateForPortal, canManage, canOverride } from './utils/roles.js';
const StaffContext = createContext(null);
export const useStaffAuth = () => useContext(StaffContext);

export function StaffAuthProvider({ children }) {
  const credentials = useRef(null);
  const generation = useRef(0);
  const [staff, setStaff] = useState(null);
  function logout() { generation.current++; credentials.current = null; setStaff(null); }
  async function login(staffId, pin, portal = 'staff') {
    const version = ++generation.current;
    const profile = await authenticateForPortal(staffId.trim(), pin, portal, api.staffLogin);
    if (version !== generation.current) throw new Error('Login canceled. Please sign in again.');
    credentials.current = { staffId: staffId.trim(), pin, profile };
    setStaff(profile);
  }
  function currentCredentials(managerOnly) {
    const current = credentials.current;
    if (!current || !canOverride(current.profile)) throw new Error('Staff login is required before this action.');
    if (managerOnly && !canManage(current.profile)) throw new Error('This action requires a manager account.');
    return current;
  }
  async function protectedRequest(action, managerOnly = false) {
    try { return await action(currentCredentials(managerOnly)); }
    catch (error) { if (error.status === 401) logout(); throw error; }
  }
  const authorizeRemoval = (id) => protectedRequest(({ staffId, pin }) => api.authorizeItemRemoval(id, staffId, pin));
  const authorizeDiscountOverride = (values) => protectedRequest(async ({ staffId, pin }) => ({
    ...(await api.authorizeDiscountOverride({ ...values, staff_id: staffId, pin })),
    staff_id: staffId,
    pin,
  }));
  const saveItemSale = (itemId, values) => protectedRequest(({ staffId, pin }) => api.updateItemSale(itemId, {
    ...values, staff_id: staffId, pin,
  }), true);
  const authorizeCatalogPriceChange = (values) => protectedRequest(({ staffId, pin }) => api.authorizePriceChange({
    ...values, staff_id: staffId, pin,
  }), true);
  const savePriceChange = (values) => protectedRequest(({ staffId, pin }) => saveStaffPriceChange({ ...values, staffId, pin }, api));
  const saveVariantStock = (id, values) => protectedRequest(({ staffId, pin }) => api.updateVariantStock(id, {
    ...values, staff_id: staffId, pin,
  }), true);
  const getDailySalesReport = (date, signal) => protectedRequest(
    ({ staffId, pin }) => api.fetchDailySalesReport(date, staffId, pin, signal), true
  );
  const getCashDrawer = (signal) => protectedRequest(({ staffId, pin }) => api.fetchCashDrawer(staffId, pin, signal));
  const saveCashDrawer = (settings) => protectedRequest(
    ({ staffId, pin }) => api.updateCashDrawer(staffId, pin, settings)
  );
  const approveVoucher = (cart, code, studentId, employeeId, total) => protectedRequest(
    ({ staffId, pin }) => api.approveVoucher(cart, code, studentId, employeeId, total, { staff_id: staffId, pin })
  );
  const completeVoucherPayment = (cart, code, studentId, employeeId, requestId, total, secondPayment, voucherAmount) => protectedRequest(
    ({ staffId, pin }) => api.checkoutVoucher(cart, code, studentId, employeeId, requestId, total, { staff_id: staffId, pin }, secondPayment, voucherAmount)
  );
  return <StaffContext.Provider value={{ staff, isManager: canManage(staff), canOverride: canOverride(staff), login, logout, authorizeRemoval, authorizeDiscountOverride, saveItemSale, savePriceChange, authorizeCatalogPriceChange, saveVariantStock, getDailySalesReport, getCashDrawer, saveCashDrawer, approveVoucher, completeVoucherPayment }}>{children}</StaffContext.Provider>;
}
