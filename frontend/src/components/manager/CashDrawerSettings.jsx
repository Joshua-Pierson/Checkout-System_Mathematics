import { useState } from 'react';

export default function CashDrawerSettings() {
  const [threshold, setThreshold] = useState(25);

  return (
    <>
      <h2>Cash Drawer Settings</h2>

      <p>
        Set the minimum amount of change that should remain in the cash drawer.
      </p>

      <label htmlFor="threshold">
        Low Change Threshold ($)
      </label>

      <br />

      <input
        id="threshold"
        type="number"
        min="0"
        value={threshold}
        onChange={(e) => setThreshold(Number(e.target.value))}
      />

      <p>
        Staff will receive a warning when the cash drawer falls below this amount.
      </p>
    </>
  );
}