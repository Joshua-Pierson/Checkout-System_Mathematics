import { useState } from 'react';
import { useStaffAuth } from '../StaffAuth.jsx';
import { cartKey } from '../utils/apparel.js';

export default function StaffDiscountForm({ cart, dispatch }) {
  const { authorizeDiscountOverride } = useStaffAuth();
  const [key, setKey] = useState('');
  const [type, setType] = useState('percent');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');

  async function submit(event) {
    event.preventDefault();
    const item = cart.find((entry) => cartKey(entry) === key);
    if (!item) { setMessage('Choose a cart line.'); return; }
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) { setMessage('Enter a valid discount amount.'); return; }
    if (type === 'percent' && amount > 100) { setMessage('Percent-off cannot exceed 100%.'); return; }
    const lineCost = (item.priceCents / 100) * item.quantity;
    if (type === 'dollar' && amount > lineCost) { setMessage(`Dollar-off cannot exceed the line cost of $${lineCost.toFixed(2)}.`); return; }
    try {
      const result = await authorizeDiscountOverride({
        item_id: Number(item.code),
        discount_type: type,
        discount_value: amount,
        quantity: item.quantity,
        reason,
      });
      dispatch({
        type: 'set-discount', key,
        discount_type: result.discount_type,
        discount_value: result.discount_value,
        staff_id: result.staff_id, pin: result.pin,
      });
      setMessage(`Staff-approved adjustment applied by ${result.authorized_by}.`);
    } catch (error) {
      setMessage(error.message);
    }
  }

  return <section aria-labelledby="staff-adjustment-heading">
    <h2 id="staff-adjustment-heading">Staff-approved item adjustment</h2>
    <form onSubmit={submit}>
      <label htmlFor="judgment-item">Cart item</label>
      <select id="judgment-item" value={key} required onChange={(event) => setKey(event.target.value)}>
        <option value="">Choose cart line</option>
        {cart.map((item) => <option key={cartKey(item)} value={cartKey(item)}>{item.name}</option>)}
      </select>
      <label htmlFor="judgment-type">Discount type</label>
      <select id="judgment-type" value={type} onChange={(event) => setType(event.target.value)}>
        <option value="percent">Percent off</option>
        <option value="dollar">Dollar amount off</option>
      </select>
      <label htmlFor="judgment-value">Amount</label>
      <input id="judgment-value" type="number" min="0" max={(() => {
        const item = cart.find((entry) => cartKey(entry) === key);
        return type === 'percent' ? '100' : item ? ((item.priceCents / 100) * item.quantity).toFixed(2) : '';
      })()} step="0.01" value={value}
        onChange={(event) => setValue(event.target.value)} required />
      <label htmlFor="judgment-reason">Reason</label>
      <textarea id="judgment-reason" rows="3" value={reason}
        onChange={(event) => setReason(event.target.value)} required />
      <button type="submit">Apply staff-approved adjustment</button>
    </form>
    <p role="status">{message}</p>
  </section>;
}
