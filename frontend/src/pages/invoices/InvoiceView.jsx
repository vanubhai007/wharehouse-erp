import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { invoiceApi, paymentApi } from '../../api/endpoints';
import { apiErrorMessage, downloadAuthenticated } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';
import PaymentFormModal from './PaymentFormModal';
import OwnerAllocationPanel from './OwnerAllocationPanel';
import CombinedDispatchPanel from './CombinedDispatchPanel';

export default function InvoiceView() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { user, can, t } = useAuth();
  const canVoidPayment = user?.role === 'Admin';
  const canVoidInvoice = ['Admin', 'Accounts'].includes(user?.role);
  // Bug fix: POST /payments is Admin/Accounts-only (routes/paymentRoutes.js's
  // canManage) - narrower than invoice creation, which also allows
  // Sales/Buyer Manager. "Record Payment" was shown to every role with no
  // gate, so e.g. a Sales/Buyer Manager could open the form only to have
  // it 403 on submit.
  const canRecordPayment = ['Admin', 'Accounts'].includes(user?.role);
  // Permanent Invoice Delete: governed by the Role & Permission module
  // (Manage Permissions), unlike Void above which stays on its own
  // hardcoded role check - see invoiceRoutes.js for why.
  const canDeleteInvoice = can('invoices', 'singleDelete');

  const [invoice, setInvoice] = useState(null);
  const [payments, setPayments] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [showPaymentForm, setShowPaymentForm] = useState(false);
  const [actionError, setActionError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  const [voidInvoiceConfirm, setVoidInvoiceConfirm] = useState(false);
  const [invoiceVoidReason, setInvoiceVoidReason] = useState('');
  const [voidingInvoice, setVoidingInvoice] = useState(false);
  const [invoiceVoidError, setInvoiceVoidError] = useState('');

  const [voidPaymentTarget, setVoidPaymentTarget] = useState(null);
  const [paymentVoidReason, setPaymentVoidReason] = useState('');
  const [voidingPayment, setVoidingPayment] = useState(false);
  const [paymentVoidError, setPaymentVoidError] = useState('');

  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  function load() {
    setLoading(true);
    Promise.all([invoiceApi.get(id), paymentApi.list({ invoice: id })])
      .then(([invRes, payRes]) => {
        setInvoice(invRes.data.data);
        setPayments(payRes.data.data);
      })
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  async function handleDownload(mode, format = 'a4') {
    setActionError('');
    try {
      await downloadAuthenticated(invoiceApi.pdfPath(id, format), `${invoice.invoiceNumber}-${format}.pdf`, mode);
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleDownloadReceipt(paymentId, label) {
    setActionError('');
    try {
      await downloadAuthenticated(paymentApi.receiptPath(paymentId), `${label}.pdf`, 'view');
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleVoidInvoice() {
    const reason = invoiceVoidReason.trim();
    if (!reason) {
      setInvoiceVoidError(t('common.reasonRequired'));
      return;
    }
    setVoidingInvoice(true);
    setInvoiceVoidError('');
    try {
      const res = await invoiceApi.void(id, { reason });
      const warnings = res.data.warnings;
      setVoidInvoiceConfirm(false);
      setInvoiceVoidReason('');
      setSuccessMessage(
        warnings && warnings.length > 0
          ? t('invoices.view.voidedWithWarnings', { warnings: warnings.join(' ') })
          : t('invoices.view.voidedSuccess')
      );
      load();
    } catch (err) {
      setInvoiceVoidError(apiErrorMessage(err));
    } finally {
      setVoidingInvoice(false);
    }
  }

  async function handleVoidPayment() {
    const reason = paymentVoidReason.trim();
    if (!reason) {
      setPaymentVoidError(t('common.reasonRequired'));
      return;
    }
    setVoidingPayment(true);
    setPaymentVoidError('');
    try {
      await paymentApi.void(voidPaymentTarget._id, { reason });
      setVoidPaymentTarget(null);
      setPaymentVoidReason('');
      setSuccessMessage(t('invoices.view.paymentVoidedSuccess'));
      load();
    } catch (err) {
      setPaymentVoidError(apiErrorMessage(err));
    } finally {
      setVoidingPayment(false);
    }
  }

  // Permanent delete: unlike every other action on this page, the record
  // is gone afterwards, so there is nothing left here to reload - navigate
  // back to the list instead. A dependency conflict (409) is shown inline
  // in the confirm modal, exactly like every other error path on this page.
  async function handleDeleteInvoice() {
    const reason = deleteReason.trim();
    if (!reason) {
      setDeleteError(t('common.reasonRequired'));
      return;
    }
    setDeleting(true);
    setDeleteError('');
    try {
      await invoiceApi.deleteInvoice(id, { reason });
      navigate('/invoices');
    } catch (err) {
      setDeleteError(apiErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!invoice) return null;
  const balance = invoice.grandTotal - invoice.amountPaid;
  // Defensive fallback, same pattern already used for Payment.status below -
  // a document written before this status field existed would otherwise be
  // read as `undefined` rather than its real default of 'Active'.
  const invoiceStatus = invoice.status || 'Active';
  const cancellationReason = invoice.voidReason || invoice.cancelReason;
  const cancellationBy = invoice.voidedBy?.name || invoice.cancelledBy?.name;
  const cancellationAt = invoice.voidedAt || invoice.cancelledAt;

  return (
    <div className="page">
      {actionError && <p className="form-error">{actionError}</p>}
      {successMessage && <p style={{ color: 'var(--color-success)' }}>{successMessage}</p>}
      <div className="page-header">
        <div>
          <h1>{invoice.invoiceNumber}</h1>
          <p>
            {invoice.type} · {formatDate(invoice.invoiceDate)}{' '}
            {invoice.type === 'Invoice' && <StatusBadge status={invoice.paymentStatus} />}{' '}
            {invoiceStatus !== 'Active' && <StatusBadge status={invoiceStatus} />}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn btn-secondary" onClick={() => handleDownload('view', 'a4')}>{t('invoices.view.viewA4')}</button>
          <button className="btn btn-secondary" onClick={() => handleDownload('download', 'a4')}>{t('invoices.view.downloadA4')}</button>
          <button className="btn btn-secondary" onClick={() => handleDownload('view', 'a5')}>{t('invoices.view.viewA5')}</button>
          <button className="btn btn-secondary" onClick={() => handleDownload('download', 'a5')}>{t('invoices.view.downloadA5')}</button>
          {invoice.type === 'Invoice' && invoiceStatus === 'Active' && balance > 0 && canRecordPayment && (
            <button className="btn btn-primary" onClick={() => setShowPaymentForm(true)}>{t('invoices.recordPayment')}</button>
          )}
          {invoice.type === 'Invoice' && canVoidInvoice && invoiceStatus === 'Active' && (
            <button className="btn btn-danger" onClick={() => setVoidInvoiceConfirm(true)}>{t('invoices.voidInvoice')}</button>
          )}
          {canDeleteInvoice && (
            <button className="btn btn-danger" onClick={() => setDeleteConfirm(true)}>{t('invoices.deleteInvoice')}</button>
          )}
        </div>
      </div>

      {invoiceStatus !== 'Active' && (
        <div className="card" style={{ marginTop: 16, borderColor: 'var(--color-danger)' }} data-testid="cancellation-details">
          <h4>{invoice.type === 'Invoice' ? t('invoices.view.voidDetailsTitle') : t('invoices.view.cancelDetailsTitle')}</h4>
          <p>{t('invoices.view.cancellationReason', { reason: cancellationReason || '-' })}</p>
          <p>{t('invoices.view.cancellationBy', { name: cancellationBy || '-' })}</p>
          <p>{t('invoices.view.cancellationAt', { date: cancellationAt ? formatDate(cancellationAt) : '-' })}</p>
        </div>
      )}

      <div className="form-grid">
        <div className="card">
          <h4>{t('invoices.view.billTo')}</h4>
          <p>{invoice.buyerSnapshot?.name}</p>
          <p>{invoice.buyerSnapshot?.address}</p>
          <p>{invoice.buyerSnapshot?.phone}</p>
          <p>{t('invoices.view.gstin', { gstin: invoice.buyerSnapshot?.gstin || '-' })}</p>
        </div>
        <div className="card">
          <h4>{t('invoices.view.totals')}</h4>
          <p>{t('invoices.view.subtotal', { amount: formatCurrency(invoice.subtotal) })}</p>
          <p>{t('invoices.view.discount', { amount: formatCurrency(invoice.discountTotal) })}</p>
          <p>{t('invoices.view.taxableAmount', { amount: formatCurrency(invoice.taxableAmount) })}</p>
          <p>{t('invoices.view.gst', { amount: formatCurrency(invoice.gstAmount) })}</p>
          <p style={{ fontWeight: 700 }}>{t('invoices.view.grandTotal', { amount: formatCurrency(invoice.grandTotal) })}</p>
          {invoice.type === 'Invoice' && (
            <>
              <p>{t('invoices.view.amountPaid', { amount: formatCurrency(invoice.amountPaid) })}</p>
              <p style={{ fontWeight: 700 }}>{t('invoices.view.balanceDue', { amount: formatCurrency(balance) })}</p>
            </>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h4>{t('invoices.view.lineItems')}</h4>
        <table className="data-table">
          <thead><tr><th>{t('invoices.view.col.description')}</th><th>{t('invoices.view.col.qty')}</th><th>{t('invoices.view.col.unitPrice')}</th><th>{t('invoices.view.col.discount')}</th><th>{t('invoices.view.col.gstPercent')}</th><th>{t('invoices.view.col.total')}</th></tr></thead>
          <tbody>
            {invoice.lineItems.map((li, idx) => (
              <tr key={idx}>
                <td>{li.description}</td><td>{li.quantity}</td><td>{formatCurrency(li.unitPrice)}</td>
                <td>{formatCurrency(li.discount)}</td><td>{li.gstPercent}%</td><td>{formatCurrency(li.lineTotal)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {invoice.type === 'Invoice' && (
        <div className="card" style={{ marginTop: 16 }}>
          <h4>{t('invoices.view.paymentHistory')}</h4>
          {payments.length === 0 ? <p>{t('invoices.view.noPayments')}</p> : (
            <table className="data-table">
              <thead><tr><th>{t('invoices.view.col.date')}</th><th>{t('invoices.view.col.amount')}</th><th>{t('invoices.view.col.mode')}</th><th>{t('invoices.view.col.reference')}</th><th>{t('common.status')}</th><th>{t('common.actions')}</th></tr></thead>
              <tbody>
                {payments.map((p) => (
                  <tr key={p._id}>
                    <td>{formatDate(p.date)}</td><td>{formatCurrency(p.amount)}</td><td>{p.mode}</td><td>{p.referenceNumber || '-'}</td>
                    <td><StatusBadge status={p.status || 'Active'} /></td>
                    <td>
                      <button className="btn btn-sm btn-secondary" onClick={() => handleDownloadReceipt(p._id, `receipt-${p._id}`)}>{t('invoices.view.download')}</button>{' '}
                      {canVoidPayment && (p.status || 'Active') === 'Active' && (
                        <button className="btn btn-sm btn-danger" onClick={() => setVoidPaymentTarget(p)}>{t('invoices.view.void')}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {invoice.type === 'Invoice' && <OwnerAllocationPanel invoiceId={id} payments={payments} />}
      {invoice.type === 'Invoice' && invoiceStatus === 'Active' && <CombinedDispatchPanel invoiceId={id} />}

      {showPaymentForm && (
        <PaymentFormModal
          invoiceId={id}
          maxAmount={balance}
          onClose={() => setShowPaymentForm(false)}
          onSaved={() => { setShowPaymentForm(false); load(); }}
        />
      )}

      {voidInvoiceConfirm && (
        <Modal title={t('invoices.view.voidInvoiceTitle')} onClose={() => { setVoidInvoiceConfirm(false); setInvoiceVoidReason(''); setInvoiceVoidError(''); }}>
          {invoiceVoidError && <p className="form-error">{invoiceVoidError}</p>}
          <p>{t('invoices.view.voidInvoiceBody')}</p>
          {payments.some((p) => (p.status || 'Active') === 'Active') && (
            <p className="form-error">{t('invoices.view.voidInvoiceActivePaymentsWarning')}</p>
          )}
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={invoiceVoidReason} onChange={(e) => setInvoiceVoidReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setVoidInvoiceConfirm(false); setInvoiceVoidReason(''); setInvoiceVoidError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleVoidInvoice} disabled={voidingInvoice || !invoiceVoidReason.trim()}>
              {voidingInvoice ? t('invoices.view.voiding') : t('invoices.voidInvoice')}
            </button>
          </div>
        </Modal>
      )}

      {voidPaymentTarget && (
        <Modal title={t('invoices.view.voidPaymentTitle')} onClose={() => { setVoidPaymentTarget(null); setPaymentVoidReason(''); setPaymentVoidError(''); }}>
          {paymentVoidError && <p className="form-error">{paymentVoidError}</p>}
          <p>
            {t('invoices.view.voidPaymentBody', {
              amount: formatCurrency(voidPaymentTarget.amount),
              date: formatDate(voidPaymentTarget.date),
            })}
          </p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={paymentVoidReason} onChange={(e) => setPaymentVoidReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setVoidPaymentTarget(null); setPaymentVoidReason(''); setPaymentVoidError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleVoidPayment} disabled={voidingPayment || !paymentVoidReason.trim()}>
              {voidingPayment ? t('invoices.view.voiding') : t('invoices.view.voidPayment')}
            </button>
          </div>
        </Modal>
      )}

      {deleteConfirm && (
        <Modal title={t('invoices.view.deleteInvoiceTitle')} onClose={() => { setDeleteConfirm(false); setDeleteReason(''); setDeleteError(''); }}>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <p className="form-error">{t('invoices.view.deleteInvoiceBody')}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setDeleteConfirm(false); setDeleteReason(''); setDeleteError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleDeleteInvoice} disabled={deleting || !deleteReason.trim()}>
              {deleting ? t('common.saving') : t('invoices.deleteInvoice')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
