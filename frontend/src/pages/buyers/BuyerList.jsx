import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { buyerApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import BuyerForm from './BuyerForm';
import { useAuth } from '../../context/AuthContext';

export default function BuyerList() {
  const { can, t, user } = useAuth();
  // Final Change Phase, Change 4: see CustomerList.jsx for the full rationale.
  const isAdmin = user?.role === 'Admin';
  const [data, setData] = useState({ data: [], pagination: { page: 1, totalPages: 1 } });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showArchived, setShowArchived] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveMode, setArchiveMode] = useState('archive');
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState('');

  function load() {
    setLoading(true);
    buyerApi
      .list({ search, page, limit: 15, includeArchived: showArchived ? 'true' : undefined })
      .then((res) => setData(res.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }

  useEffect(load, [page, showArchived]);
  useEffect(() => {
    const t = setTimeout(() => { setPage(1); load(); }, 350);
    return () => clearTimeout(t);
  }, [search]);

  function openArchiveModal(buyer, mode) {
    setArchiveTarget(buyer);
    setArchiveMode(mode);
    setArchiveReason('');
    setArchiveError('');
  }

  async function confirmArchive() {
    const reason = archiveReason.trim();
    if (!reason) {
      setArchiveError(t('common.reasonRequired'));
      return;
    }
    setArchiving(true);
    setArchiveError('');
    try {
      if (archiveMode === 'archive') await buyerApi.archive(archiveTarget._id, { reason });
      else if (archiveMode === 'delete') await buyerApi.deleteBuyer(archiveTarget._id, { reason });
      else await buyerApi.restore(archiveTarget._id, { reason });
      setArchiveTarget(null);
      load();
    } catch (err) {
      setArchiveError(apiErrorMessage(err));
    } finally {
      setArchiving(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('buyers.title')}</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('buyers.new')}</button>
      </div>
      <div className="toolbar">
        <input placeholder={t('buyers.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280 }} />
        {isAdmin && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => { setShowArchived(e.target.checked); setPage(1); }} />
            {t('common.showArchived')}
          </label>
        )}
      </div>

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : data.data.length === 0 ? (
        <EmptyState message={t('buyers.empty')} />
      ) : (
        <>
          <table className="data-table">
            <thead><tr><th>{t('buyers.col.id')}</th><th>{t('buyers.col.name')}</th><th>{t('buyers.col.phone')}</th><th>{t('buyers.col.email')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr></thead>
            <tbody>
              {data.data.map((b) => (
                <tr key={b._id}>
                  <td>{b.buyerId}</td>
                  <td><Link to={`/buyers/${b._id}`}>{b.businessName || b.name}</Link></td>
                  <td>{b.phone}</td>
                  <td>{b.email || '-'}</td>
                  <td>{b.isArchived && <StatusBadge status="Archived" />}</td>
                  <td>
                    {!b.isArchived && <button className="btn btn-sm btn-secondary" onClick={() => setEditing(b)}>{t('common.edit')}</button>}{' '}
                    {!b.isArchived && can('buyers', 'singleDelete') && (
                      <button className="btn btn-sm btn-danger" onClick={() => openArchiveModal(b, 'delete')}>{t('common.delete')}</button>
                    )}
                    {b.isArchived && isAdmin && can('buyers', 'restore') && (
                      <button className="btn btn-sm btn-secondary" onClick={() => openArchiveModal(b, 'restore')}>{t('common.restore')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={data.pagination.page} totalPages={data.pagination.totalPages} onChange={setPage} />
        </>
      )}

      {showForm && <BuyerForm onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />}
      {editing && <BuyerForm buyer={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {archiveTarget && (
        <Modal title={archiveMode === 'delete' ? t('buyers.deleteTitle') : archiveMode === 'archive' ? t('buyers.archiveTitle') : t('buyers.restoreTitle')} onClose={() => setArchiveTarget(null)}>
          {archiveError && <p className="form-error">{archiveError}</p>}
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => setArchiveTarget(null)}>{t('common.cancel')}</button>
            <button className={archiveMode === 'restore' ? 'btn btn-primary' : 'btn btn-danger'} onClick={confirmArchive} disabled={archiving || !archiveReason.trim()}>
              {archiving ? t('common.saving') : archiveMode === 'delete' ? t('common.delete') : archiveMode === 'archive' ? t('common.archive') : t('common.restore')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
