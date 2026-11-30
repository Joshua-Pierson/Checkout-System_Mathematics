import { useRef, useState } from 'react';
import { useStaffAuth } from '../StaffAuth.jsx';
export default function StaffLogin({ onBusyChange, portal = 'staff' } = {}) {
  const title = portal === 'manager' ? 'Manager' : 'Staff';
  const { login } = useStaffAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const pending = useRef(false);
  async function submit(event) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const id = String(data.get('staff_id') || '').trim();
    const pin = String(data.get('pin') || '');
    if (!id || !pin.trim()) { setMessage(`Enter your ${title.toLowerCase()} ID and PIN.`); return; }
    pending.current = true; setBusy(true); onBusyChange?.(true); setMessage(`Checking ${title.toLowerCase()} credentials...`);
    try { await login(id, pin, portal); }
    catch (error) { setMessage(error.message); }
    finally {
      form.elements.namedItem('pin').value = '';
      pending.current = false; setBusy(false); onBusyChange?.(false);
    }
  }
  return <section className="staff-login-panel" aria-label={`${title} login`}>
    <h2>{title} login</h2>
    <p>{portal === 'manager' ? 'Sign in with a manager account to manage the catalog, course bundles, and discounts.' : 'Sign in with a staff account to change prices with a reason and remove items with an audit record. Manager accounts can also use staff tools.'} You’ll be signed out when this page is refreshed.</p>
    <form onSubmit={submit} autoComplete="off">
      <fieldset disabled={busy}>
        <label>{title} ID<input name="staff_id" type="text" autoComplete="off" required /></label>
        <label>{title} PIN<input name="pin" type="password" autoComplete="off" required /></label>
        <button type="submit">{busy ? 'Signing in...' : 'Sign in'}</button>
      </fieldset>
    </form>
    <p role="status" aria-live="polite">{message}</p>
  </section>;
}
