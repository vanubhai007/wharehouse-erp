import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { salesInquiryApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import Modal from '../../components/common/Modal';
import { formatCurrency, formatDate } from '../../utils/format';
import { SALES_INQUIRY_STATUS } from '../../utils/constants';
import SalesInquiryForm from './SalesInquiryForm';
import { useAuth } from '../../context/AuthContext';

export default function SalesInquiryList() {
  const { can, t } = useAuth();
  const canDeleteInquiry = can('salesInquiries', 'singleDelete');
  const [searchParams] = useSearchParams();
  const [data, setData] = useState({ data: [], pagination: { page: 1, totalPages: 1 } });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  // Allows Dashboard "Stock Availability Leads" cards (and any other future
  // deep link) to open this list pre-filtered, e.g. /sales-inquiries?status=Waiting for Stock.
  const [status, setStatus] = useState(searchParams.get('status') || '');
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState(null);
  const [convertTarget, setConvertTarget] = useState(null);
  const [actionError, setActionError] = useState('');
  const [listError, setListError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  function load() {
    setLoading(true);
    setError('');
    salesInquiryApi
      .list({ search, status, page, limit: 15 })
      .then((res) => setData(res.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }

  useEffect(load, [page, status]);
  useEffect(() => {
    const t = setTimeout(() => { setPage(1); load(); }, 350);
    return () => clearTimeout(t);
  }, [search]);

  async function handleStatusChange(inquiry, newStatus) {
    setListError('');
    try {
      await salesInquiryApi.updateStatus(inquiry._id, { status: newStatus });
      load();
    } catch (err) {
      setListError(apiErrorMessage(err));
    }
  }

  async function handleConvert() {
    setActionError('');
    try {
      await salesInquiryApi.convertToBuyer(convertTarget._id);
      setConvertTarget(null);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleDelete() {
    const reason = deleteReason.trim();
    if (!reason) {
      setDeleteError(t('common.reasonRequired'));
      return;
    }
    setDeleting(true);
    setDeleteError('');
    try {
      await salesInquiryApi.deleteInquiry(deleteTarget._id, { reason });
      setDeleteTarget(null);
      setDeleteReason('');
      load();
    } catch (err) {
      setDeleteError(apiErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('salesInquiries.title')}</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('salesInquiries.new')}</button>
      </div>

      {listError && <p className="form-error">{listError}</p>}

      <div className="toolbar">
        <input placeholder={t('salesInquiries.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 300 }} />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">{t('salesInquiries.allStatuses')}</option>
          {SALES_INQUIRY_STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : data.data.length === 0 ? (
        <EmptyState message={t('salesInquiries.empty')} />
      ) : (
        <>
          <table className="data-table">
            <thead>
              <tr><th>{t('salesInquiries.col.inquiryNumber')}</th><th>{t('salesInquiries.col.contact')}</th><th>{t('salesInquiries.col.phone')}</th><th>{t('salesInquiries.col.product')}</th><th>{t('salesInquiries.col.expectedPrice')}</th><th>{t('salesInquiries.col.mrp')}</th><th>{t('salesInquiries.col.hrMartPrice')}</th><th>{t('salesInquiries.col.priority')}</th><th>{t('common.status')}</th><th>{t('salesInquiries.col.followUp')}</th><th>{t('common.actions')}</th></tr>
            </thead>
            <tbody>
              {data.data.map((inq) => (
                <tr key={inq._id}>
                  <td><Link to={`/sales-inquiries/${inq._id}`}>{inq.inquiryNumber}</Link></td>
                  <td>{inq.contactName}{inq.company ? ` (${inq.company})` : ''}</td>
                  <td>{inq.phone}</td>
                  <td>{inq.productName}{inq.productId ? ` [${inq.productId}]` : ''}</td>
                  <td>{inq.expectedPrice != null ? formatCurrency(inq.expectedPrice) : '-'}</td>
                  <td>{inq.mrp != null ? formatCurrency(inq.mrp) : '-'}</td>
                  <td>{inq.hrMartPrice != null ? formatCurrency(inq.hrMartPrice) : '-'}</td>
                  <td>{inq.priority}</td>
                  <td>
                    {inq.status === 'Converted' ? (
                      <StatusBadge status={inq.status} />
                    ) : (
                      <select value={inq.status} onChange={(e) => handleStatusChange(inq, e.target.value)}>
                        {SALES_INQUIRY_STATUS.filter((s) => s !== 'Converted').map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    )}
                  </td>
                  <td>{formatDate(inq.followUpDate)}</td>
                  <td>
                    <Link className="btn btn-sm btn-secondary" to={`/sales-inquiries/${inq._id}`}>{t('salesInquiries.view')}</Link>{' '}
                    {inq.status !== 'Converted' ? (
                      <>
                        <button className="btn btn-sm btn-secondary" onClick={() => setEditing(inq)}>{t('common.edit')}</button>{' '}
                        <button className="btn btn-sm btn-primary" onClick={() => setConvertTarget(inq)}>{t('salesInquiries.convertToBuyer')}</button>
                      </>
                    ) : (
                      inq.convertedToBuyer && <Link className="btn btn-sm btn-secondary" to={`/buyers/${inq.convertedToBuyer._id}`}>{t('salesInquiries.viewBuyer')}</Link>
                    )}{' '}
                    {canDeleteInquiry && (
                      <button className="btn btn-sm btn-danger" onClick={() => { setDeleteTarget(inq); setDeleteReason(''); setDeleteError(''); }}>{t('common.delete')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={data.pagination.page} totalPages={data.pagination.totalPages} onChange={setPage} />
        </>
      )}

      {showForm && <SalesInquiryForm onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />}
      {editing && <SalesInquiryForm inquiry={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {convertTarget && (
        <ConfirmDialog
          title={t('salesInquiries.convertConfirmTitle')}
          message={actionError || t('salesInquiries.convertConfirmMessage', { name: convertTarget.contactName })}
          confirmLabel={t('salesInquiries.convert')}
          onConfirm={handleConvert}
          onCancel={() => { setConvertTarget(null); setActionError(''); }}
        />
      )}
      {deleteTarget && (
        <Modal title={t('salesInquiries.deleteConfirmTitle')} onClose={() => { setDeleteTarget(null); setDeleteReason(''); setDeleteError(''); }}>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <p>{t('salesInquiries.deleteConfirmMessage', { name: deleteTarget.contactName })}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setDeleteTarget(null); setDeleteReason(''); setDeleteError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleDelete} disabled={deleting || !deleteReason.trim()}>
              {deleting ? t('common.saving') : t('common.delete')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
