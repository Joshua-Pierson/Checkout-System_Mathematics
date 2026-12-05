import { useEffect, useState } from 'react';
import { useStaffAuth } from '../../StaffAuth.jsx';

export default function ItemSaleForm({ catalog, status, onSaved, onBusyChange }) {
  const { saveItemSale } = useStaffAuth();
  const [itemId, setItemId] = useState('');
  const [discountType, setDiscountType] = useState('percent');
  const [discountValue, setDiscountValue] = useState('');
  const [message, setMessage] = useState('');

  useEffect(() => {
    if (!itemId) return;
    const item = catalog.find((entry) => entry.code === itemId);
    setDiscountType(item?.sale_discount_type || 'percent');
    setDiscountValue(item?.sale_discount_value != null ? String(item.sale_discount_value) : '');
  }, [itemId, catalog]);

  async function submit(event) {
    event.preventDefault();
    if (!itemId) { setMessage('Choose an item.'); return; }
    const item = catalog.find((entry) => entry.code === itemId);
    const amount = Number(discountValue);
    if (!Number.isFinite(amount) || amount < 0) { setMessage('Enter a valid discount amount.'); return; }
    if (discountType === 'percent' && amount > 100) { setMessage('Percent-off cannot exceed 100%.'); return; }
    if (discountType === 'dollar' && item && amount > item.priceCents / 100) { setMessage('Dollar-off cannot exceed the item price.'); return; }
    onBusyChange?.(true);
    try {
      await saveItemSale(Number(itemId), { discount_type: discountType, discount_value: Number(discountValue) });
      setMessage('Item sale saved.');
      onSaved?.();
    } catch (error) {
      setMessage(error.message);
    } finally {
      onBusyChange?.(false);
    }
  }

  async function clearSale() {
    if (!itemId) { setMessage('Choose an item.'); return; }
    onBusyChange?.(true);
    try {
      await saveItemSale(Number(itemId), { discount_type: null, discount_value: null });
      setDiscountValue(''); setMessage('Item sale cleared.'); onSaved?.();
    } catch (error) { setMessage(error.message); }
    finally { onBusyChange?.(false); }
  }

  return <section>
    <h2>Item Sale</h2>
    <p>Mark an individual catalog item percent-off or dollar-off for all future checkouts.</p>
    <form onSubmit={submit}>
      <label htmlFor="sale-item">Catalog item</label>
      <select id="sale-item" value={itemId} required onChange={(event) => setItemId(event.target.value)}>
        <option value="">Choose item</option>
        {catalog.map((item) => <option key={item.code} value={item.code}>{item.name} ({item.code})</option>)}
      </select>
      <label htmlFor="sale-type">Discount type</label>
      <select id="sale-type" value={discountType} onChange={(event) => setDiscountType(event.target.value)}>
        <option value="percent">Percent off</option>
        <option value="dollar">Dollar amount off</option>
      </select>
      <label htmlFor="sale-value">Discount amount</label>
      <input id="sale-value" type="number" min="0" max={discountType === 'percent' ? '100' : (catalog.find((entry) => entry.code === itemId)?.priceCents / 100) || ''} step="0.01" value={discountValue}
        onChange={(event) => setDiscountValue(event.target.value)} required />
      <button type="submit" disabled={status !== 'ready'}>Save item sale</button>
      <button type="button" onClick={clearSale} disabled={!itemId || status !== 'ready'}>Clear item sale</button>
    </form>
    <p role="status">{message}</p>
  </section>;
}
