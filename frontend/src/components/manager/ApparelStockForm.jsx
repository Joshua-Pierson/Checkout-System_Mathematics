import { useRef, useState } from 'react';
import { useStaffAuth } from '../../StaffAuth.jsx';
import { isApparel } from '../../utils/apparel.js';

export default function ApparelStockForm({ catalog, status, error, onInventoryRefresh, onBusyChange }) {
  const { saveVariantStock } = useStaffAuth();
  const [itemCode, setItemCode] = useState('');
  const [variantChoice, setVariantChoice] = useState('');
  const [feedback, setFeedback] = useState(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const apparel = catalog.filter(isApparel);
  const item = apparel.find((product) => String(product.code) === itemCode);
  const variant = item?.variants.find((entry) => String(entry.variant_id) === variantChoice);
  const adding = variantChoice === 'new';

  async function submit(event) {
    event.preventDefault();
    if (saving.current || status !== 'ready' || !item || (!adding && !variant)) return;
    const form = event.currentTarget;
    const values = new FormData(form);
    const size = variant?.size ?? values.get('size').trim();
    const color = variant?.color ?? values.get('color').trim();
    const quantity = Number(values.get('quantity'));
    if (!size || !color) {
      setFeedback({ error: true, text: 'Enter a size and color.' });
      return;
    }

    saving.current = true;
    setBusy(true);
    onBusyChange(true);
    setFeedback(null);
    try {
      const result = await saveVariantStock(item.code, {
        size, color, stock_quantity: quantity, expected_stock: variant?.stock ?? null,
      });
      setFeedback({ text: `Saved ${item.name}, ${color} / ${size}. Quantity ${quantity}. Total stock ${result.stock_quantity}.` });
      if (adding) setVariantChoice('');
      onInventoryRefresh();
    } catch (saveError) {
      setFeedback({ error: true, text: saveError.message });
      if (saveError.status === 409) onInventoryRefresh();
    } finally {
      saving.current = false;
      setBusy(false);
      onBusyChange(false);
    }
  }

  return <>
    <h2>Manage Apparel Stock</h2>
    <p>Enter the total quantity you have on hand for the selected size and color.</p>
    {status === 'loading' && <p role="status">Loading apparel inventory…</p>}
    {status === 'error' && <button type="button" onClick={onInventoryRefresh}>Retry loading inventory</button>}
    {status === 'error' && <p role="alert">{error}</p>}
    {status === 'ready' && !apparel.length && <p>No apparel items found. Add an item in the apparel category first.</p>}
    {apparel.length > 0 && <form className="apparel-stock-form" onSubmit={submit}>
      <fieldset disabled={busy || status !== 'ready'}>
        <div>
          <label htmlFor="apparel-stock-item">Apparel item</label>
          <select id="apparel-stock-item" value={itemCode} onChange={(event) => {
            setItemCode(event.target.value);
            setVariantChoice('');
            setFeedback(null);
          }}>
            <option value="">Select an item</option>
            {apparel.map((product) => <option key={product.code} value={product.code}>{product.name} (#{product.code})</option>)}
          </select>
        </div>
        {item && <div>
          <label htmlFor="apparel-stock-variant">Size and color</label>
          <select id="apparel-stock-variant" value={variantChoice} onChange={(event) => {
            setVariantChoice(event.target.value);
            setFeedback(null);
          }}>
            <option value="">Select a size and color</option>
            {item.variants.map((entry) => <option key={entry.variant_id} value={entry.variant_id}>
              {entry.color} / {entry.size} ({entry.stock} in stock)
            </option>)}
            <option value="new">Add a size and color</option>
          </select>
        </div>}
        {item && adding && <>
          <label>Size<input name="size" maxLength={10} required /></label>
          <label>Color<input name="color" maxLength={30} required /></label>
        </>}
        {item && (variant || adding) && <>
          <label>
            Quantity on hand
            <input key={variant ? `${variant.variant_id}:${variant.stock}` : 'new'} name="quantity" type="number"
              min={0} max={2147483647} step={1} defaultValue={variant?.stock ?? ''} required />
          </label>
          <button type="submit">{busy ? 'Saving…' : 'Save quantity'}</button>
        </>}
      </fieldset>
    </form>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </>;
}
