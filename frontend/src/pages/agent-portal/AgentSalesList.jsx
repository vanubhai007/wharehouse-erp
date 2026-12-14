import { useEffect, useState } from 'react';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Pagination from '../../components/common/Pagination';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

// GET /api/agent-portal/sales - one row per AgentCommission. Status,
// date-range and search are all sent as the real backend query params
// (the API already supports all three); the server caps a single call at
// 100 records (same paginate.js maxLimit already relied on by My
// Commission since Phase C-1), so results are then paginated client-side
// over that one call - same established pattern as AgentCommissionHistory,
// chosen instead of true server-side page numbers to avoid a filter/page
// race on every filter change. Goods Value, Invoice Amount and Commission
// Amount are kept as three distinct columns exactly as the backend
// returns them - never combined or substituted for one another.
export default function AgentSalesList() {
  const { t } = useAuth();
  const [rows, setRows] = useState([]);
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
      .sales({ limit: 100, status: statusFilter || undefined, from: dateFrom || undefined, to: dateTo || undefined, search: search || undefined })
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [search, statusFilter, dateFrom, dateTo]);
  useEffect(() => setPage(1), [search, statusFilter, dateFrom, dateTo]);

  const totalPages = Math.max(1, Math.ceil(rows.length / PAGE_SIZE));
  const pageRows = rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.salesList.title')}</h1>
      </div>

      <div className="toolbar" style={{ flexWrap: 'wrap' }}>
        <input
          placeholder={t('agentPortal.commissionHistory.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{ minWidth: 240 }}
        />
        <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">{t('agentPortal.salesList.allCommissionStatuses')}</option>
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

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <LoadingState />
      ) : rows.length === 0 ? (
        <EmptyState message={t('agentPortal.salesList.empty')} />
      ) : (
        <>
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('agentPortal.col.item')}</th><th>{t('agentPortal.col.qty')}</th><th>{t('agentPortal.col.mrp')}</th><th>{t('agentPortal.col.hrMartPrice')}</th>
                <th>{t('agentPortal.col.goodsValue')}</th><th>{t('agentPortal.col.invoiceAmount')}</th><th>{t('agentPortal.col.commissionAmount')}</th>
                <th>{t('agentPortal.col.buyer')}</th><th>{t('agentPortal.col.invoice')}</th><th>{t('agentPortal.col.date')}</th><th>{t('agentPortal.col.invoiceStatus')}</th><th>{t('agentPortal.col.commissionStatus')}</th>
              </tr>
            </thead>
            <tbody>
              {pageRows.map((r) => (
                <tr key={r._id}>
                  <td>{r.item?.itemId} {r.item?.name ? `- ${r.item.name}` : ''}</td>
                  <td>{r.item?.quantity ?? '-'}</td>
                  <td>{formatCurrency(r.item?.mrp)}</td>
                  <td>{formatCurrency(r.item?.hrMartPrice)}</td>
                  <td>{formatCurrency(r.goodsValue)}</td>
                  <td>{formatCurrency(r.invoiceAmount)}</td>
                  <td>{formatCurrency(r.commissionAmount)}</td>
                  <td>{r.buyer?.businessName || r.buyer?.name || '-'}</td>
                  <td>{r.invoiceNumber || '-'}</td>
                  <td>{formatDate(r.invoiceDate)}</td>
                  <td>{r.invoiceStatus ? <StatusBadge status={r.invoiceStatus} /> : '-'}</td>
                  <td><StatusBadge status={r.commissionStatus} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}
    </div>
  );
}
