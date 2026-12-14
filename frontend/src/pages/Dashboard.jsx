import { useEffect, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { BarChart, Bar, PieChart, Pie, Cell, XAxis, YAxis, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import { dashboardApi } from '../api/endpoints';
import { apiErrorMessage } from '../api/client';
import { LoadingState, ErrorState } from '../components/common/States';
import { formatCurrency, formatDateTime, formatDate } from '../utils/format';
import { useAuth } from '../context/AuthContext';
import StatusBadge from '../components/common/StatusBadge';

const COLORS = ['#1a3d7c', '#2d5bb0', '#1a73e8', '#5b8def', '#8fb4f0', '#b7791f', '#1b8a5a', '#c62828'];

const CARD_DEFS = [
  { key: 'totalInventory', labelKey: 'dashboard.card.totalInventory', format: 'number' },
  { key: 'totalCustomers', labelKey: 'dashboard.card.totalCustomers', format: 'number' },
  { key: 'itemsReceived', labelKey: 'dashboard.card.itemsReceived', format: 'number' },
  { key: 'itemsInWarehouse', labelKey: 'dashboard.card.itemsInWarehouse', format: 'number' },
  { key: 'warehouseOccupancyPercent', labelKey: 'dashboard.card.warehouseOccupancyPercent', format: 'percent' },
  { key: 'underRefurbishment', labelKey: 'dashboard.card.underRefurbishment', format: 'number' },
  { key: 'availableForSale', labelKey: 'dashboard.card.availableForSale', format: 'number' },
  { key: 'pendingApprovals', labelKey: 'dashboard.card.pendingApprovals', format: 'number' },
  { key: 'totalSales', labelKey: 'dashboard.card.totalSales', format: 'number' },
  { key: 'totalSalesValue', labelKey: 'dashboard.card.totalSalesValue', format: 'currency' },
  { key: 'accumulatedRental', labelKey: 'dashboard.card.accumulatedRental', format: 'currency' },
  { key: 'refurbishmentExpense', labelKey: 'dashboard.card.refurbishmentExpense', format: 'currency' },
  { key: 'marketingExpense', labelKey: 'dashboard.card.marketingExpense', format: 'currency' },
  { key: 'logisticsExpense', labelKey: 'dashboard.card.logisticsExpense', format: 'currency' },
  { key: 'totalInventoryCost', labelKey: 'dashboard.card.totalInventoryCost', format: 'currency' },
  // Phase 7 (Multi-Owner Reports & Dashboard).
  { key: 'multiOwnerSales', labelKey: 'dashboard.card.multiOwnerSales', format: 'number' },
  { key: 'multiOwnerSalesValue', labelKey: 'dashboard.card.multiOwnerSalesValue', format: 'currency' },
  { key: 'buyerPaymentsReceived', labelKey: 'dashboard.card.buyerPaymentsReceived', format: 'currency' },
  { key: 'buyerOutstanding', labelKey: 'dashboard.card.buyerOutstanding', format: 'currency' },
  { key: 'ownerPayable', labelKey: 'dashboard.card.ownerPayable', format: 'currency' },
  { key: 'commissionGenerated', labelKey: 'dashboard.card.commissionGenerated', format: 'currency' },
  { key: 'ownerSettlementPaid', labelKey: 'dashboard.card.ownerSettlementPaid', format: 'currency' },
  { key: 'pendingOwnerSettlement', labelKey: 'dashboard.card.pendingOwnerSettlement', format: 'currency' },
];

function formatValue(value, format) {
  if (format === 'currency') return formatCurrency(value);
  if (format === 'percent') return `${value}%`;
  return value;
}

export default function Dashboard() {
  const { t } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  function load() {
    setLoading(true);
    setError('');
    dashboardApi
      .get()
      .then((res) => setData(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }

  useEffect(load, []);

  if (loading) return <LoadingState label="Loading dashboard..." />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!data) return null;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('dashboard.title')}</h1>
      </div>

      <div className="stat-cards">
        {CARD_DEFS.map((def) => {
          const card = data.cards[def.key];
          if (!card) return null;
          return (
            <div key={def.key} className="stat-card" onClick={() => navigate(card.link)}>
              <div className="label">{t(def.labelKey)}</div>
              <div className="value">{formatValue(card.value, def.format)}</div>
            </div>
          );
        })}
      </div>

      <div className="form-grid" style={{ marginBottom: 24 }}>
        <div className="card">
          <h3>{t('dashboard.chart.itemsByStatus')}</h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={data.charts.itemsByStatus} margin={{ left: -20 }}>
              <XAxis dataKey="status" tick={{ fontSize: 10, fill: 'var(--color-text-muted)' }} stroke="var(--color-border)" interval={0} angle={-25} textAnchor="end" height={70} />
              <YAxis allowDecimals={false} tick={{ fill: 'var(--color-text-muted)' }} stroke="var(--color-border)" />
              <Tooltip contentStyle={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius)' }} labelStyle={{ color: 'var(--color-text)' }} itemStyle={{ color: 'var(--color-text)' }} />
              <Bar dataKey="count" fill="#1a73e8" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        {data.access?.expenses !== false && (
        <div className="card">
          <h3>{t('dashboard.chart.expensesByCategory')}</h3>
          <ResponsiveContainer width="100%" height={280}>
            <PieChart>
              <Pie data={data.charts.expensesByCategory} dataKey="total" nameKey="category" outerRadius={100} label={{ fill: 'var(--color-text)' }}>
                {data.charts.expensesByCategory.map((entry, idx) => (
                  <Cell key={entry.category} fill={COLORS[idx % COLORS.length]} />
                ))}
              </Pie>
              <Tooltip formatter={(v) => formatCurrency(v)} contentStyle={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius)' }} labelStyle={{ color: 'var(--color-text)' }} itemStyle={{ color: 'var(--color-text)' }} />
              <Legend wrapperStyle={{ color: 'var(--color-text)' }} />
            </PieChart>
          </ResponsiveContainer>
        </div>
        )}
        {data.charts.combinedDispatchByStatus && data.charts.combinedDispatchByStatus.length > 0 && (
        <div className="card">
          <h3>{t('dashboard.chart.combinedDispatchByStatus')}</h3>
          <ResponsiveContainer width="100%" height={280}>
            <BarChart data={data.charts.combinedDispatchByStatus} margin={{ left: -20 }}>
              <XAxis dataKey="status" tick={{ fontSize: 10, fill: 'var(--color-text-muted)' }} stroke="var(--color-border)" interval={0} angle={-25} textAnchor="end" height={70} />
              <YAxis allowDecimals={false} tick={{ fill: 'var(--color-text-muted)' }} stroke="var(--color-border)" />
              <Tooltip contentStyle={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 'var(--radius)' }} labelStyle={{ color: 'var(--color-text)' }} itemStyle={{ color: 'var(--color-text)' }} />
              <Bar dataKey="count" fill="#1b8a5a" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
        )}
      </div>

      <div className="form-grid">
        {data.access?.recentActivity !== false && (
        <div className="card">
          <h3>{t('dashboard.recentActivity')}</h3>
          {data.recentActivity.length === 0 ? (
            <p style={{ color: 'var(--color-text-muted)' }}>{t('dashboard.noActivity')}</p>
          ) : (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13 }}>
              {data.recentActivity.map((a) => (
                <li key={a._id} style={{ marginBottom: 8 }}>
                  <strong>{a.action}</strong> {t('dashboard.on')} {a.entityType} {t('dashboard.by')} {a.performedByName || t('dashboard.system')}
                  <div style={{ color: 'var(--color-text-muted)', fontSize: 11 }}>{formatDateTime(a.createdAt)}</div>
                </li>
              ))}
            </ul>
          )}
        </div>
        )}
        <div className="card">
          <h3>{t('dashboard.pendingTasks')}</h3>
          <p>
            <button className="btn btn-secondary btn-sm" onClick={() => navigate('/approvals')}>
              {t('dashboard.pendingApprovalsButton', { count: data.pendingTasks.pendingApprovals })}
            </button>
          </p>
          <p>
            <button className="btn btn-secondary btn-sm" onClick={() => navigate('/refurbishment')}>
              {t('dashboard.pendingRefurbishmentButton', { count: data.pendingTasks.pendingRefurbishmentJobs })}
            </button>
          </p>
        </div>
      </div>

      {data.access?.stockAvailabilityLeads !== false && data.stockAvailabilityLeads && (
        <div className="card" style={{ marginTop: 24 }}>
          <h3>{t('dashboard.stockLeads.title')}</h3>
          <div className="stat-cards" style={{ marginBottom: 16 }}>
            <div className="stat-card" onClick={() => navigate('/sales-inquiries?status=Waiting for Stock')}>
              <div className="label">{t('dashboard.stockLeads.waitingForStock')}</div>
              <div className="value">{data.stockAvailabilityLeads.counts.waitingForStock}</div>
            </div>
            <div className="stat-card" onClick={() => navigate('/sales-inquiries?status=Newly Available')}>
              <div className="label">{t('dashboard.stockLeads.newlyAvailable')}</div>
              <div className="value">{data.stockAvailabilityLeads.counts.newlyAvailable}</div>
            </div>
            <div className="stat-card" onClick={() => navigate('/sales-inquiries?status=Newly Available')}>
              <div className="label">{t('dashboard.stockLeads.callPending')}</div>
              <div className="value">{data.stockAvailabilityLeads.counts.callPending}</div>
            </div>
            <div className="stat-card" onClick={() => navigate('/sales-inquiries')}>
              <div className="label">{t('dashboard.stockLeads.convertedToSale')}</div>
              <div className="value">{data.stockAvailabilityLeads.counts.convertedToSale}</div>
            </div>
          </div>

          {data.stockAvailabilityLeads.leads.length === 0 ? (
            <p style={{ color: 'var(--color-text-muted)' }}>{t('dashboard.stockLeads.noLeads')}</p>
          ) : (
            <div className="table-responsive">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('dashboard.stockLeads.col.customer')}</th>
                    <th>{t('dashboard.stockLeads.col.contact')}</th>
                    <th>{t('dashboard.stockLeads.col.product')}</th>
                    <th>{t('dashboard.stockLeads.col.quantity')}</th>
                    <th>{t('dashboard.stockLeads.col.matchedItem')}</th>
                    <th>{t('dashboard.stockLeads.col.matchType')}</th>
                    <th>{t('common.status')}</th>
                    <th>{t('dashboard.stockLeads.col.salesAgent')}</th>
                    <th>{t('dashboard.stockLeads.col.inquiryDate')}</th>
                  </tr>
                </thead>
                <tbody>
                  {data.stockAvailabilityLeads.leads.map((lead) => (
                    <tr key={lead._id}>
                      <td><Link to={`/sales-inquiries/${lead._id}`}>{lead.contactName}</Link></td>
                      <td>{lead.phone}</td>
                      <td>{lead.productName}</td>
                      <td>{lead.quantity}</td>
                      <td>{lead.matchedItem ? (lead.matchedItem.itemId || lead.matchedItem.sku || lead.matchedItem.name) : '-'}</td>
                      <td>
                        {lead.matchType || '-'}
                        {lead.needsManualReview && <span className="badge badge-orange" style={{ marginLeft: 6 }}>{t('dashboard.stockLeads.needsReview')}</span>}
                      </td>
                      <td><StatusBadge status={lead.status} /></td>
                      <td>{lead.salesAgent?.name || '-'}</td>
                      <td>{formatDate(lead.createdAt)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p style={{ marginTop: 10, marginBottom: 0 }}>
            <Link className="btn btn-sm btn-secondary" to="/sales-inquiries">{t('dashboard.stockLeads.viewAll')}</Link>
          </p>
        </div>
      )}
    </div>
  );
}
