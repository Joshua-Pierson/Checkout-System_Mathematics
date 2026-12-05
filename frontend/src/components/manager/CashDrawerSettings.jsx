import { useEffect, useEffectEvent, useState } from 'react';
import { useStaffAuth } from '../../StaffAuth.jsx';

const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export default function CashDrawerSettings({ embedded = false, onSaved }) {
  const { staff, getCashDrawer, saveCashDrawer } = useStaffAuth();
  const [drawer, setDrawer] = useState(null);
  const [threshold, setThreshold] = useState('');
  const [countedCash, setCountedCash] = useState('');
  const [saving, setSaving] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const loadDrawer = useEffectEvent(signal => getCashDrawer(signal));

  useEffect(() => {
    const controller = new AbortController();
    loadDrawer(controller.signal).then(latest => {
      if (controller.signal.aborted) return;
      setDrawer(latest);
      setThreshold((latest.threshold_cents / 100).toFixed(2));
      setCountedCash('');
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    });
    return () => controller.abort();
  }, [staff, refresh]);

  async function save(event) {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const settings = { threshold, expected_version: drawer.version };
      if (countedCash !== '') settings.counted_cash = countedCash;
      const latest = await saveCashDrawer(settings);
      setDrawer(latest);
      setThreshold((latest.threshold_cents / 100).toFixed(2));
      setCountedCash('');
      setMessage('Cash drawer settings saved.');
      onSaved?.(latest);
    } catch (error) {
      setError(error.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="cash-drawer-settings" aria-labelledby="cash-drawer-heading">
      {embedded ? <h3 id="cash-drawer-heading">Cash Drawer Settings</h3>
        : <h2 id="cash-drawer-heading">Cash Drawer Settings</h2>}
      {!drawer && !error && <p role="status">Loading cash drawer settings…</p>}
      {drawer && (
        <form onSubmit={save}>
          {!embedded && <p>{drawer.balance_cents === null
            ? 'Count the cash in the drawer and enter the amount to start tracking.'
            : `Recorded drawer balance: ${dollars.format(drawer.balance_cents / 100)}`}</p>}
          <fieldset disabled={saving}>
            <label>
              Low change threshold ($)
              <input type="number" min="0" max="9999999.99" step="0.01" required
                value={threshold} onChange={event => setThreshold(event.target.value)} />
            </label>
            <label>
              Counted cash in drawer ($)
              <input type="number" min="0" max="9999999.99" step="0.01" aria-describedby="cash-count-help"
                value={countedCash} onChange={event => setCountedCash(event.target.value)} />
            </label>
            <small id="cash-count-help">Enter a new count after adding or removing cash. Leave blank to save only the threshold.</small>
            <button type="submit">{saving ? 'Saving…' : 'Save cash drawer settings'}</button>
          </fieldset>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
      {message && <p role="status">{message}</p>}
      {(drawer || error) && <button type="button" disabled={saving} onClick={() => {
        setDrawer(null);
        setError('');
        setMessage('');
        setRefresh(value => value + 1);
      }}>Reload drawer settings</button>}
    </section>
  );
}
