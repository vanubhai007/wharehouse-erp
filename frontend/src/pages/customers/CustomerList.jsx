import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { customerApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import Modal from '../../components/common/Modal';
import CustomerForm from './CustomerForm';
import { formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

export default function CustomerList() {
  const { can, t, user } = useAuth();
  // Final Change Phase, Change 4: Archive/Restore are no longer offered as
  // normal workflow actions - only an Admin retains a way to view/restore
  // already-archived legacy records (via the existing permission matrix's
  // own 'restore' action, further narrowed to Admin here, per the owner's
  // decision). Delete (below) replaces Archive's old position for anyone
  // with the existing singleDelete permission, unchanged.
  const isAdmin = user?.role === 'Admin';
  const [data, setData] = useState({ data: [], pagination: { page: 1, totalPages: 1 } });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [showArchived, setShowArchived] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [toggleTarget, setToggleTarget] = useState(null);
  const [archiveTarget, setArchiveTarget] = useState(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiveMode, setArchiveMode] = useState('archive');
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState('');

  function load() {
    setLoading(true);
    setError('');
    customerApi
      .list({ search, page, limit: 15, includeArchived: showArchived ? 'true' : undefined })
      .then((res) => setData(res.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }

  useEffect(load, [page, showArchived]);
  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1);
      load();
    }, 350);
    return () => clearTimeout(t);
  }, [search]);

  async function confirmToggle() {
    await customerApi.setActive(toggleTarget._id, !toggleTarget.isActive);
    setToggleTarget(null);
    load();
  }

  function openArchiveModal(customer, mode) {
    setArchiveTarget(customer);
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
      if (archiveMode === 'archive') await customerApi.archive(archiveTarget._id, { reason });
      else if (archiveMode === 'delete') await customerApi.deleteCustomer(archiveTarget._id, { reason });
      else await customerApi.restore(archiveTarget._id, { reason });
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
        <h1>{t('customers.title')}</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>
          {t('customers.new')}
        </button>
      </div>

      <div className="toolbar">
        <input placeholder={t('customers.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280 }} />
        {isAdmin && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => { setShowArchived(e.target.checked); setPage(1); }} />
            {t('common.showArchived')}
          </label>
        )}
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : data.data.length === 0 ? (
        <EmptyState message={t('customers.empty')} />
      ) : (
        <>
          <table className="data-table">
            <thead>
              <tr>
                <th>{t('customers.col.id')}</th>
                <th>{t('customers.col.name')}</th>
                <th>{t('customers.col.type')}</th>
                <th>{t('customers.col.phone')}</th>
                <th>{t('customers.col.email')}</th>
                <th>{t('customers.col.created')}</th>
                <th>{t('common.status')}</th>
                <th>{t('common.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {data.data.map((c) => (
                <tr key={c._id}>
                  <td>{c.customerId}</td>
                  <td>
                    <Link to={`/customers/${c._id}`}>{c.businessName || c.name}</Link>
                  </td>
                  <td>{c.customerType}</td>
                  <td>{c.phone}</td>
                  <td>{c.email || '-'}</td>
                  <td>{formatDate(c.createdAt)}</td>
                  <td>
                    <StatusBadge status={c.isArchived ? 'Archived' : c.isActive ? 'Active' : 'Inactive'} />
                  </td>
                  <td>
                    {!c.isArchived && (
                      <>
                        <button className="btn btn-sm btn-secondary" onClick={() => setEditing(c)}>
                          {t('common.edit')}
                        </button>{' '}
                        <button className="btn btn-sm btn-secondary" onClick={() => setToggleTarget(c)}>
                          {c.isActive ? t('customers.deactivate') : t('customers.activate')}
                        </button>{' '}
                      </>
                    )}
                    {!c.isArchived && can('customers', 'singleDelete') && (
                      <button className="btn btn-sm btn-danger" onClick={() => openArchiveModal(c, 'delete')}>
                        {t('common.delete')}
                      </button>
                    )}
                    {c.isArchived && isAdmin && can('customers', 'restore') && (
                      <button className="btn btn-sm btn-secondary" onClick={() => openArchiveModal(c, 'restore')}>
                        {t('common.restore')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={data.pagination.page} totalPages={data.pagination.totalPages} onChange={setPage} />
        </>
      )}

      {showForm && (
        <CustomerForm
          onClose={() => setShowForm(false)}
          onSaved={() => {
            setShowForm(false);
            load();
          }}
        />
      )}
      {editing && (
        <CustomerForm
          customer={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {toggleTarget && (
        <ConfirmDialog
          title={toggleTarget.isActive ? t('customers.deactivateTitle') : t('customers.activateTitle')}
          message={toggleTarget.isActive ? t('customers.deactivateConfirm', { name: toggleTarget.name }) : t('customers.activateConfirm', { name: toggleTarget.name })}
          confirmLabel={toggleTarget.isActive ? t('customers.deactivate') : t('customers.activate')}
          danger={toggleTarget.isActive}
          onConfirm={confirmToggle}
          onCancel={() => setToggleTarget(null)}
        />
      )}
      {archiveTarget && (
        <Modal title={archiveMode === 'delete' ? t('customers.deleteTitle') : archiveMode === 'archive' ? t('customers.archiveTitle') : t('customers.restoreTitle')} onClose={() => setArchiveTarget(null)}>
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
