import { useEffect, useState } from 'react';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import { formatCurrency } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

// Everything here comes from one call to GET /api/agent-portal/dashboard,
// which is already scoped server-side to the logged-in agent's own data -
// this page never filters anything client-side, it only displays what the
// backend already decided this agent may see.
export default function AgentDashboard() {
  const { t } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true);
    agentPortalApi
      .dashboard()
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.welcome', { name: data.agent.name })}</h1>
      </div>

      <div className="card form-grid" style={{ marginBottom: 20 }}>
        <div><strong>{t('agentPortal.agentId')}</strong> {data.agent.agentId}</div>
        <div><strong>{t('agentPortal.commissionRate')}</strong> {data.agent.commissionPercent}%</div>
      </div>

      {/* Phase H: a dedicated section below the profile card above, not a
          line folded into it - the same Admin-configured number (Settings.
          customerSupportPhone, via this same dashboard call) for every
          Sales Agent. Rendered as a tel: link so a mobile browser offers
          tap-to-call; an empty number degrades to plain text, never a dead
          link. */}
      <div className="card" style={{ marginBottom: 20 }}>
        <h4 style={{ marginTop: 0 }}>{t('agentPortal.support.title')}</h4>
        {data.customerSupportPhone ? (
          <p style={{ margin: 0 }}>
            <a href={`tel:${data.customerSupportPhone.replace(/\s+/g, '')}`}>{data.customerSupportPhone}</a>
          </p>
        ) : (
          <p style={{ margin: 0, color: 'var(--color-text-muted)' }}>{t('agentPortal.notSetByAdmin')}</p>
        )}
      </div>

      <div className="stat-cards" style={{ marginBottom: 24 }}>
        <div className="stat-card">
          <div className="label">{t('agentPortal.myOwners')}</div>
          <div className="value">{data.customers.length}</div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.assignedItems')}</div>
          <div className="value">{data.assignedItems.length}</div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.assignedGoodsValue')}</div>
          <div className="value">{formatCurrency(data.totalAssignedGoodsValue)}</div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.soldGoodsValue')}</div>
          <div className="value">{formatCurrency(data.totalSoldGoodsValue)}</div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.pendingCommission')}</div>
          <div className="value">{formatCurrency(data.pendingEarnings)}</div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.paidCommission')}</div>
          <div className="value">{formatCurrency(data.paidEarnings)}</div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.reversedCommission')}</div>
          <div className="value">{formatCurrency(data.reversedEarnings)}</div>
        </div>
        <div className="stat-card">
          <div className="label">{t('agentPortal.outstandingRecovery')}</div>
          <div className="value">{formatCurrency(data.outstandingRecoveryAmount)}</div>
        </div>
      </div>

      <h3>{t('agentPortal.myOwners')}</h3>
      <p style={{ color: 'var(--color-text-muted)', marginTop: -8 }}>{t('agentPortal.ownersAssignedHint')}</p>
      {data.customers.length === 0 ? (
        <EmptyState message={t('agentPortal.noOwnersYet')} />
      ) : (
        <table className="data-table" style={{ marginBottom: 24 }}>
          <thead><tr><th>{t('agentPortal.col.ownerId')}</th><th>{t('agentPortal.col.name')}</th></tr></thead>
          <tbody>
            {data.customers.map((c) => (
              <tr key={c._id}><td>{c.customerId}</td><td>{c.businessName || c.name}</td></tr>
            ))}
          </tbody>
        </table>
      )}

      <h3>{t('agentPortal.myAssignedItems')}</h3>
      {data.assignedItems.length === 0 ? (
        <EmptyState message={t('agentPortal.noItemsYet')} />
      ) : (
        <table className="data-table">
          <thead><tr><th>{t('agentPortal.col.itemId')}</th><th>{t('agentPortal.col.name')}</th><th>{t('common.status')}</th><th>{t('agentPortal.col.owner')}</th><th>{t('agentPortal.col.value')}</th></tr></thead>
          <tbody>
            {data.assignedItems.map((i) => (
              <tr key={i.itemId}>
                <td>{i.itemId}</td>
                <td>{i.name}</td>
                <td><StatusBadge status={i.status} /></td>
                <td>{i.owner?.businessName || i.owner?.name || '-'}</td>
                <td>{formatCurrency(i.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
