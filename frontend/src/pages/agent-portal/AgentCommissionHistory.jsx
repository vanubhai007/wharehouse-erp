import { useEffect, useMemo, useState } from 'react';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Pagination from '../../components/common/Pagination';
import { formatCurrency, formatDateTime } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

// Full commission history for the logged-in agent, server-scoped the same
// way as the dashboard (GET /api/agent-portal/commissions never accepts or
// needs an agent id - it is always "my own"). Status and date-range are
// sent to the server (Phase C-1 additive filter); search is applied on top
// of whatever that call returns. The server caps a single call at 100
// records (see backend/utils/paginate.js maxLimit) - for an agent with more
// than 100 commissions in the selected range, only the most recent 100 are
// searchable here at once.
export default function AgentCommissionHistory() {
  const { t } = useAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [page, setPage] = useState(1);

  function load() {
    setLoading(true);
    setError('');
    agentPortalApi
      .commissions({
        limit: 100,
        status: statusFilter || undefined,
        from: dateFrom || undefined,
        to: dateTo || undefined,
      })
      .then((res) => setItems(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [statusFilter, dateFrom, dateTo]);
  useEffect(() => setPage(1), [search, statusFilter, dateFrom, dateTo]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return items;
    return items.filter((c) => {
      const haystack = [c.item?.itemId, c.item?.name, c.invoice?.invoiceNumber];
      return haystack.some((v) => v && v.toLowerCase().includes(q));
    });
  }, [items, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.commissionHistory.title')}</h1>
      </div>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : (
        <>
          <div className="toolbar" style={{ flexWrap: 'wrap' }}>
            <input
              placeholder={t('agentPortal.commissionHistory.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ minWidth: 240 }}
            />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
              <option value="">{t('agentPortal.filters.allStatuses')}</option>
              <option value="Pending">{t('status.pending')}</option>
              <option value="Paid">{t('status.paid')}</option>
              <option value="Reversed">{t('status.reversed')}</option>
            </select>
            <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              {t('agentPortal.filters.from')} <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} />
            </label>
            <label style={{ fontSize: 13, display: 'flex', alignItems: 'center', gap: 6 }}>
              {t('agentPortal.filters.to')} <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} />
            </label>
          </div>

          {loading ? (
            <LoadingState />
          ) : filtered.length === 0 ? (
            <EmptyState message={t('agentPortal.commissionHistory.empty')} />
          ) : (
            <>
              <table className="data-table">
                <thead>
                  <tr><th>{t('agentPortal.col.date')}</th><th>{t('agentPortal.col.item')}</th><th>{t('agentPortal.col.invoice')}</th><th>{t('agentPortal.col.goodsValue')}</th><th>{t('agentPortal.col.rate')}</th><th>{t('agentPortal.col.commission')}</th><th>{t('common.status')}</th></tr>
                </thead>
                <tbody>
                  {pageRows.map((c) => (
                    <tr key={c._id}>
                      <td>{formatDateTime(c.createdAt)}</td>
                      <td>{c.item?.itemId} - {c.item?.name}</td>
                      <td>{c.invoice?.invoiceNumber || '-'}</td>
                      <td>{formatCurrency(c.goodsValue)}</td>
                      <td>{c.commissionPercent}%</td>
                      <td>{formatCurrency(c.commissionAmount)}</td>
                      <td><StatusBadge status={c.status} /></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <Pagination page={page} totalPages={totalPages} onChange={setPage} />
            </>
          )}
        </>
      )}
    </div>
  );
}
