import { useEffect, useEffectEvent, useState } from 'react';
import { useStaffAuth } from '../StaffAuth.jsx';
import { cartKey } from '../utils/apparel.js';
import PriceChangeForm from './manager/PriceChangeForm.jsx';
import CashDrawerSettings from './manager/CashDrawerSettings.jsx';
import StaffRemovalDialog from './StaffRemovalDialog.jsx';
import StaffDiscountForm from './StaffDiscountForm.jsx';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export default function StaffWorkspace({ catalog, status, error, cart, dispatch, onSaved, onStudent, drawerRefresh }) {
  const { canOverride, staff, getCashDrawer } = useStaffAuth();
  const [busy, setBusy] = useState(false);
  const [removal, setRemoval] = useState(null);
  const [drawer, setDrawer] = useState(null);
  const [drawerError, setDrawerError] = useState('');
  const [editingDrawer, setEditingDrawer] = useState(false);
  const loadDrawer = useEffectEvent(signal => getCashDrawer(signal));

  useEffect(() => {
    if (!canOverride) return;
    const controller = new AbortController();
    let timer;
    async function refresh() {
      try {
        const latest = await loadDrawer(controller.signal);
        if (controller.signal.aborted) return;
        setDrawer(current => current && current.version > latest.version ? current : latest);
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
    <section className="staff-cash-drawer" aria-labelledby="staff-cash-drawer-heading">
      <h2 id="staff-cash-drawer-heading">Cash Drawer</h2>
      {drawer ? (
        <dl className="staff-cash-drawer-amounts">
          <div>
            <dt>Recorded drawer balance</dt>
            <dd>{drawer.balance_cents === null ? 'Count needed' : dollars.format(drawer.balance_cents / 100)}</dd>
          </div>
          <div>
            <dt>Low-change minimum</dt>
            <dd>{dollars.format(drawer.threshold_cents / 100)}</dd>
          </div>
        </dl>
      ) : !drawerError && <p role="status">Loading cash drawer…</p>}
      {drawerError && <p role="status">Drawer status could not be refreshed. {drawerError}</p>}
      {drawer?.balance_cents === null && <p>Enter a cash count in drawer settings to start tracking.</p>}
      {drawer?.low_change && <p className="cash-drawer-warning" role="alert"><strong>Cash drawer is low on change.</strong></p>}
      <button className="staff-cash-drawer-edit" type="button" aria-expanded={editingDrawer}
        aria-controls="staff-cash-drawer-settings" onClick={() => setEditingDrawer(value => !value)}>
        {editingDrawer ? 'Close drawer settings' : 'Edit drawer settings'}
      </button>
      <div id="staff-cash-drawer-settings" hidden={!editingDrawer}>
        {editingDrawer && <CashDrawerSettings embedded onSaved={latest => {
          setDrawer(current => current && current.version > latest.version ? current : latest);
          setDrawerError('');
        }} />}
      </div>
    </section>
    <fieldset className="staff-tools-fieldset" disabled={busy}>
      <section className="staff-transaction" aria-labelledby="staff-transaction-heading">
        <h2 id="staff-transaction-heading">Current student transaction</h2>
        {!cart.length && <p>The student cart is empty. Add products in Student view first.</p>}
        <ul>{cart.map((item) => {
          const discountType = item.discount_type || item.sale_discount_type;
          const discountValue = item.discount_type ? item.discount_value : item.sale_discount_value;
          const originalLineCents = item.priceCents * item.quantity;
          const discountCents = discountType === 'percent'
            ? Math.min(originalLineCents, Math.round(originalLineCents * Number(discountValue || 0) / 100))
            : discountType === 'dollar'
              ? Math.min(originalLineCents, Math.round(Number(discountValue || 0) * 100))
              : 0;
          const adjustedLineCents = Math.max(0, originalLineCents - discountCents);
          const adjustedUnitCents = item.quantity ? Math.round(adjustedLineCents / item.quantity) : item.priceCents;
          const adjustmentLabel = discountType === 'percent'
            ? `${Number(discountValue)}% off`
            : discountType === 'dollar'
              ? `${dollars.format(Number(discountValue || 0))} off`
              : '';
          return <li key={cartKey(item)}>
            <div className="staff-transaction-item">
              <strong>{item.name}{item.size ? ` (${item.size}, ${item.color})` : ''}</strong>
              <span className="staff-transaction-meta">Quantity {item.quantity}</span>
              <div className="staff-transaction-prices">
                {discountCents > 0
                  ? <><span className="staff-original-price">Original <del>{dollars.format(item.priceCents / 100)} each</del></span>
                     <span className="staff-adjusted-price">New price <strong>{dollars.format(adjustedUnitCents / 100)} each</strong></span></>
                  : <span>{dollars.format(item.priceCents / 100)} each</span>}
              </div>
              {discountCents > 0 && <span className="staff-transaction-adjustment">{item.discount_type ? 'Staff-approved adjustment' : 'Item sale'}: {adjustmentLabel} — {dollars.format(discountCents / 100)} saved</span>}
            </div>
            <button type="button" aria-label={`Staff remove ${item.name}`} onClick={() => { setRemoval(item); setBusy(true); }}>Remove item</button>
          </li>;
        })}</ul>
        <button type="button" onClick={onStudent}>Open Student view</button>
      </section>
      <section className="manager-form-panel" aria-label="Staff-approved item adjustment">
        <StaffDiscountForm cart={cart} dispatch={dispatch} />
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
