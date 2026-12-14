import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

// GET /api/agent-portal/buyers/:buyerId - ownership check includes
// historical Void/Cancelled-only links, so a void-only buyer linked to
// this agent still opens here; purchaseTotal/isCompletedBuyer are
// Active-invoices-only, computed server-side and displayed as-is.
export default function AgentBuyerDetail() {
  const { t } = useAuth();
  const { buyerId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true);
    setError('');
    agentPortalApi
      .buyer(buyerId)
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [buyerId]);

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{data.buyer.businessName || data.buyer.name}</h1>
        <Link className="btn btn-secondary" to="/agent/buyers">{t('agentPortal.buyerDetail.backToBuyers')}</Link>
      </div>

      <div className="card form-grid" style={{ marginBottom: 20 }}>
        <div><strong>{t('agentPortal.buyerDetail.buyerIdLabel')}</strong> {data.buyer.buyerId}</div>
        <div><strong>{t('agentPortal.labels.phone')}</strong> {data.buyer.phone || '-'}</div>
        <div><strong>{t('agentPortal.labels.email')}</strong> {data.buyer.email || '-'}</div>
        <div><strong>{t('agentPortal.labels.gstin')}</strong> {data.buyer.gstin || '-'}</div>
        <div style={{ gridColumn: '1 / -1' }}><strong>{t('agentPortal.labels.address')}</strong> {data.buyer.address || '-'}</div>
      </div>

      <div className="stat-cards" style={{ marginBottom: 20 }}>
        <div className="stat-card">
          <div className="label">{t('common.status')}</div>
          <div className="value">
            <span className={`badge badge-${data.isCompletedBuyer ? 'green' : 'grey'}`}>
              {data.isCompletedBuyer ? t('agentPortal.buyerDetail.completedBuyer') : t('agentPortal.buyerDetail.historicalOnly')}
            </span>
          </div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.buyerDetail.purchaseTotalActiveLabel')}</div>
          <div className="value">{formatCurrency(data.purchaseTotal)}</div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.col.linkedInvoices')}</div>
          <div className="value">{data.invoices.length}</div>
        </div>
      </div>

      <h3>{t('agentPortal.buyerDetail.invoiceHistory')}</h3>
      {data.invoices.length === 0 ? (
        <EmptyState message={t('agentPortal.buyerDetail.noInvoices')} />
      ) : (
        <table className="data-table">
          <thead>
            <tr><th>{t('agentPortal.col.invoiceNumber')}</th><th>{t('agentPortal.col.date')}</th><th>{t('agentPortal.col.item')}</th><th>{t('agentPortal.col.amount')}</th><th>{t('common.status')}</th><th>{t('agentPortal.col.commission')}</th></tr>
          </thead>
          <tbody>
            {data.invoices.map((inv) => (
              <tr key={inv.invoiceNumber}>
                <td>{inv.invoiceNumber}</td>
                <td>{formatDate(inv.invoiceDate)}</td>
                <td>{inv.item?.itemId} {inv.item?.name ? `- ${inv.item.name}` : ''}</td>
                <td>{formatCurrency(inv.grandTotal)}</td>
                <td><StatusBadge status={inv.status} /></td>
                <td><StatusBadge status={inv.commissionStatus} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
