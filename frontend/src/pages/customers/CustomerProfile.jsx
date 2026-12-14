import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { customerApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import { formatCurrency, formatDate } from '../../utils/format';
import { safeUrl } from '../../utils/safeUrl';
import { useAuth } from '../../context/AuthContext';
import OwnerRentTab from './OwnerRentTab';

const TABS = ['Overview', 'Inventory', 'Expenses', 'Invoices', 'Settlements', 'SpaceRent', 'Documents'];

export default function CustomerProfile() {
  const { id } = useParams();
  const { t, can } = useAuth();
  // Bug fix: every GET/POST under /owner-rent/* is gated by the dynamic
  // authorizeModule('ownerRent', ...) permission matrix (deny-by-default -
  // see routes/ownerRentRoutes.js), but the SpaceRent tab itself was shown
  // to every role unconditionally, so a role without ownerRent.view saw an
  // inline permission error inside the tab instead of the tab simply being
  // absent.
  const canViewOwnerRent = can('ownerRent', 'view');
  const visibleTabs = TABS.filter((tabName) => tabName !== 'SpaceRent' || canViewOwnerRent);
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('Overview');

  const TAB_LABELS = {
    Overview: t('customers.profile.tabOverview'),
    Inventory: t('customers.profile.tabInventory'),
    Expenses: t('customers.profile.tabExpenses'),
    Invoices: t('customers.profile.tabInvoices'),
    Settlements: t('customers.profile.tabSettlements'),
    SpaceRent: t('customers.profile.tabSpaceRent'),
    Documents: t('customers.profile.tabDocuments'),
  };

  function load() {
    setLoading(true);
    customerApi
      .profile(id)
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }

  useEffect(load, [id]);

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  const { customer, items, expenses, invoices, settlements, summary } = data;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{customer.businessName || customer.name}</h1>
          <p style={{ color: 'var(--color-text-muted)' }}>
            {customer.customerId} · {customer.customerType} · <StatusBadge status={customer.isActive ? 'Active' : 'Inactive'} />
            {' '}· {t('customers.profile.created')} {formatDate(customer.createdAt)}
          </p>
        </div>
      </div>

      <div className="stat-cards" style={{ marginBottom: 16 }}>
        <div className="stat-card"><div className="label">{t('customers.profile.statTotalItems')}</div><div className="value">{summary.totalItems}</div></div>
        <div className="stat-card"><div className="label">{t('customers.profile.statTotalExpenses')}</div><div className="value">{formatCurrency(summary.totalExpenses)}</div></div>
        <div className="stat-card"><div className="label">{t('customers.profile.statTotalInvoiced')}</div><div className="value">{formatCurrency(summary.totalInvoiced)}</div></div>
        <div className="stat-card"><div className="label">{t('customers.profile.statSettledPayout')}</div><div className="value">{formatCurrency(summary.totalSettled)}</div></div>
        <div className="stat-card"><div className="label">{t('customers.profile.statPendingPayout')}</div><div className="value">{formatCurrency(summary.totalPendingSettlement)}</div></div>
      </div>

      <div className="tabs">
        {visibleTabs.map((tabName) => (
          <button key={tabName} className={`tab-btn ${tab === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>
            {TAB_LABELS[tabName]}
          </button>
        ))}
      </div>

      {tab === 'Overview' && (
        <div className="card form-grid">
          <div><strong>{t('customers.profile.phone')}</strong> {customer.phone}</div>
          <div><strong>{t('customers.profile.email')}</strong> {customer.email || '-'}</div>
          <div><strong>{t('customers.profile.gstin')}</strong> {customer.gstin || '-'}</div>
          <div><strong>{t('customers.profile.contactPerson')}</strong> {customer.contactPerson || '-'}</div>
          <div><strong>{t('customers.form.salesAgent')}</strong> {customer.salesAgent?.name || '-'}</div>
          <div><strong>{t('customers.profile.createdDate')}</strong> {formatDate(customer.createdAt)}</div>
          <div style={{ gridColumn: '1 / -1' }}><strong>{t('customers.profile.address')}</strong> {customer.address || '-'}</div>
          <div><strong>{t('customers.profile.agreementNo')}</strong> {customer.agreement?.number || '-'}</div>
          <div><strong>{t('customers.profile.agreementPeriod')}</strong> {formatDate(customer.agreement?.startDate)} - {formatDate(customer.agreement?.endDate)}</div>
          <div style={{ gridColumn: '1 / -1' }}><strong>{t('customers.profile.notes')}</strong> {customer.notes || '-'}</div>
        </div>
      )}

      {tab === 'Inventory' && (
        <table className="data-table">
          <thead><tr><th>{t('customers.profile.colItemId')}</th><th>{t('customers.profile.colItemName')}</th><th>{t('common.status')}</th><th>{t('customers.profile.colPurchaseCost')}</th><th>{t('customers.profile.colEstResale')}</th></tr></thead>
          <tbody>
            {items.map((i) => (
              <tr key={i._id}>
                <td><Link to={`/inventory/${i._id}`}>{i.itemId}</Link></td>
                <td>{i.name}</td>
                <td><StatusBadge status={i.status} /></td>
                <td>{formatCurrency(i.purchaseCost)}</td>
                <td>{formatCurrency(i.estimatedResaleValue)}</td>
              </tr>
            ))}
            {items.length === 0 && <tr><td colSpan={5}>{t('customers.profile.inventoryEmpty')}</td></tr>}
          </tbody>
        </table>
      )}

      {tab === 'Expenses' && (
        <table className="data-table">
          <thead><tr><th>{t('customers.profile.colDate')}</th><th>{t('customers.profile.colItem')}</th><th>{t('customers.profile.colCategory')}</th><th>{t('customers.profile.colAmount')}</th><th>{t('customers.profile.colPaymentStatus')}</th></tr></thead>
          <tbody>
            {expenses.map((e) => (
              <tr key={e._id}>
                <td>{formatDate(e.date)}</td>
                <td>{e.item?.itemId || '-'}</td>
                <td>{e.category}</td>
                <td>{formatCurrency(e.amount)}</td>
                <td><StatusBadge status={e.paymentStatus} /></td>
              </tr>
            ))}
            {expenses.length === 0 && <tr><td colSpan={5}>{t('customers.profile.expensesEmpty')}</td></tr>}
          </tbody>
        </table>
      )}

      {tab === 'Invoices' && (
        <table className="data-table">
          <thead><tr><th>{t('customers.profile.colInvoiceNumber')}</th><th>{t('customers.profile.colDate')}</th><th>{t('customers.profile.colGrandTotal')}</th><th>{t('common.status')}</th></tr></thead>
          <tbody>
            {invoices.map((inv) => (
              <tr key={inv._id}>
                <td><Link to={`/invoices/${inv._id}`}>{inv.invoiceNumber}</Link></td>
                <td>{formatDate(inv.invoiceDate)}</td>
                <td>{formatCurrency(inv.grandTotal)}</td>
                <td><StatusBadge status={inv.paymentStatus} /></td>
              </tr>
            ))}
            {invoices.length === 0 && <tr><td colSpan={4}>{t('customers.profile.invoicesEmpty')}</td></tr>}
          </tbody>
        </table>
      )}

      {tab === 'Settlements' && (
        <table className="data-table">
          <thead><tr><th>{t('customers.profile.colItem')}</th><th>{t('customers.profile.colSalePrice')}</th><th>{t('customers.profile.colCommission')}</th><th>{t('customers.profile.colOwnerPayable')}</th><th>{t('common.status')}</th></tr></thead>
          <tbody>
            {settlements.map((s) => (
              <tr key={s._id}>
                <td>{s.item?.itemId}</td>
                <td>{formatCurrency(s.salePrice)}</td>
                <td>{formatCurrency(s.commissionAmount)}</td>
                <td>{formatCurrency(s.ownerPayable)}</td>
                <td><StatusBadge status={s.status} /></td>
              </tr>
            ))}
            {settlements.length === 0 && <tr><td colSpan={5}>{t('customers.profile.settlementsEmpty')}</td></tr>}
          </tbody>
        </table>
      )}

      {tab === 'SpaceRent' && (
        <OwnerRentTab ownerId={customer._id} owner={customer} onOwnerRefreshed={load} />
      )}

      {tab === 'Documents' && (
        <div className="thumb-gallery">
          {[...customer.documents, ...customer.photos].map((f) => {
            const href = safeUrl(f.url);
            return href ? (
              <a key={f._id} href={href} target="_blank" rel="noreferrer" className="thumb">
                <img src={href} alt={f.originalName} onError={(e) => (e.target.style.display = 'none')} />
              </a>
            ) : (
              <div key={f._id} className="thumb">{t('customers.profile.unavailableFile')}</div>
            );
          })}
          {customer.documents.length + customer.photos.length === 0 && <p>{t('customers.profile.documentsEmpty')}</p>}
        </div>
      )}
    </div>
  );
}
