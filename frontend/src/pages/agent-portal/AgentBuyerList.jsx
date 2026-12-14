import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

// GET /api/agent-portal/buyers - buyers resolved via this agent's own
// verified AgentCommission -> Invoice -> Buyer chain. A buyer whose only
// linked invoice(s) are Void/Cancelled still appears here (never hidden),
// but isCompletedBuyer is false and purchaseTotal is 0 - both computed by
// the backend, displayed as-is, never recalculated here.
export default function AgentBuyerList() {
  const { t } = useAuth();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [completedFilter, setCompletedFilter] = useState('');
  const [page, setPage] = useState(1);

  function load() {
    setLoading(true);
    setError('');
    agentPortalApi
      .buyers()
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);
  useEffect(() => setPage(1), [search, completedFilter]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (completedFilter === 'completed' && !r.isCompletedBuyer) return false;
      if (completedFilter === 'historical' && r.isCompletedBuyer) return false;
      if (!q) return true;
      return [r.buyer?.buyerId, r.buyer?.name, r.buyer?.businessName].some((v) => v && v.toLowerCase().includes(q));
    });
  }, [rows, search, completedFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.buyerList.title')}</h1>
      </div>
      <p style={{ color: 'var(--color-text-muted)', marginTop: -8 }}>{t('agentPortal.buyerList.hint')}</p>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <LoadingState />
      ) : (
        <>
          <div className="toolbar" style={{ flexWrap: 'wrap' }}>
            <input
              placeholder={t('agentPortal.buyerList.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ minWidth: 260 }}
            />
            <select value={completedFilter} onChange={(e) => setCompletedFilter(e.target.value)}>
              <option value="">{t('agentPortal.buyerList.allBuyers')}</option>
              <option value="completed">{t('agentPortal.buyerList.completedOnly')}</option>
              <option value="historical">{t('agentPortal.buyerList.historicalVoidOnly')}</option>
            </select>
          </div>

          {filtered.length === 0 ? (
            <EmptyState message={t('agentPortal.buyerList.empty')} />
          ) : (
            <>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('agentPortal.col.buyerId')}</th>
                    <th>{t('agentPortal.col.name')}</th>
                    <th>{t('agentPortal.col.contact')}</th>
                    <th>{t('agentPortal.col.linkedInvoices')}</th>
                    <th>{t('agentPortal.col.qualifyingInvoices')}</th>
                    <th>{t('agentPortal.col.purchaseTotal')}</th>
                    <th>{t('agentPortal.col.mostRecentPurchase')}</th>
                    <th>{t('common.status')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r.buyer._id}>
                      <td>{r.buyer.buyerId}</td>
                      <td>{r.buyer.businessName || r.buyer.name}</td>
                      <td>{r.buyer.phone || '-'}{r.buyer.email ? ` / ${r.buyer.email}` : ''}</td>
                      <td>{r.linkedInvoiceCount}</td>
                      <td>{r.qualifyingInvoiceCount}</td>
                      <td>{formatCurrency(r.purchaseTotal)}</td>
                      <td>{formatDate(r.mostRecentActivePurchaseDate)}</td>
                      <td>
                        <span className={`badge badge-${r.isCompletedBuyer ? 'green' : 'grey'}`}>
                          {r.isCompletedBuyer ? t('agentPortal.buyerList.badgeCompleted') : t('agentPortal.buyerList.badgeHistorical')}
                        </span>
                      </td>
                      <td>
                        <Link className="btn btn-sm btn-secondary" to={`/agent/buyers/${r.buyer._id}`}>{t('agentPortal.actions.viewDetails')}</Link>
                      </td>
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
