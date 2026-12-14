import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { buyerApi, buyerAdvanceLedgerApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { formatCurrency, formatDate, formatDateTime } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

// Matches the backend's own canManage gate for these endpoints
// (routes/buyerAdvanceLedgerRoutes.js: authorize(ROLES.ADMIN, ROLES.ACCOUNTS)).
// This only controls whether the button is shown - the backend independently
// re-enforces the same restriction regardless of what the frontend does.
const ADVANCE_REFUND_ROLES = ['Admin', 'Accounts'];

export default function BuyerProfile() {
  const { id } = useParams();
  const { user, t } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const [advance, setAdvance] = useState(null);
  const [advanceLoading, setAdvanceLoading] = useState(true);
  const [advanceError, setAdvanceError] = useState('');

  const [refundForm, setRefundForm] = useState(null); // { originInvoice, amount, notes } while the refund form is open
  const [refundConfirm, setRefundConfirm] = useState(null); // same shape, while the confirm step is shown
  const [refundError, setRefundError] = useState('');
  const [refunding, setRefunding] = useState(false);

  function load() {
    setLoading(true);
    buyerApi
      .get(id)
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  function loadAdvance() {
    setAdvanceLoading(true);
    buyerAdvanceLedgerApi
      .list(id)
      .then((res) => setAdvance(res.data.data))
      .catch((err) => setAdvanceError(apiErrorMessage(err)))
      .finally(() => setAdvanceLoading(false));
  }
  useEffect(loadAdvance, [id]);

  const canRefund = ADVANCE_REFUND_ROLES.includes(user?.role);

  // Distinct invoices that actually appear in this buyer's ledger, used only
  // to populate the "Original Invoice" dropdown in the refund form - the
  // invoice list itself comes straight from the already-fetched entries,
  // nothing is invented or fetched separately.
  const invoiceOptions = advance
    ? [...new Map(advance.entries.map((e) => [e.originInvoice?._id, e.originInvoice])).values()].filter(Boolean)
    : [];

  function proceedToRefundConfirm() {
    setRefundError('');
    if (!isWholeRupee(refundForm.amount)) {
      setRefundError(t('common.wholeRupeeError', { field: t('buyers.profile.amount') }));
      return;
    }
    setRefundConfirm(refundForm);
  }

  async function submitRefund() {
    if (refunding) return; // prevents a duplicate submit while the request is in flight
    setRefundError('');
    setRefunding(true);
    try {
      await buyerAdvanceLedgerApi.refund(id, {
        originInvoice: refundConfirm.originInvoice,
        amount: Number(refundConfirm.amount),
        notes: refundConfirm.notes,
      });
      setRefundConfirm(null);
      setRefundForm(null);
      loadAdvance();
    } catch (err) {
      setRefundError(apiErrorMessage(err));
      setRefundConfirm(null);
    } finally {
      setRefunding(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;
  const { buyer, enquiries } = data;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{buyer.businessName || buyer.name}</h1>
      </div>
      <div className="card form-grid" style={{ marginBottom: 20 }}>
        <div><strong>{t('buyers.profile.buyerId')}</strong> {buyer.buyerId}</div>
        <div><strong>{t('buyers.profile.phone')}</strong> {buyer.phone}</div>
        <div><strong>{t('buyers.profile.email')}</strong> {buyer.email || '-'}</div>
        <div><strong>{t('buyers.profile.gstin')}</strong> {buyer.gstin || '-'}</div>
        <div style={{ gridColumn: '1 / -1' }}><strong>{t('buyers.profile.address')}</strong> {buyer.address || '-'}</div>
      </div>

      <div className="page-header" style={{ marginTop: 0 }}>
        <h3 style={{ margin: 0 }}>{t('buyers.profile.advanceHeading')}</h3>
        {canRefund && advance && advance.advanceBalance > 0 && (
          <button className="btn btn-secondary btn-sm" onClick={() => setRefundForm({ originInvoice: '', amount: '', notes: '' })}>
            {t('buyers.profile.refundAdvance')}
          </button>
        )}
      </div>
      {advanceLoading ? (
        <LoadingState />
      ) : advanceError ? (
        <ErrorState message={advanceError} onRetry={loadAdvance} />
      ) : (
        <>
          <div className="card" style={{ marginBottom: 16 }}>
            <strong>{t('buyers.profile.currentBalance')}</strong> {formatCurrency(advance.advanceBalance)}
          </div>
          {advance.entries.length === 0 ? (
            <EmptyState message={t('buyers.profile.advanceEmpty')} />
          ) : (
            <table className="data-table" style={{ marginBottom: 20 }}>
              <thead>
                <tr><th>{t('buyers.profile.colDate')}</th><th>{t('buyers.profile.colType')}</th><th>{t('common.reason')}</th><th>{t('buyers.profile.amount')}</th><th>{t('buyers.profile.balanceAfter')}</th><th>{t('buyers.profile.originalInvoice')}</th><th>{t('buyers.profile.notes')}</th></tr>
              </thead>
              <tbody>
                {advance.entries.map((e) => (
                  <tr key={e._id}>
                    <td>{formatDateTime(e.createdAt)}</td>
                    <td><StatusBadge status={e.type} /></td>
                    <td>{e.reason}</td>
                    <td>{formatCurrency(e.amount)}</td>
                    <td>{formatCurrency(e.balanceAfter)}</td>
                    <td>{e.originInvoice?.invoiceNumber || '-'}</td>
                    <td>{e.notes || '-'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </>
      )}

      <h3>{t('buyers.profile.enquiriesHeading')}</h3>
      {enquiries.length === 0 ? (
        <p style={{ color: 'var(--color-text-muted)' }}>{t('buyers.profile.enquiriesEmpty')}</p>
      ) : (
        <table className="data-table">
          <thead><tr><th>{t('buyers.profile.product')}</th><th>{t('buyers.profile.expectedPrice')}</th><th>{t('common.status')}</th><th>{t('buyers.profile.latestOffer')}</th><th></th></tr></thead>
          <tbody>
            {enquiries.map((e) => {
              const last = e.negotiationHistory[e.negotiationHistory.length - 1];
              return (
                <tr key={e._id}>
                  <td>
                    {e.item ? (
                      <Link to={`/inventory/${e.item._id}`}>{e.item.itemId} - {e.item.name}</Link>
                    ) : (
                      <>{e.productName}{e.productId ? ` [${e.productId}]` : ''}</>
                    )}
                  </td>
                  <td>{e.expectedPrice != null ? formatCurrency(e.expectedPrice) : '-'}</td>
                  <td><StatusBadge status={e.status} /></td>
                  <td>{last ? `${formatCurrency(last.proposedPrice)} (${formatDate(last.at)})` : '-'}</td>
                  <td><Link className="btn btn-sm btn-secondary" to={`/buyer-inquiries/${e._id}`}>{t('buyers.profile.view')}</Link></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}

      {refundForm && (
        <Modal title={t('buyers.profile.refundModalTitle')} onClose={() => setRefundForm(null)}>
          {refundError && <p className="form-error">{refundError}</p>}
          <div className="form-field">
            <label>{t('buyers.profile.originalInvoice')} <span className="required">*</span></label>
            <select value={refundForm.originInvoice} onChange={(e) => setRefundForm((f) => ({ ...f, originInvoice: e.target.value }))}>
              <option value="">{t('buyers.profile.selectInvoicePlaceholder')}</option>
              {invoiceOptions.map((inv) => (
                <option key={inv._id} value={inv._id}>{inv.invoiceNumber}</option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label>{t('buyers.profile.amount')} <span className="required">*</span></label>
            {/* Bug fix: min=0.01 with step=1 made the browser's native step
                grid {0.01, 1.01, 2.01, ...}, which a whole-Rupee amount (the
                only kind accepted - see proceedToRefundConfirm's own
                isWholeRupee check) could never land on. min=1 fixes the grid
                without loosening any limit. */}
            <input type="number" min="1" step="1" value={refundForm.amount} onChange={(e) => setRefundForm((f) => ({ ...f, amount: e.target.value }))} />
          </div>
          <div className="form-field">
            <label>{t('buyers.profile.notes')}</label>
            <textarea rows={2} value={refundForm.notes} onChange={(e) => setRefundForm((f) => ({ ...f, notes: e.target.value }))} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button type="button" className="btn btn-secondary" onClick={() => setRefundForm(null)}>{t('common.cancel')}</button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={!refundForm.originInvoice || !refundForm.amount}
              onClick={proceedToRefundConfirm}
            >
              {t('buyers.profile.continue')}
            </button>
          </div>
        </Modal>
      )}

      {refundConfirm && (
        <ConfirmDialog
          title={t('buyers.profile.confirmRefundTitle')}
          message={
            <>
              <div>{t('buyers.profile.refundPrefix')} <strong>{formatCurrency(Number(refundConfirm.amount))}</strong> {t('buyers.profile.toLabel')} <strong>{buyer.businessName || buyer.name}</strong></div>
              <div>{t('buyers.profile.againstInvoice')} <strong>{invoiceOptions.find((i) => i._id === refundConfirm.originInvoice)?.invoiceNumber}</strong></div>
            </>
          }
          confirmLabel={refunding ? t('buyers.profile.processing') : t('buyers.profile.confirmRefundLabel')}
          onConfirm={submitRefund}
          onCancel={() => setRefundConfirm(null)}
        />
      )}
    </div>
  );
}
