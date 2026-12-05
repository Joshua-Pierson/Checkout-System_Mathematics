import { useEffect, useState } from 'react';
import { fetchDatabaseSnapshot } from '../api.js';

export default function DatabaseViewer() {
  const [snapshot, setSnapshot] = useState({ inventory: [], audit: [], status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    let timer;

    async function refresh() {
      try {
        const data = await fetchDatabaseSnapshot(controller.signal);
        if (!controller.signal.aborted) setSnapshot({ ...data, status: 'ready' });
      } catch (error) {
        if (!controller.signal.aborted) setSnapshot((current) => ({ ...current, status: 'error', error: error.message }));
      }
      timer = setTimeout(refresh, 3000);
    }

    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  return <section className="database-viewer" aria-labelledby="database-heading">
    <p className="eyebrow">LIVE DATABASE VIEW</p>
    <h1 id="database-heading">Database activity</h1>
    <p className="database-viewer-note">Read-only view of inventory prices and staff audit activity. Updates automatically every 3 seconds.</p>
    {snapshot.status === 'error' && <p role="alert">{snapshot.error}</p>}

    <section className="database-panel" aria-labelledby="inventory-table-heading">
      <h2 id="inventory-table-heading">Inventory</h2>
      <div className="database-table-scroll">
        <table>
          <thead><tr><th>Item ID</th><th>Name</th><th>Category</th><th>Price</th><th>Stock</th></tr></thead>
          <tbody>{snapshot.inventory.map((item) => <tr key={item.item_id}>
            <td>{item.item_id}</td><td>{item.name}</td><td>{item.category}</td>
            <td>${Number(item.unit_price).toFixed(2)}</td><td>{item.stock_quantity}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>

    <section className="database-panel" aria-labelledby="audit-table-heading">
      <h2 id="audit-table-heading">Recent staff activity</h2>
      <div className="database-table-scroll">
        <table>
          <thead><tr><th>Time</th><th>Staff</th><th>Action</th><th>Item</th><th>Original</th><th>New</th><th>Details</th></tr></thead>
          <tbody>{snapshot.audit.map((entry) => <tr key={entry.log_id}>
            <td>{entry.created_at}</td><td>{entry.staff_id}</td><td>{entry.action_type}</td><td>{entry.item_id}</td>
            <td>{entry.original_price != null ? `$${Number(entry.original_price).toFixed(2)}` : '-'}</td>
            <td>{entry.new_price != null ? `$${Number(entry.new_price).toFixed(2)}` : '-'}</td>
            <td>{entry.details || '-'}</td>
          </tr>)}</tbody>
        </table>
      </div>
    </section>
  </section>;
}
