import { useStaffAuth } from '../StaffAuth.jsx';
import StaffLogin from './StaffLogin.jsx';
import { voucherAttempt, clearVoucherAttempt, hasPendingVoucherAttempt } from '../utils/voucherAttempt.js';
import { useRef } from 'react';
import { aggregateCart, cartKey } from '../utils/apparel.js';
import { useState } from 'react';
import { discountLabel } from '../utils/discounts.js';
import { checkout, checkoutCard } from '../api.js';
import { money, linePricing } from '../utils/cart.js';

export default function CheckoutReceipt({ cart, totalsReady, busy, setBusy, studentId, employeeId = '', expectedTotal, onRefreshTotals, onNewTransaction }) {
  const { staff, approveVoucherPayment } = useStaffAuth();
  const [loginBusy, setLoginBusy] = useState(false);
  const [secondMethod, setSecondMethod] = useState('');
  const [secondCash, setSecondCash] = useState('');
  const [secondCard, setSecondCard] = useState('');
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState('');
  const [pendingVoucher, setPendingVoucher] = useState(() => hasPendingVoucherAttempt());
  const [method, setMethod] = useState(() => hasPendingVoucherAttempt() ? 'voucher' : 'cash');
  const [voucherCode, setVoucherCode] = useState('');
  const submitting = useRef(false);
  const [cash, setCash] = useState('');
  const [card, setCard] = useState('');

  async function submit() {
    if (!cart.length || !totalsReady || busy || result || submitting.current) return;
    if (pendingVoucher && method !== 'voucher') return;
    if (method === 'cash' && !cash) return;
    if (method === 'card' && !card) return;
    if (method === 'voucher' && (!voucherCode.trim() || !studentId?.trim())) { setMessage('Enter your student ID above and your voucher code.'); return; }
    if (method === 'voucher' && (!staff || loginBusy)) { setMessage('A staff member must sign in to approve the voucher payment.'); return; }
    if (method === 'voucher' && ((secondMethod === 'cash' && (!secondCash || !Number.isFinite(Number(secondCash)) || Number(secondCash) < 0)) || (secondMethod === 'card' && !secondCard.trim()))) { setMessage('Enter the cash tendered or card number for the remaining amount.'); return; }
    submitting.current = true;
    let requestSubmitted = false;
    
    setBusy(true); 
    setMessage('Verifying payment and depleting stock...'); 
    setResult(null);
    
    try {
      let response;
      if (method === 'voucher') {
        setPendingVoucher(true);
        const secondPayment = secondMethod === 'cash' ? { method: 'cash', cash_tendered: Number(secondCash) } : secondMethod === 'card' ? { method: 'card', card_number: secondCard.trim() } : null;
        const requestId = await voucherAttempt({ cart: aggregateCart(cart), voucher_code: voucherCode.trim(), student_id: studentId.trim(), employee_id: employeeId.trim(), staff_id: staff.staff_id, second_payment: secondPayment });
        requestSubmitted = true;
        response = await approveVoucherPayment(cart, voucherCode, studentId, employeeId, requestId, expectedTotal, secondPayment);
      } else {
        response = method === 'cash' ? await checkout(cart, cash, studentId, employeeId) : await checkoutCard(cart, card, studentId, employeeId);
      }
      setResult({ ...response, items: cart.map((item) => ({ ...item })) });
      if (method === 'voucher') {
        const cleared = clearVoucherAttempt();
        setPendingVoucher(!cleared);
        setMessage(cleared ? 'Voucher payment complete. Balance and inventory updated.' : 'Payment complete. Browser payment record could not be cleared; close this tab before starting another sale.');
      } else setMessage('Transaction complete. Inventory updated.');
      setCash('');
      setCard('');
      setVoucherCode('');
      setSecondCash('');
      setSecondCard('');
    } catch (error) {
      if (method === 'voucher' && !requestSubmitted) setPendingVoucher(hasPendingVoucherAttempt());
      if (method === 'voucher' && error.status >= 400 && error.status < 500) { setPendingVoucher(!clearVoucherAttempt()); }
      if (error.code === 'PRICE_CHANGED') onRefreshTotals?.();
      setMessage(error.message); 
    } finally { 
      submitting.current = false;
      setBusy(false); 
    }
  }

  function cancel() {
    if (result || pendingVoucher) return; 
    setResult(null); 
    setMessage('Transaction canceled. Your cart is unchanged.'); 
    setCash(''); 
    setCard('');
    setVoucherCode('');
    setSecondCash('');
    setSecondCard('');
    setSecondMethod('');
  }

  return <>
    <h3 className="sr-only">Checkout</h3>
    
    <div style={{ margin: '20px 24px' }}>
      <div className="payment-method-options" style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginBottom: '15px' }}>
        <label>
          <input type="radio" value="cash" checked={method === 'cash'} onChange={() => setMethod('cash')} disabled={busy || Boolean(result) || pendingVoucher} /> Cash
        </label>
        <label>
          <input type="radio" value="card" checked={method === 'card'} onChange={() => setMethod('card')} disabled={busy || Boolean(result) || pendingVoucher} /> Card
        </label>
        <label><input type="radio" value="voucher" checked={method === 'voucher'} onChange={() => setMethod('voucher')} disabled={busy || Boolean(result)} /> Financial Aid Voucher</label>
      </div>
      {pendingVoucher && !result && <p role="status">A voucher payment is awaiting confirmation. Keep the same cart, student ID, voucher code, approving staff member, and split payment details, then retry to confirm its result before switching payment methods.</p>}

      {method === 'cash' ? (
        <div>
          <label htmlFor="cash-tendered" style={{ display: 'block', marginBottom: '8px', fontSize: '12px', fontWeight: '700', color: '#3d5547' }}>
            Cash Tendered ($)
          </label>
          <input id="cash-tendered" type="number" min="0" step="0.01" value={cash} onChange={(e) => setCash(e.target.value)} disabled={busy || !cart.length || !totalsReady} placeholder="0.00" />
        </div>
      ) : method === 'card' ? (
        <div>
          <label htmlFor="card-number" style={{ display: 'block', marginBottom: '8px', fontSize: '12px', fontWeight: '700', color: '#3d5547' }}>
            Card Number (Test: 4242 4242 4242 4242)
          </label>
          <input id="card-number" type="text" value={card} onChange={(e) => setCard(e.target.value)} disabled={busy || !cart.length || !totalsReady} placeholder="0000 0000 0000 0000" />
        </div>
      ) : (
        <div>
          <label htmlFor="voucher-code">Voucher code</label>
          <input id="voucher-code" type="password" value={voucherCode} onChange={(event) => setVoucherCode(event.target.value)} autoComplete="off" disabled={busy || Boolean(result) || !cart.length || !totalsReady} />
          <p>Enter the voucher code issued to you and its matching Student ID above. If its balance is too low, choose cash or card to pay the rest.</p>
          <label htmlFor="voucher-second-method">Pay remaining amount with</label>
          <select id="voucher-second-method" value={secondMethod} onChange={(event) => setSecondMethod(event.target.value)} disabled={busy || Boolean(result)}>
            <option value="">Voucher only</option><option value="cash">Cash</option><option value="card">Card</option>
          </select>
          {secondMethod === 'cash' && <><label htmlFor="voucher-cash">Cash tendered for remaining amount ($)</label><input id="voucher-cash" type="number" min="0" step="0.01" value={secondCash} onChange={(event) => setSecondCash(event.target.value)} disabled={busy || Boolean(result)} /></>}
          {secondMethod === 'card' && <><label htmlFor="voucher-card">Card number for remaining amount (Test: 4242 4242 4242 4242)</label><input id="voucher-card" type="text" autoComplete="off" value={secondCard} onChange={(event) => setSecondCard(event.target.value)} disabled={busy || Boolean(result)} /></>}
          <p>The backend calculates the voucher charge and remaining amount. Extra cash or card details are ignored when the voucher covers the total.</p>
          {staff ? <p>Voucher approval by {staff.name || staff.staff_id} ({staff.staff_id}). Processing payment records this approval.</p> : <StaffLogin onBusyChange={setLoginBusy} />}

        </div>
      )}
    </div>

    <button className="checkout-button" type="button" disabled={busy || Boolean(result) || !cart.length || !totalsReady || (method === 'cash' && !cash) || (method === 'card' && !card) || (method === 'voucher' && (!staff || loginBusy || !voucherCode.trim() || !studentId?.trim() || (secondMethod === 'cash' && !secondCash) || (secondMethod === 'card' && !secondCard.trim())))} onClick={submit}>
      Process {method === 'cash' ? 'Cash' : method === 'card' ? 'Card' : 'Voucher'} Payment <span aria-hidden="true">→</span>
    </button>
    <button className="cancel-checkout" type="button" disabled={busy || Boolean(result) || pendingVoucher || (!cash && !card && !voucherCode)} onClick={cancel}>
      Cancel Checkout
    </button>
    
    <p id="checkout-message" role="status" aria-live="polite">{message}</p>
    
    {result && onNewTransaction && <button type="button" className="cancel-checkout" disabled={busy || pendingVoucher} onClick={onNewTransaction}>Start new transaction</button>}
    {result?.payment_method === 'voucher' && <p>Voucher charged: ${Number(result.voucher_charged).toFixed(2)} · Remaining balance: ${Number(result.voucher_remaining).toFixed(2)}</p>}
    {result?.second_payment && <p>Remaining amount paid by {result.second_payment.method}: ${Number(result.second_payment.amount).toFixed(2)}{result.second_payment.method === 'cash' && ` · Change: $${Number(result.second_payment.change_due).toFixed(2)}`}</p>}
    <h3 className="receipt-heading">Receipt</h3>
    <div id="receipt-output">{result ? <>
      {result.items.some((item) => item.size) && <section aria-label="Apparel selections">
        <h4>Apparel selections</h4>
        <ul>{result.items.filter((item) => item.size).map((item) => <li key={cartKey(item)}>{item.name}: {item.size}, {item.color} × {item.quantity}</li>)}</ul>
        <p>Selections are shown here only. The backend receipt and inventory track the product’s combined quantity.</p>
      </section>}
      {result.receipt ? (
        <pre style={{ whiteSpace: 'pre-wrap', fontFamily: 'monospace', fontSize: '11px', background: '#f4f8f0', padding: '15px', borderRadius: '6px' }}>
          {result.receipt.receipt_text}
        </pre>
      ) : (
        <>
          <p><strong>Status:</strong> {result.status.toUpperCase()}</p>
          <ul>{result.items.map((item) => <li key={cartKey(item)}>{item.name} × {item.quantity}: {money(linePricing(item).totalCents)}{linePricing(item).savingsCents > 0 && ` (multi-buy savings ${money(linePricing(item).savingsCents)})`}</li>)}</ul>
          <p>Subtotal: ${Number(result.subtotal || 0).toFixed(2)}</p>
          {result.multi_buy_discount > 0 && <p>Multi-buy Discount: -${Number(result.multi_buy_discount).toFixed(2)}</p>}
          {result.discount > 0 && <p>{discountLabel(result.discount_type)}: -${Number(result.discount).toFixed(2)}</p>}
          <p>Total Due: ${Number(result.total_due).toFixed(2)}</p>
        </>
      )}
    </> : 'No receipt generated yet.'}</div>
  </>;
}