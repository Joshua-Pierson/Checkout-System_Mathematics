import { useStaffAuth } from './StaffAuth.jsx';
import StaffWorkspace from './components/StaffWorkspace.jsx';
import StaffLogin from './components/StaffLogin.jsx';
import { cartKey } from './utils/apparel.js';
import { useEffect, useReducer, useState } from 'react';
import { fetchInventory } from './api.js';
import { addToCart, prepareInventory } from './utils/cart.js';
import { addCourseToCart } from './utils/courseCart.js';
import StudentCart from './components/StudentCart.jsx';
import ManagerCatalog from './components/ManagerCatalog.jsx';
import DatabaseViewer from './components/DatabaseViewer.jsx';
import './manager.css';

function transactionReducer(state, action) {
  switch (action.type) {
    case 'add': {
      const result = addToCart(state.cart, action.catalog, action.code, action.selection);
      return { cart: result.cart, message: result.error || result.message };
    }
    case 'add-course': return addCourseToCart(state.cart, action.catalog, action.result);
    case 'decrease': return { cart: state.cart.map((item) => cartKey(item) === action.key
      ? { ...item, quantity: Math.max(1, item.quantity - 1) } : item), message: 'Quantity updated.' };
    case 'remove': return { cart: state.cart.filter((item) => cartKey(item) !== action.key), message: 'Item removed from the cart.' };
    case 'set-discount': return { cart: state.cart.map((item) => cartKey(item) === action.key
      ? { ...item, discount_type: action.discount_type, discount_value: action.discount_value, staff_id: action.staff_id, pin: action.pin }
      : item), message: 'Staff-approved adjustment applied to the cart line.' };
    case 'clear-discount': return { cart: state.cart.map((item) => cartKey(item) === action.key
      ? { ...item, discount_type: null, discount_value: null, staff_id: null, pin: null }
      : item), message: 'Staff-approved adjustment cleared.' };
    case 'cancel': return { cart: [], message: 'Transaction canceled. Ready for the next customer.' };
    default: return state;
  }
}

export default function App() {
  const { staff, isManager, canOverride, logout } = useStaffAuth();
  const [pricingVersion, setPricingVersion] = useState(0);
  const [view, setView] = useState('student');
  const [inventoryVersion, setInventoryVersion] = useState(0);
  const [inventory, setInventory] = useState({ catalog: [], status: 'loading', error: '' });
  const [transaction, dispatch] = useReducer(transactionReducer, { cart: [], message: '' });

  useEffect(() => {
    setInventory((previous) => ({ ...previous, status: 'loading', error: '' }));
    const controller = new AbortController();
    fetchInventory(controller.signal).then(prepareInventory).then((catalog) => {
      if (!controller.signal.aborted) setInventory({ catalog, status: 'ready', error: '' });
    }).catch((error) => {
      if (!controller.signal.aborted) setInventory({ catalog: [], status: 'error', error: error.message });
    });
    return () => controller.abort();
  }, [inventoryVersion]);

  return <div className="app-shell">
    <header className="app-header">
      <a className="brand" href="#" onClick={(event) => { event.preventDefault(); setView('student'); }} aria-label="Checkout System home">
        <span className="brand-mark" aria-hidden="true">C<span>✓</span></span>
        <span>Campus<span className="brand-subtitle">CHECKOUT SYSTEM</span></span>
      </a>
      <nav className="view-switch" aria-label="Choose view">
        <button type="button" aria-pressed={view === 'student'} onClick={() => setView('student')}>Student</button>
        <button type="button" aria-pressed={view === 'staff'} onClick={() => setView('staff')}>Staff</button>
        <button type="button" aria-pressed={view === 'manager'} onClick={() => setView('manager')}>Manager</button>
        <button type="button" aria-pressed={view === 'database'} onClick={() => setView('database')}>Database</button>
      </nav>
    </header>
    {staff && <div className="staff-session-bar" role="status">
      <span>{isManager ? 'Manager' : 'Staff'}: {staff.name || staff.staff_id}</span>
      <button type="button" onClick={() => { logout(); setView('student'); }}>Sign out</button>
    </div>}
    <main>
      <section hidden={view !== 'student'} aria-labelledby="cart-heading">
        <StudentCart pricingVersion={pricingVersion} {...inventory} cart={transaction.cart} message={transaction.message}
          onPaymentComplete={() => setInventoryVersion((version) => version + 1)} dispatch={dispatch} active={view === 'student'} />
      </section>
      {view === 'staff' && <section aria-label="Staff access">
        {canOverride ? <StaffWorkspace {...inventory} cart={transaction.cart} dispatch={dispatch} drawerRefresh={inventoryVersion}
          onSaved={() => { dispatch({ type: 'cancel' }); setInventoryVersion((version) => version + 1); }}
          onStudent={() => setView('student')} /> : <StaffLogin key="staff-login" portal="staff" />}
      </section>}
      {view === 'database' && <DatabaseViewer />}
      {view === 'manager' && <section aria-label="Manager access">
        {isManager ? <ManagerCatalog onDiscountsSaved={() => setPricingVersion((version) => version + 1)} {...inventory}
          onSaved={() => { dispatch({ type: 'cancel' }); setInventoryVersion((version) => version + 1); }}
          onInventoryRefresh={() => setInventoryVersion((version) => version + 1)}
          onStudent={() => setView('student')} /> : <>
          {staff && <p role="alert">Your staff account cannot access Manager tools. Use the Staff tab, or sign in here with a manager account.</p>}
          <StaffLogin key="manager-login" portal="manager" />
        </>}
      </section>}
    </main>
    <footer className="app-footer">Campus Checkout <span>Find your essentials. Make them yours.</span></footer>
  </div>;
}
