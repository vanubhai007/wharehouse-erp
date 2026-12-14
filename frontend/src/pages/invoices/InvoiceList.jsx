import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { invoiceApi } from '../../api/endpoints';
import { apiErrorMessage, downloadAuthenticated } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

const PAGE_SIZE = 15;

export default function InvoiceList() {
  const { user, can, t } = useAuth();
  // Combined Invoice creation: same static role gate as the backend's own
  // POST /invoices/combined (canManage) and the Direct Sale entry point.
  const canCreateCombined = ['Admin', 'Accounts', 'Sales/Buyer Manager'].includes(user?.role);
  // Permanent Invoice Delete: governed by the Role & Permission module -
  // see InvoiceView.jsx's own canDeleteInvoice for why this isn't a
  // hardcoded role check like Void.
  const canDeleteInvoice = can('invoices', 'singleDelete');
  const [invoices, setInvoices] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [type, setType] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [downloadError, setDownloadError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  function load() {
    setLoading(true);
    invoiceApi
      .list({ ...(type ? { type } : {}), ...(status ? { status } : {}) })
      .then((res) => setInvoices(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [type, status]);
  useEffect(() => setPage(1), [search, type, status]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return invoices;
    return invoices.filter((inv) =>
      [inv.invoiceNumber, inv.buyer?.businessName, inv.buyer?.name].some((v) => v && v.toLowerCase().includes(q))
    );
  }, [invoices, search]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageRows = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  async function handleDownload(inv) {
    setDownloadError('');
    try {
      await downloadAuthenticated(invoiceApi.pdfPath(inv._id), `${inv.invoiceNumber}.pdf`, 'view');
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    }
  }

  async function handleDeleteInvoice() {
    const reason = deleteReason.trim();
    if (!reason) {
      setDeleteError(t('common.reasonRequired'));
      return;
    }
    setDeleting(true);
    setDeleteError('');
    try {
      await invoiceApi.deleteInvoice(deleteTarget._id, { reason });
      setDeleteTarget(null);
      setDeleteReason('');
      setInvoices((prev) => prev.filter((inv) => inv._id !== deleteTarget._id));
    } catch (err) {
      setDeleteError(apiErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('invoices.list.title')}</h1>
        {canCreateCombined && (
          <Link className="btn btn-primary" to="/sales/combined">{t('invoices.list.createCombined')}</Link>
        )}
      </div>

      {downloadError && <p className="form-error">{downloadError}</p>}

      <div className="toolbar">
        <input placeholder={t('invoices.list.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280 }} />
        {/* Final Change Phase, Change 2: customer-facing Quotation creation
            is removed (the owner's decision: customers get a Final Invoice,
            not a Quotation) - but this filter option stays so any existing,
            historical Quotation-type invoice remains readable/findable. */}
        <select value={type} onChange={(e) => setType(e.target.value)}>
          <option value="">{t('invoices.list.allTypes')}</option>
          <option value="Invoice">{t('invoices.list.typeInvoices')}</option>
          <option value="Quotation">{t('invoices.list.typeQuotations')}</option>
        </select>
        <select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('invoices.list.allStatuses')}</option>
          <option value="Active">{t('status.active')}</option>
          <option value="Void">{t('status.void')}</option>
          <option value="Cancelled">{t('status.cancelled')}</option>
        </select>
      </div>

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : filtered.length === 0 ? (
        <EmptyState message={t('invoices.list.empty')} />
      ) : (
        <>
          <div className="table-responsive">
            <table className="data-table">
              <thead><tr><th>{t('invoices.list.col.number')}</th><th>{t('invoices.list.col.type')}</th><th>{t('invoices.list.col.buyer')}</th><th>{t('invoices.list.col.date')}</th><th>{t('invoices.list.col.grandTotal')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr></thead>
              <tbody>
                {pageRows.map((inv) => (
                  <tr key={inv._id}>
                    <td><Link to={`/invoices/${inv._id}`}>{inv.invoiceNumber}</Link></td>
                    <td>{inv.type}</td>
                    <td>{inv.buyer?.businessName || inv.buyer?.name}</td>
                    <td>{formatDate(inv.invoiceDate)}</td>
                    <td>{formatCurrency(inv.grandTotal)}</td>
                    <td>{inv.status !== 'Active' ? <StatusBadge status={inv.status} /> : inv.type === 'Invoice' ? <StatusBadge status={inv.paymentStatus} /> : '-'}</td>
                    <td>
                      <button className="btn btn-sm btn-secondary" onClick={() => handleDownload(inv)}>{t('invoices.list.viewPrintPdf')}</button>{' '}
                      {canDeleteInvoice && (
                        <button className="btn btn-sm btn-danger" onClick={() => { setDeleteTarget(inv); setDeleteReason(''); setDeleteError(''); }}>{t('invoices.deleteInvoice')}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="mobile-card-list">
            {pageRows.map((inv) => (
              <div className="mobile-card" key={inv._id}>
                <div className="mobile-card-title">
                  <Link to={`/invoices/${inv._id}`}>{inv.invoiceNumber}</Link>
                  {inv.status !== 'Active' ? <StatusBadge status={inv.status} /> : inv.type === 'Invoice' ? <StatusBadge status={inv.paymentStatus} /> : null}
                </div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('invoices.list.col.type')}</span><span className="mobile-card-value">{inv.type}</span></div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('invoices.list.col.buyer')}</span><span className="mobile-card-value">{inv.buyer?.businessName || inv.buyer?.name}</span></div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('invoices.list.col.date')}</span><span className="mobile-card-value">{formatDate(inv.invoiceDate)}</span></div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('invoices.list.col.grandTotal')}</span><span className="mobile-card-value">{formatCurrency(inv.grandTotal)}</span></div>
                <div className="mobile-card-actions">
                  <button className="btn btn-sm btn-secondary" onClick={() => handleDownload(inv)}>{t('invoices.list.viewPrintPdf')}</button>
                  {canDeleteInvoice && (
                    <button className="btn btn-sm btn-danger" onClick={() => { setDeleteTarget(inv); setDeleteReason(''); setDeleteError(''); }}>{t('invoices.deleteInvoice')}</button>
                  )}
                </div>
              </div>
            ))}
          </div>

          <Pagination page={page} totalPages={totalPages} onChange={setPage} />
        </>
      )}

      {deleteTarget && (
        <Modal title={t('invoices.view.deleteInvoiceTitle')} onClose={() => { setDeleteTarget(null); setDeleteReason(''); setDeleteError(''); }}>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <p className="form-error">{t('invoices.view.deleteInvoiceBody')}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setDeleteTarget(null); setDeleteReason(''); setDeleteError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleDeleteInvoice} disabled={deleting || !deleteReason.trim()}>
              {deleting ? t('common.saving') : t('invoices.deleteInvoice')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
