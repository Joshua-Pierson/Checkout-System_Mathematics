export function accountRole(account) {
  const role = typeof account?.role === 'string' ? account.role.trim().toLowerCase() : '';
  if (role === 'manager' || role === 'admin') return 'manager';
  if (role === 'staff' || role === 'cashier') return 'staff';
  return null;
}
export const canManage = (account) => accountRole(account) === 'manager';
export const canOverride = (account) => accountRole(account) !== null;

export async function authenticateForPortal(staffId, pin, portal, authenticate) {
  if (portal !== 'staff' && portal !== 'manager') throw new Error('Choose Staff or Manager sign-in.');
  const response = await authenticate(staffId, pin);
  if (!response.staff?.staff_id || !accountRole(response.staff)) {
    throw new Error('This account has no supported staff or manager role. Ask your manager to check its role.');
  }
  if (portal === 'manager' && !canManage(response.staff)) {
    throw new Error('Manager access requires a manager account. Use Staff sign-in for staff tools.');
  }
  return response.staff;
}
