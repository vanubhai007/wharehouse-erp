import { useEffect, useState } from 'react';
import { useParams, Link } from 'react-router-dom';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import { formatCurrency } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

// GET /api/agent-portal/owners/:ownerId - the backend verifies ownership
// (this agent must have an item assigned from this owner) before
// returning anything; a 404 here means the id isn't this agent's owner at
// all, which ErrorState already renders safely without any extra handling.
export default function AgentOwnerDetail() {
  const { t } = useAuth();
  const { ownerId } = useParams();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true);
    setError('');
    agentPortalApi
      .owner(ownerId)
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [ownerId]);

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{data.owner.businessName || data.owner.name}</h1>
        <Link className="btn btn-secondary" to="/agent/owners">{t('agentPortal.ownerDetail.backToOwners')}</Link>
      </div>

      <div className="card form-grid" style={{ marginBottom: 20 }}>
        <div><strong>{t('agentPortal.ownerDetail.ownerIdLabel')}</strong> {data.owner.customerId}</div>
        <div><strong>{t('agentPortal.ownerDetail.typeLabel')}</strong> {data.owner.customerType || '-'}</div>
        <div><strong>{t('agentPortal.labels.phone')}</strong> {data.owner.phone || '-'}</div>
        <div><strong>{t('agentPortal.labels.email')}</strong> {data.owner.email || '-'}</div>
        <div style={{ gridColumn: '1 / -1' }}><strong>{t('agentPortal.labels.address')}</strong> {data.owner.address || '-'}</div>
      </div>

      <div className="stat-cards" style={{ marginBottom: 20 }}>
        <div className="stat-card">
          <div className="label">{t('agentPortal.assignedItems')}</div>
          <div className="value">{data.items.length}</div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.assignedGoodsValue')}</div>
          <div className="value">{formatCurrency(data.assignedGoodsValue)}</div>
        </div>
      </div>

      <h3>{t('agentPortal.assignedItems')}</h3>
      {data.items.length === 0 ? (
        <EmptyState message={t('agentPortal.ownerDetail.noItems')} />
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th>{t('agentPortal.col.itemId')}</th><th>{t('agentPortal.col.name')}</th><th>{t('agentPortal.col.quantity')}</th><th>{t('agentPortal.col.mrp')}</th><th>{t('agentPortal.col.hrMartPrice')}</th>
              <th>{t('common.status')}</th><th>{t('agentPortal.col.value')}</th><th>{t('agentPortal.col.commissionStatus')}</th>
            </tr>
          </thead>
          <tbody>
            {data.items.map((i) => (
              <tr key={i.itemId}>
                <td>{i.itemId}</td>
                <td>{i.name}</td>
                <td>{i.quantity}</td>
                <td>{formatCurrency(i.mrp)}</td>
                <td>{formatCurrency(i.hrMartPrice)}</td>
                <td><StatusBadge status={i.status} /></td>
                <td>{formatCurrency(i.value)}</td>
                <td>{i.commissionStatus ? <StatusBadge status={i.commissionStatus} /> : '-'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
