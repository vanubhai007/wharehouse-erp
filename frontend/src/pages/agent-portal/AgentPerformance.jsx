import { useEffect, useState } from 'react';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import { formatCurrency } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

// GET /api/agent-portal/performance?from&to - every figure here is
// returned pre-calculated by the backend; this page only displays them.
// Pending/Paid/Reversed commission are rendered as three separate values
// and three separate chart series - never netted into one number. No
// Customer Conversion metric exists in the response, so none is shown.
export default function AgentPerformance() {
  const { t } = useAuth();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  function load() {
    setLoading(true);
    setError('');
    agentPortalApi
      .performance({ from: dateFrom || undefined, to: dateTo || undefined })
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [dateFrom, dateTo]);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.performance.title')}</h1>
      </div>

      <div className="toolbar">
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
          {t('agentPortal.performance.from')} <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
        </label>
        <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
          {t('agentPortal.performance.to')} <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
        </label>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <LoadingState />
      ) : !data ? null : (
        <>
          <div className="stat-cards" style={{ marginBottom: 24 }}>
            <div className="stat-card">
              <div className="label">{t('agentPortal.performance.totalBuyers')}</div>
              <div className="value">{data.totalBuyers}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('agentPortal.performance.newBuyersThisMonth')}</div>
              <div className="value">{data.newBuyersThisMonth}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('agentPortal.performance.qualifyingSales')}</div>
              <div className="value">{data.qualifyingSalesCount}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('agentPortal.performance.totalInvoices')}</div>
              <div className="value">{data.totalInvoices}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('agentPortal.performance.averageInvoiceValue')}</div>
              <div className="value">{formatCurrency(data.averageInvoiceValue)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('agentPortal.performance.purchaseTotal')}</div>
              <div className="value">{formatCurrency(data.purchaseTotal)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('agentPortal.performance.pendingCommission')}</div>
              <div className="value">{formatCurrency(data.pendingCommission)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('agentPortal.performance.paidCommission')}</div>
              <div className="value">{formatCurrency(data.paidCommission)}</div>
            </div>
            <div className="stat-card">
              <div className="label">{t('agentPortal.performance.reversedCommission')}</div>
              <div className="value">{formatCurrency(data.reversedCommission)}</div>
            </div>
          </div>

          <div className="form-grid">
            <div className="card">
              <h3>{t('agentPortal.performance.salesTrend')}</h3>
              {data.salesTrend.length === 0 ? (
                <EmptyState message={t('agentPortal.performance.noSales')} />
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={data.salesTrend} margin={{ left: -20 }}>
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }} stroke="var(--color-border)" />
                    <YAxis allowDecimals={false} tick={{ fill: 'var(--color-text-muted)' }} stroke="var(--color-border)" />
                    <Tooltip contentStyle={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius)' }} labelStyle={{ color: 'var(--color-text)' }} itemStyle={{ color: 'var(--color-text)' }} />
                    <Bar dataKey="count" name="Qualifying sales" fill="#1a73e8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
            <div className="card">
              <h3>{t('agentPortal.performance.commissionTrend')}</h3>
              {data.commissionTrend.length === 0 ? (
                <EmptyState message={t('agentPortal.performance.noCommission')} />
              ) : (
                <ResponsiveContainer width="100%" height={260}>
                  <BarChart data={data.commissionTrend} margin={{ left: -20 }}>
                    <XAxis dataKey="month" tick={{ fontSize: 11, fill: 'var(--color-text-muted)' }} stroke="var(--color-border)" />
                    <YAxis allowDecimals={false} tick={{ fill: 'var(--color-text-muted)' }} stroke="var(--color-border)" />
                    <Tooltip formatter={(v) => formatCurrency(v)} contentStyle={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius)' }} labelStyle={{ color: 'var(--color-text)' }} itemStyle={{ color: 'var(--color-text)' }} />
                    <Legend wrapperStyle={{ color: 'var(--color-text)' }} />
                    <Bar dataKey="pending" name="Pending" fill="#b7791f" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="paid" name="Paid" fill="#1b8a5a" radius={[4, 4, 0, 0]} />
                    <Bar dataKey="reversed" name="Reversed" fill="#c62828" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
