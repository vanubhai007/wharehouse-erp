import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { dispatchApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import { formatDate } from '../../utils/format';
import DispatchForm from './DispatchForm';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

export default function DispatchList() {
  const { t } = useAuth();
  const [params] = useSearchParams();
  const [dispatches, setDispatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(!!params.get('proposal'));

  function load() {
    setLoading(true);
    dispatchApi
      .list(status ? { status } : {})
      .then((res) => setDispatches(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [status]);
  useEffect(() => setPage(1), [search, status]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return dispatches;
    return dispatches.filter((d) =>
      [d.dispatchNumber, d.item?.itemId, d.item?.name, d.buyer?.businessName, d.buyer?.name, d.transporterName].some(
        (v) => v && v.toLowerCase().includes(q)
      )
    );
  }, [dispatches, search]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('dispatch.title')}</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('dispatch.new')}</button>
      </div>
      <div className="toolbar">
        <input placeholder={t('dispatch.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280 }} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('dispatch.allStatuses')}</option>
          <option>Pending</option><option>Scheduled</option><option>Dispatched</option><option>Delivered</option><option>Closed</option>
        </select>
      </div>

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : filtered.length === 0 ? (
        <EmptyState message={t('dispatch.empty')} />
      ) : (
        <>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>{t('dispatch.col.dispatchNumber')}</th><th>{t('dispatch.col.item')}</th><th>{t('dispatch.col.buyer')}</th><th>{t('dispatch.col.transporter')}</th><th>{t('dispatch.col.scheduled')}</th><th>{t('common.status')}</th><th></th></tr></thead>
              <tbody>
                {pageRows.map((d) => (
                  <tr key={d._id}>
                    <td><Link to={`/dispatch/${d._id}`}>{d.dispatchNumber}</Link></td>
                    <td>{d.item?.itemId} - {d.item?.name}</td>
                    <td>{d.buyer?.businessName || d.buyer?.name}</td>
                    <td>{d.transporterName || '-'}</td>
                    <td>{formatDate(d.scheduledDate)}</td>
                    <td><StatusBadge status={d.status} /></td>
                    <td><Link to={`/dispatch/${d._id}`} className="btn btn-sm btn-secondary">{t('dispatch.manage')}</Link></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mobile-card-list">
            {pageRows.map((d) => (
              <div className="mobile-card" key={d._id}>
                <div className="mobile-card-title">
                  <Link to={`/dispatch/${d._id}`}>{d.dispatchNumber}</Link>
                  <StatusBadge status={d.status} />
                </div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('dispatch.col.item')}</span><span className="mobile-card-value">{d.item?.itemId} - {d.item?.name}</span></div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('dispatch.col.buyer')}</span><span className="mobile-card-value">{d.buyer?.businessName || d.buyer?.name}</span></div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('dispatch.col.transporter')}</span><span className="mobile-card-value">{d.transporterName || '-'}</span></div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('dispatch.col.scheduled')}</span><span className="mobile-card-value">{formatDate(d.scheduledDate)}</span></div>
                <div className="mobile-card-actions">
                  <Link to={`/dispatch/${d._id}`} className="btn btn-sm btn-secondary">{t('dispatch.manage')}</Link>
                </div>
              </div>
            ))}
          </div>

          <Pagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}

      {showForm && (
        <DispatchForm preselectedProposal={params.get('proposal')} onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />
      )}
    </div>
  );
}
