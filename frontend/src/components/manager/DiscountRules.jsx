import { useEffect, useRef, useState } from 'react';
import { fetchDiscountRules, updateDiscountRule } from '../../api.js';
import { DISCOUNT_PROFILES, discountRuleChanged, saveDiscountRules, validateDiscountRule } from '../../utils/discountRules.js';

function parseRules(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('The backend returned invalid discount rules.');
  }
  return Object.fromEntries(DISCOUNT_PROFILES.map(({ id }) => {
    try { return [id, validateDiscountRule(data[id])]; }
    catch { throw new Error(`The backend returned an invalid ${id} discount rule.`); }
  }));
}

export default function DiscountRules({ onBusyChange, onSaved, disabled = false }) {
  const [original, setOriginal] = useState(null);
  const [drafts, setDrafts] = useState(null);
  const [status, setStatus] = useState('loading');
  const [reload, setReload] = useState(0);
  const [message, setMessage] = useState('Loading discount rules...');
  const [failures, setFailures] = useState([]);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    setStatus('loading');
    setMessage('Loading discount rules...');
    fetchDiscountRules(controller.signal).then((data) => {
      if (controller.signal.aborted) return;
      const rules = parseRules(data);
      setOriginal(rules);
      setDrafts(Object.fromEntries(Object.entries(rules).map(([id, rule]) => [id, { ...rule }])));
      setStatus('ready');
      setMessage('');
      setFailures([]);
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setStatus('error');
        setMessage(error.message);
      }
    });
    return () => controller.abort();
  }, [reload]);

  const dirty = status === 'ready' && DISCOUNT_PROFILES.some(({ id }) =>
    discountRuleChanged(drafts[id], original[id]));

  function change(id, field, value) {
    setDrafts((rules) => ({ ...rules, [id]: { ...rules[id], [field]: value } }));
    setMessage('Unsaved changes. Save discount rules to apply them.');
    setFailures([]);
  }

  async function save(event) {
    event.preventDefault();
    if (!dirty || saving.current) return;
    saving.current = true;
    setBusy(true);
    onBusyChange?.(true);
    setMessage('Saving discount rules...');
    setFailures([]);
    try {
      const result = await saveDiscountRules(original, drafts, updateDiscountRule);
      if (result.saved.length) {
        setOriginal((rules) => ({
          ...rules,
          ...Object.fromEntries(result.saved.map(({ id, rule }) => [id, rule])),
        }));
        onSaved?.();
      }
      setFailures(result.failed);
      setMessage(result.failed.length
        ? `${result.saved.length} discount rules saved. ${result.failed.length} could not be saved; their edits remain available to retry.`
        : `Discount rules saved for ${result.saved.length} ${result.saved.length === 1 ? 'profile' : 'profiles'}.`);
    } catch (error) {
      setMessage(error.message);
    } finally {
      saving.current = false;
      setBusy(false);
      onBusyChange?.(false);
    }
  }

  const formDisabled = busy || disabled || status !== 'ready';
  return <section className="discount-rules" aria-labelledby="discount-rules-heading">
    <h2 id="discount-rules-heading">Percent-off and dollar-off discounts</h2>
    <p>Set the discount offered to eligible students and employees. Dollar-off discounts apply to the eligible subtotal and cannot exceed it.</p>
    {status === 'error' ? (
      <>
        <p role="status" aria-live="polite">{message}</p>
        <button type="button" disabled={disabled} onClick={() => setReload((value) => value + 1)}>Retry loading discount rules</button>
      </>
    ) : (
      <form className="discount-rules-form" onSubmit={save}>
        <fieldset disabled={formDisabled}>
          {DISCOUNT_PROFILES.map(({ id, label }) => {
            const rule = drafts?.[id];
            return <div className="discount-rule" key={id}>
              <h3>{label} discount</h3>
              <label htmlFor={`${id}-discount-type`}>Discount type</label>
              <select id={`${id}-discount-type`} value={rule?.type || 'percent'}
                onChange={(event) => change(id, 'type', event.target.value)}>
                <option value="percent">Percent off</option>
                <option value="dollar">Dollar off</option>
              </select>
              <label htmlFor={`${id}-discount-value`}>
                {rule?.type === 'dollar' ? 'Amount off ($)' : 'Percent off (%)'}
              </label>
              <input id={`${id}-discount-value`} type="number" min="0"
                max={rule?.type === 'percent' ? '100' : '99999999.99'}
                step="0.01" required value={rule?.value ?? ''}
                onChange={(event) => change(id, 'value', event.target.value)} />
            </div>;
          })}
        </fieldset>
        <p role="status" aria-live="polite">{message}</p>
        {status === 'ready' && <div className="eligibility-actions">
          <button type="submit" disabled={!dirty || formDisabled}>{busy ? 'Saving...' : 'Save discount rules'}</button>
          <button type="button" disabled={!dirty || formDisabled} onClick={() => {
            setDrafts(Object.fromEntries(Object.entries(original).map(([id, rule]) => [id, { ...rule }])));
            setFailures([]);
            setMessage('Unsaved discount changes discarded.');
          }}>Discard changes</button>
        </div>}
      </form>
    )}
    {failures.length > 0 && <ul role="alert">{failures.map((failure) =>
      <li key={failure.id}>{failure.id}: {failure.message}</li>)}</ul>}
  </section>;
}
