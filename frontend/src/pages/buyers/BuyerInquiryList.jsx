import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { buyerApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import Modal from '../../components/common/Modal';
import { formatCurrency } from '../../utils/format';
import { BUYER_ENQUIRY_STATUS } from '../../utils/constants';
import BuyerInquiryForm from './BuyerInquiryForm';
import { useAuth } from '../../context/AuthContext';

export default function BuyerInquiryList() {
  const { can, t } = useAuth();
  // Global Delete Management System, Phase 1: Admin-only by default - see
  // InvoiceList.jsx's own canDeleteInvoice for why this is a Role &
  // Permission module check, not a hardcoded role list.
  const canDeleteEnquiry = can('buyerEnquiries', 'singleDelete');
  const [data, setData] = useState({ data: [], pagination: { page: 1, totalPages: 1 } });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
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
    buyerApi
      .listEnquiries({ search, status, page, limit: 15 })
      .then((res) => setData(res.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [page, status]);
  useEffect(() => {
    const t = setTimeout(() => { setPage(1); load(); }, 350);
    return () => clearTimeout(t);
  }, [search]);

  async function handleStatusChange(enquiry, newStatus) {
    setListError('');
    try {
      await buyerApi.updateEnquiryStatus(enquiry._id, newStatus);
      load();
    } catch (err) {
      setListError(apiErrorMessage(err));
    }
  }

  async function handleConvert() {
    setActionError('');
    try {
      await buyerApi.convertEnquiryToBuyer(convertTarget._id);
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
      await buyerApi.deleteEnquiry(deleteTarget._id, { reason });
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
        <h1>{t('buyerInquiries.title')}</h1>
        <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('buyerInquiries.new')}</button>
      </div>

      {listError && <p className="form-error">{listError}</p>}

      <div className="toolbar">
        <input placeholder={t('buyerInquiries.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 300 }} />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">{t('buyerInquiries.allStatuses')}</option>
          {BUYER_ENQUIRY_STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
      </div>

      {loading ? (
        <LoadingState />
      ) : error ? (
        <ErrorState message={error} onRetry={load} />
      ) : data.data.length === 0 ? (
        <EmptyState message={t('buyerInquiries.empty')} />
      ) : (
        <>
          <table className="data-table">
            <thead>
              <tr><th>{t('buyerInquiries.col.buyer')}</th><th>{t('buyerInquiries.col.phone')}</th><th>{t('buyerInquiries.col.product')}</th><th>{t('buyerInquiries.col.expectedPrice')}</th><th>{t('buyerInquiries.col.mrp')}</th><th>{t('buyerInquiries.col.hrMartPrice')}</th><th>{t('buyerInquiries.col.priority')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr>
            </thead>
            <tbody>
              {data.data.map((enq) => (
                <tr key={enq._id}>
                  <td><Link to={`/buyer-inquiries/${enq._id}`}>{enq.buyerName}{enq.companyName ? ` (${enq.companyName})` : ''}</Link></td>
                  <td>{enq.phone}</td>
                  <td>{enq.productName}{enq.productId ? ` [${enq.productId}]` : ''}</td>
                  <td>{enq.expectedPrice != null ? formatCurrency(enq.expectedPrice) : '-'}</td>
                  <td>{enq.mrp != null ? formatCurrency(enq.mrp) : '-'}</td>
                  <td>{enq.hrMartPrice != null ? formatCurrency(enq.hrMartPrice) : '-'}</td>
                  <td>{enq.priority}</td>
                  <td>
                    {enq.status === 'Converted' ? (
                      <StatusBadge status={enq.status} />
                    ) : (
                      <select value={enq.status} onChange={(e) => handleStatusChange(enq, e.target.value)}>
                        {BUYER_ENQUIRY_STATUS.filter((s) => s !== 'Converted').map((s) => <option key={s} value={s}>{s}</option>)}
                      </select>
                    )}
                  </td>
                  <td>
                    <Link className="btn btn-sm btn-secondary" to={`/buyer-inquiries/${enq._id}`}>{t('buyerInquiries.view')}</Link>{' '}
                    {enq.status !== 'Converted' ? (
                      <>
                        <button className="btn btn-sm btn-secondary" onClick={() => setEditing(enq)}>{t('common.edit')}</button>{' '}
                        <button className="btn btn-sm btn-primary" onClick={() => setConvertTarget(enq)}>{t('buyerInquiries.convertToBuyer')}</button>
                      </>
                    ) : (
                      enq.convertedToBuyer && <Link className="btn btn-sm btn-secondary" to={`/buyers/${enq.convertedToBuyer._id}`}>{t('buyerInquiries.viewBuyer')}</Link>
                    )}{' '}
                    {canDeleteEnquiry && (
                      <button className="btn btn-sm btn-danger" onClick={() => { setDeleteTarget(enq); setDeleteReason(''); setDeleteError(''); }}>{t('common.delete')}</button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={data.pagination.page} totalPages={data.pagination.totalPages} onChange={setPage} />
        </>
      )}

      {showForm && <BuyerInquiryForm onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />}
      {editing && <BuyerInquiryForm enquiry={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); load(); }} />}
      {convertTarget && (
        <ConfirmDialog
          title={t('buyerInquiries.convertConfirmTitle')}
          message={actionError || t('buyerInquiries.convertConfirmMessage', { name: convertTarget.buyerName })}
          confirmLabel={t('buyerInquiries.convert')}
          onConfirm={handleConvert}
          onCancel={() => { setConvertTarget(null); setActionError(''); }}
        />
      )}
      {deleteTarget && (
        <Modal title={t('buyerInquiries.deleteConfirmTitle')} onClose={() => { setDeleteTarget(null); setDeleteReason(''); setDeleteError(''); }}>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <p>{t('buyerInquiries.deleteConfirmMessage', { name: deleteTarget.buyerName })}</p>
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
