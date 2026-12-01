import { useState } from 'react';
import { useStaffAuth } from '../StaffAuth.jsx';
import { cartKey } from '../utils/apparel.js';
import PriceChangeForm from './manager/PriceChangeForm.jsx';
import StaffRemovalDialog from './StaffRemovalDialog.jsx';

export default function StaffWorkspace({ catalog, status, error, cart, dispatch, onSaved, onStudent }) {
  const { canOverride } = useStaffAuth();
  const [busy, setBusy] = useState(false);
  const [removal, setRemoval] = useState(null);

  const drawerBalance = 30;
  const threshold = 25;
  const lowChange = drawerBalance < threshold;
  if (!canOverride) return <p role="alert">Staff login is required to use staff tools.</p>;
  const close = () => { setRemoval(null); setBusy(false); };
  return <>
    <p className="eyebrow">STAFF WORKSPACE</p>
    <h1 id="staff-heading">Staff tools</h1>
    <p>Approve price changes with a reason and remove items from the current student transaction. Each action is checked and recorded by the backend.</p>
    {lowChange && (
  <div role="alert">
    Warning: Cash drawer is low on change.
    Current balance: ${drawerBalance}
    {' '}| Minimum required: ${threshold}
  </div>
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
