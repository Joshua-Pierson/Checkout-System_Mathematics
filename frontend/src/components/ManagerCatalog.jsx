import { useStaffAuth } from '../StaffAuth.jsx';
import DiscountEligibility from './manager/DiscountEligibility.jsx';
import { useState } from 'react';
import CatalogForm from './manager/CatalogForm.jsx';

import BundleForm from './manager/BundleForm.jsx';
import CatalogList from './manager/CatalogList.jsx';
import PriceChangeForm from './manager/PriceChangeForm.jsx';
import DiscountRules from './manager/DiscountRules.jsx';
import ApparelStockForm from './manager/ApparelStockForm.jsx';
import CashDrawerSettings from './manager/CashDrawerSettings.jsx';
import DailySalesReport from './manager/DailySalesReport.jsx';
import ItemSaleForm from './manager/ItemSaleForm.jsx';

const actions = [
  { value: 'add', label: 'Add to Catalog' },
  { value: 'edit', label: 'Edit Catalog' },
  { value: 'apparel', label: 'Manage Apparel Stock' },
  { value: 'price', label: 'Change Item Price' },
  { value: 'sale', label: 'Item Sale' },
  { value: 'remove', label: 'Remove From Catalog' },
  { value: 'bundles', label: 'Manage Multi-Buy Bundles' },
  { value: 'cashDrawer', label: 'Cash Drawer Settings' },
  { value: 'dailySales', label: 'Daily Sales Report' },
];

export default function ManagerCatalog({ onStudent, onSaved, onDiscountsSaved, onInventoryRefresh, catalog, status, error }) {
  const [action, setAction] = useState('add');
  const [saving, setSaving] = useState(false);
  const { isManager } = useStaffAuth();
  if (!isManager) return <p role="alert">Manager login is required to use these tools.</p>;
  return <>
    <p className="eyebrow">MANAGER WORKSPACE</p>
    <h1 id="manager-heading">Catalog Management</h1>
    <p>Manage catalog items and create named course supply kits.</p>
    <DiscountRules disabled={saving} onBusyChange={setSaving} onSaved={onDiscountsSaved} />
    <DiscountEligibility disabled={saving} onBusyChange={setSaving} onSaved={onDiscountsSaved}
      renderCatalog={(eligibility) => <CatalogList catalog={catalog} status={status} error={error} eligibility={eligibility} />} />
    <div className="manager-actions" role="group" aria-label="Catalog action">
      {actions.map((entry) => <button key={entry.value} type="button"
        aria-pressed={action === entry.value} disabled={saving}
        onClick={() => setAction(entry.value)}>{entry.label}</button>)}
    </div>
<div className="manager-form-panel">
  {action === 'price' ? (
    <PriceChangeForm
      key={action}
      catalog={catalog}
      status={status}
      onSaved={onSaved}
      onBusyChange={setSaving}
    />
  ) : action === 'sale' ? (
    <ItemSaleForm
      catalog={catalog}
      status={status}
      onSaved={onSaved}
      onBusyChange={setSaving}
    />
  ) : action === 'bundles' ? (
    <BundleForm
      catalog={catalog}
      status={status}
      error={error}
      onBusyChange={setSaving}
    />
  ) : action === 'apparel' ? (
    <ApparelStockForm
      catalog={catalog}
      status={status}
      error={error}
      onInventoryRefresh={onInventoryRefresh}
      onBusyChange={setSaving}
    />
  ) : action === 'cashDrawer' ? (
    <CashDrawerSettings />
  ) : action === 'dailySales' ? (
    <DailySalesReport />
  ) : (
    <CatalogForm
      key={action}
      action={action}
      onSaved={onSaved}
      embedded
      onBusyChange={setSaving}
    />
  )}
</div>
    <button className="manager-student-return" type="button" disabled={saving} onClick={onStudent}>Back to Student View</button>
  </>;
}
