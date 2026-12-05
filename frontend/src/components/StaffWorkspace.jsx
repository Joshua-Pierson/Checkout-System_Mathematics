import { useEffect, useEffectEvent, useState } from 'react';
import { useStaffAuth } from '../StaffAuth.jsx';
import { cartKey } from '../utils/apparel.js';
import PriceChangeForm from './manager/PriceChangeForm.jsx';
import StaffRemovalDialog from './StaffRemovalDialog.jsx';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export default function StaffWorkspace({ catalog, status, error, cart, dispatch, onSaved, onStudent, drawerRefresh }) {
  const { canOverride, staff, getCashDrawer } = useStaffAuth();
  const [busy, setBusy] = useState(false);
  const [removal, setRemoval] = useState(null);
  const [drawer, setDrawer] = useState(null);
  const [drawerError, setDrawerError] = useState('');
  const loadDrawer = useEffectEvent(signal => getCashDrawer(signal));

  useEffect(() => {
    if (!canOverride) return;
    const controller = new AbortController();
    let timer;
    async function refresh() {
      try {
        const latest = await loadDrawer(controller.signal);
        if (controller.signal.aborted) return;
        setDrawer(latest);
        setDrawerError('');
      } catch (error) {
        if (controller.signal.aborted) return;
        setDrawerError(error.message);
      }
      timer = setTimeout(refresh, 15000);
    }
    refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [canOverride, staff, drawerRefresh]);

  if (!canOverride) return <p role="alert">Staff login is required to use staff tools.</p>;
  const close = () => { setRemoval(null); setBusy(false); };
  return <>
    <p className="eyebrow">STAFF WORKSPACE</p>
    <h1 id="staff-heading">Staff tools</h1>
    <p>Approve price changes with a reason and remove items from the current student transaction. Each action is checked and recorded by the backend.</p>
    {drawerError && <p role="status">Drawer status could not be refreshed. {drawerError}</p>}
    {drawer?.balance_cents === null && <p role="status">Ask a manager to enter the counted cash to start tracking the drawer.</p>}
    {drawer?.low_change && (
      <p className="cash-drawer-warning" role="alert">
        <strong>Cash drawer is low on change.</strong>{' '}
        {dollars.format(drawer.balance_cents / 100)} recorded. Minimum {dollars.format(drawer.threshold_cents / 100)}.
      </p>
    )}
    <fieldset className="staff-tools-fieldset" disabled={busy}>
      <section className="staff-transaction" aria-labelledby="staff-transaction-heading">
        <h2 id="staff-transaction-heading">Current student transaction</h2>
        {!cart.length && <p>The student cart is empty. Add products in Student view first.</p>}
        <ul>{cart.map((item) => <li key={cartKey(item)}>
          <span>{item.name}{item.size ? ` (${item.size}, ${item.color})` : ''} — quantity {item.quantity}</span>
          <button type="button" aria-label={`Staff remove ${item.name}`} onClick={() => { setRemoval(item); setBusy(true); }}>Remove item</button>
        </li>)}</ul>
        <button type="button" onClick={onStudent}>Open Student view</button>
      </section>
      <section className="manager-form-panel" aria-label="Staff price change">
        {status === 'error' && <p role="alert">{error}</p>}
        <PriceChangeForm catalog={catalog} status={status} onSaved={onSaved} onBusyChange={setBusy} />
      </section>
    </fieldset>
    {removal && <StaffRemovalDialog item={removal} onCancel={close} onApproved={() => {
      dispatch({ type: 'remove', key: cartKey(removal) }); close();
    }} />}
  </>;
}
