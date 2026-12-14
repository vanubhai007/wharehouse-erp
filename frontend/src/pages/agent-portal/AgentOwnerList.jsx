import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { agentPortalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import { formatCurrency } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

// GET /api/agent-portal/owners already returns only this agent's own
// owners (goods-assignment relationship), unpaginated - filtered and
// paginated client-side here, same convention used by the Admin/Accounts
// recovery list pages.
export default function AgentOwnerList() {
  const { t } = useAuth();
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  function load() {
    setLoading(true);
    setError('');
    agentPortalApi
      .owners()
      .then((res) => setRows(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);
  useEffect(() => setPage(1), [search]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return rows;
    return rows.filter((r) => [r.owner?.customerId, r.owner?.name, r.owner?.businessName].some((v) => v && v.toLowerCase().includes(q)));
  }, [rows, search]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('agentPortal.myOwners')}</h1>
      </div>
      <p style={{ color: 'var(--color-text-muted)', marginTop: -8 }}>{t('agentPortal.ownersAssignedHint')}</p>

      {error ? (
        <ErrorState message={error} onRetry={load} />
      ) : loading ? (
        <LoadingState />
      ) : (
        <>
          <div className="toolbar">
            <input
              placeholder={t('agentPortal.ownerList.searchPlaceholder')}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ minWidth: 260 }}
            />
          </div>

          {filtered.length === 0 ? (
            <EmptyState message={t('agentPortal.noOwnersYet')} />
          ) : (
            <>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('agentPortal.col.ownerId')}</th>
                    <th>{t('agentPortal.col.name')}</th>
                    <th>{t('agentPortal.col.contact')}</th>
                    <th>{t('agentPortal.assignedItems')}</th>
                    <th>{t('agentPortal.assignedGoodsValue')}</th>
                    <th>{t('agentPortal.col.soldItems')}</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {pageRows.map((r) => (
                    <tr key={r.owner._id}>
                      <td>{r.owner.customerId}</td>
                      <td>{r.owner.businessName || r.owner.name}</td>
                      <td>{r.owner.phone || '-'}{r.owner.email ? ` / ${r.owner.email}` : ''}</td>
                      <td>{r.assignedItemCount}</td>
                      <td>{formatCurrency(r.assignedGoodsValue)}</td>
                      <td>{r.soldItemCount}</td>
                      <td>
                        <Link className="btn btn-sm btn-secondary" to={`/agent/owners/${r.owner._id}`}>{t('agentPortal.actions.viewDetails')}</Link>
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
