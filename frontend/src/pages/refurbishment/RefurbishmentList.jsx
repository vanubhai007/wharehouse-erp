import { useEffect, useMemo, useState } from 'react';
import { refurbishmentApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import { formatCurrency, formatDate } from '../../utils/format';
import RefurbishmentForm from './RefurbishmentForm';
import RefurbishmentDetailModal from './RefurbishmentDetailModal';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

export default function RefurbishmentList() {
  const { t } = useAuth();
  const [jobs, setJobs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [selected, setSelected] = useState(null);

  function load() {
    setLoading(true);
    refurbishmentApi
      .list(status ? { status } : {})
      .then((res) => setJobs(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [status]);
  useEffect(() => setPage(1), [search, status]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return jobs;
    return jobs.filter((j) =>
      [j.item?.itemId, j.item?.name, j.workDescription, j.assignedTo].some((v) => v && v.toLowerCase().includes(q))
    );
  }, [jobs, search]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('refurbishment.title')}</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('refurbishment.new')}</button>
      </div>

      <div className="toolbar">
        <input placeholder={t('refurbishment.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280 }} />
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('refurbishment.allStatuses')}</option>
          <option>Assigned</option><option>In Progress</option><option>Completed</option><option>Approved</option>
        </select>
      </div>

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : filtered.length === 0 ? (
        <EmptyState message={t('refurbishment.empty')} />
      ) : (
        <>
          <table className="data-table">
            <thead><tr><th>{t('refurbishment.col.item')}</th><th>{t('refurbishment.col.work')}</th><th>{t('refurbishment.col.assignedTo')}</th><th>{t('refurbishment.col.startDate')}</th><th>{t('refurbishment.col.repairCost')}</th><th>{t('common.status')}</th><th></th></tr></thead>
            <tbody>
              {pageRows.map((j) => (
                <tr key={j._id}>
                  <td>{j.item?.itemId} - {j.item?.name}</td>
                  <td>{j.workDescription}</td>
                  <td>{j.assignedTo}</td>
                  <td>{formatDate(j.startDate)}</td>
                  <td>{formatCurrency(j.repairCost)}</td>
                  <td><StatusBadge status={j.status} /></td>
                  <td><button className="btn btn-sm btn-secondary" onClick={() => setSelected(j)}>{t('refurbishment.manage')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}

      {showForm && <RefurbishmentForm onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />}
      {selected && (
        <RefurbishmentDetailModal job={selected} onClose={() => { setSelected(null); load(); }} onChanged={() => { setSelected(null); load(); }} />
      )}
    </div>
  );
}
