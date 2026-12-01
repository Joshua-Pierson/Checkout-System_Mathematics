import { useRef, useState } from 'react';
import { useStaffAuth } from '../StaffAuth.jsx';
import StaffLogin from './StaffLogin.jsx';
import { voucherAttempt, clearVoucherAttempt, hasPendingVoucherAttempt, pendingVoucherQuote } from '../utils/voucherAttempt.js';
import { aggregateCart, cartKey } from '../utils/apparel.js';
import { discountLabel } from '../utils/discounts.js';
import { checkout, checkoutCard } from '../api.js';
import { money, linePricing } from '../utils/cart.js';

export default function CheckoutReceipt({ cart, totalsReady, busy, setBusy, studentId, employeeId = '', expectedTotal, onRefreshTotals, onNewTransaction, onPaymentComplete }) {
  const { staff, approveVoucher, completeVoucherPayment } = useStaffAuth();
  const [loginBusy, setLoginBusy] = useState(false);
  const [secondMethod, setSecondMethod] = useState('');
  const [secondCash, setSecondCash] = useState('');
  const [secondCard, setSecondCard] = useState('');
  const [result, setResult] = useState(null);
  const [message, setMessage] = useState('');
  const [pendingVoucher, setPendingVoucher] = useState(() => hasPendingVoucherAttempt());
  const [method, setMethod] = useState(() => hasPendingVoucherAttempt() ? 'voucher' : 'cash');
  const [voucherCode, setVoucherCode] = useState('');
  const [approval, setApproval] = useState(null);
  const submitting = useRef(false);
  const [cash, setCash] = useState('');
  const [card, setCard] = useState('');

  const voucherSelected = method === 'voucher';
  const currentApproval = totalsReady && approval?.approved_by === staff?.staff_id
    && approval?.total_due === Number(expectedTotal) ? approval : null;
  const voucherReady = Boolean(staff && !loginBusy && voucherCode.trim() && studentId?.trim());
  const showSplit = currentApproval?.remaining_due > 0 || (pendingVoucher && !currentApproval);
  const paymentReady = !busy && !result && cart.length > 0 && (totalsReady || (voucherSelected && pendingVoucher));
  const splitReady = secondMethod === 'cash' ? secondCash !== '' && Number.isFinite(Number(secondCash)) && Number(secondCash) >= 0
    : secondMethod === 'card' ? Boolean(secondCard.trim()) : pendingVoucher && !currentApproval;
  const canSubmit = paymentReady && (voucherSelected
    ? voucherReady && Boolean(currentApproval || pendingVoucher) && (!showSplit || splitReady)
    : !pendingVoucher && Boolean(method === 'cash' ? cash : card));
  const canApprove = paymentReady && totalsReady && voucherReady && !pendingVoucher;

  function resetApproval() {
    setApproval(null);
    setSecondMethod('');
    setSecondCash('');
    setSecondCard('');
  }

  async function approve() {
    if (!canApprove || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setMessage('Checking voucher...');
    resetApproval();
    try {
      setApproval(await approveVoucher(cart, voucherCode, studentId, employeeId, expectedTotal));
      setMessage('Voucher approved.');
    } catch (error) {
      if (error.code === 'PRICE_CHANGED') onRefreshTotals?.();
      setMessage(error.message);
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  async function submit() {
    if (!canSubmit || submitting.current) return;
    submitting.current = true;
    let requestSubmitted = false;
    
    setBusy(true); 
    setMessage('Verifying payment and depleting stock...'); 
    setResult(null);
    
    try {
      let response;
      if (voucherSelected) {
        let secondPayment = null;
        if (showSplit && secondMethod === 'cash') secondPayment = { method: 'cash', cash_tendered: Number(secondCash) };
        if (showSplit && secondMethod === 'card') secondPayment = { method: 'card', card_number: secondCard.trim() };
        const quote = currentApproval && { total: currentApproval.total_due, voucherAmount: currentApproval.voucher_amount };
        const requestId = await voucherAttempt({
          cart: aggregateCart(cart), voucher_code: voucherCode.trim(), student_id: studentId.trim(),
          employee_id: employeeId.trim(), staff_id: staff.staff_id, second_payment: secondPayment, quote,
        });
        const savedQuote = pendingVoucherQuote();
        setPendingVoucher(true);
        requestSubmitted = true;
        response = await completeVoucherPayment(
          cart, voucherCode, studentId, employeeId, requestId,
          savedQuote?.total ?? (totalsReady ? expectedTotal : undefined), secondPayment, savedQuote?.voucherAmount,
        );
      } else {
        response = method === 'cash' ? await checkout(cart, cash, studentId, employeeId) : await checkoutCard(cart, card, studentId, employeeId);
      }
      setResult({ ...response, items: cart.map((item) => ({ ...item })) });
      if (voucherSelected) {
        const cleared = clearVoucherAttempt();
        setPendingVoucher(!cleared);
        setMessage(cleared ? 'Voucher payment complete. Balance and inventory updated.' : 'Payment complete. Browser payment record could not be cleared; close this tab before starting another sale.');
      } else setMessage('Transaction complete. Inventory updated.');
      setCash('');
      setCard('');
      setVoucherCode('');
      resetApproval();
      onPaymentComplete?.();
    } catch (error) {
      if (voucherSelected && !requestSubmitted) setPendingVoucher(hasPendingVoucherAttempt());
      if (voucherSelected && requestSubmitted && error.code && error.status >= 400 && error.status < 500
        && !(pendingVoucher && error.code === 'STAFF_APPROVAL_REQUIRED')) {
        setPendingVoucher(!clearVoucherAttempt());
      }
      if (error.code === 'PRICE_CHANGED' || error.code === 'VOUCHER_AMOUNT_CHANGED') resetApproval();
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
    resetApproval();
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
          <input id="voucher-code" type="password" value={voucherCode} onChange={(event) => {
            setVoucherCode(event.target.value);
            resetApproval();
            setMessage('');
          }} autoComplete="off" disabled={!paymentReady} />
          {!studentId?.trim() && <p>Enter the Student ID assigned to this voucher above.</p>}
          {!result && (staff ? <p>Signed in as {staff.name || staff.staff_id}.</p> : <StaffLogin onBusyChange={setLoginBusy} />)}
          {currentApproval && !result && <p aria-live="polite">
            Voucher covers <strong>${currentApproval.voucher_amount.toFixed(2)}</strong>. Remaining due <strong>${currentApproval.remaining_due.toFixed(2)}</strong>.
          </p>}
          {showSplit && !result && <>
            <label htmlFor="voucher-second-method">Pay remaining amount with</label>
            <select id="voucher-second-method" value={secondMethod} onChange={(event) => setSecondMethod(event.target.value)} disabled={!paymentReady}>
              <option value="">{pendingVoucher && !currentApproval ? 'Voucher only' : 'Choose cash or card'}</option>
              <option value="cash">Cash</option>
              <option value="card">Card</option>
            </select>
            {secondMethod === 'cash' && <>
              <label htmlFor="voucher-cash">Cash tendered for remaining amount ($)</label>
              <input id="voucher-cash" type="number" min="0" step="0.01" value={secondCash} onChange={(event) => setSecondCash(event.target.value)} disabled={!paymentReady} />
            </>}
            {secondMethod === 'card' && <>
              <label htmlFor="voucher-card">Card number for remaining amount (Test: 4242 4242 4242 4242)</label>
              <input id="voucher-card" type="text" inputMode="numeric" autoComplete="off" value={secondCard} onChange={(event) => setSecondCard(event.target.value)} disabled={!paymentReady} />
            </>}
          </>}
        </div>
      )}
    </div>

    {voucherSelected && !pendingVoucher && !result && !currentApproval &&
      <button className="checkout-button" type="button" disabled={!canApprove} onClick={approve}>Approve Voucher</button>}
    {(!voucherSelected || currentApproval || pendingVoucher) && !result &&
      <button className="checkout-button" type="button" disabled={!canSubmit} onClick={submit}>
        {pendingVoucher ? 'Retry Voucher Payment' : voucherSelected ? 'Complete Payment' : method === 'cash' ? 'Process Cash Payment' : 'Process Card Payment'} <span aria-hidden="true">→</span>
      </button>}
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
        <p>Each size and color is tracked separately in inventory and included on the receipt.</p>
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
