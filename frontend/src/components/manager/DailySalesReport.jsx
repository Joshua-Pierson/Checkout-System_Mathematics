import { useEffect, useEffectEvent, useState } from 'react';
import { useStaffAuth } from '../../StaffAuth.jsx';

const campusDate = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', year: 'numeric', month: '2-digit', day: '2-digit',
});
const dollars = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
const counts = new Intl.NumberFormat('en-US');

function todayAtCampus() {
  const parts = Object.fromEntries(campusDate.formatToParts().map(({ type, value }) => [type, value]));
  return `${parts.year}-${parts.month}-${parts.day}`;
}

export default function DailySalesReport() {
  const { getDailySalesReport } = useStaffAuth();
  const [date, setDate] = useState(todayAtCampus);
  const [refresh, setRefresh] = useState(0);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const loadReport = useEffectEvent((day, signal) => getDailySalesReport(day, signal));

  useEffect(() => {
    if (!date) return;
    const controller = new AbortController();
    const { signal } = controller;
    loadReport(date, signal).then(data => {
      if (!signal.aborted) setReport(data);
    }).catch(err => {
      if (!signal.aborted) setError(err.message);
    });
    return () => controller.abort();
  }, [date, refresh]);

  return (
    <section className="daily-sales-report" aria-labelledby="daily-sales-heading">
      <h2 id="daily-sales-heading">Daily Sales Report</h2>
      <div className="daily-sales-controls">
        <label>
          Report date (Central Time)
          <input type="date" value={date} onChange={event => {
            setReport(null);
            setError('');
            setDate(event.target.value);
          }} />
        </label>
        <button type="button" disabled={!date || (!report && !error)} onClick={() => {
          setReport(null);
          setError('');
          setRefresh(value => value + 1);
        }}>Refresh report</button>
      </div>
      {error && <p role="alert">{error}</p>}
      {!report && !error && <p role="status">{date ? 'Loading sales report…' : 'Select a report date.'}</p>}
      {report && (
        <>
          <dl className="daily-sales-summary">
            <div><dt>Total collected</dt><dd>{dollars.format(report.total_collected)}</dd></div>
            <div><dt>Completed sales</dt><dd>{counts.format(report.sale_count)}</dd></div>
          </dl>
          {report.sale_count === 0 && <p role="status">No completed sales for this date.</p>}
          {report.categories.length > 0 && (
            <>
              <h3 id="daily-sales-categories">Sales by category</h3>
              <p id="daily-sales-subtotal-note">Merchandise subtotals include multi-buy pricing and are shown before student or employee discounts and tax.</p>
              <div className="daily-sales-table">
                <table aria-labelledby="daily-sales-categories" aria-describedby="daily-sales-subtotal-note">
                  <thead><tr>
                    <th scope="col">Category</th>
                    <th scope="col">Units sold</th>
                    <th scope="col">Merchandise subtotal</th>
                  </tr></thead>
                  <tbody>
                    {report.categories.map(row => (
                      <tr key={row.category}>
                        <th scope="row">{row.category}</th>
                        <td>{counts.format(row.units_sold)}</td>
                        <td>{dollars.format(row.merchandise_subtotal)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}
    </section>
  );
}
