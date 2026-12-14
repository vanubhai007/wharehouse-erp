import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { salesInquiryApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import Modal from '../../components/common/Modal';
import { formatCurrency, formatDate, formatDateTime } from '../../utils/format';
import { FOLLOW_UP_OUTCOMES } from '../../utils/constants';
import { safeImageSrc } from '../../utils/safeUrl';
import SalesInquiryForm from './SalesInquiryForm';
import { useAuth } from '../../context/AuthContext';

const WHATSAPP_STATUS_COLOR = { NotSent: 'grey', DemoSent: 'orange', Sent: 'green', Failed: 'red' };

export default function SalesInquiryDetail() {
  const { can, t } = useAuth();
  const canDeleteInquiry = can('salesInquiries', 'singleDelete');
  const { id } = useParams();
  const navigate = useNavigate();
  const [inquiry, setInquiry] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [convertConfirm, setConvertConfirm] = useState(false);
  const [actionError, setActionError] = useState('');
  const [outcome, setOutcome] = useState('');
  const [outcomeNotes, setOutcomeNotes] = useState('');
  const [savingOutcome, setSavingOutcome] = useState(false);
  const [outcomeError, setOutcomeError] = useState('');
  const [alerts, setAlerts] = useState([]);
  const [retryingId, setRetryingId] = useState(null);
  const [alertError, setAlertError] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  function load() {
    setLoading(true);
    salesInquiryApi
      .get(id)
      .then((res) => {
        setInquiry(res.data.data);
        setOutcome(res.data.data.followUpOutcome || '');
        setOutcomeNotes(res.data.data.notes || '');
      })
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
    salesInquiryApi.listAlerts(id).then((res) => setAlerts(res.data.data)).catch(() => setAlerts([]));
  }
  useEffect(load, [id]);

  async function handleRetryWhatsApp(alertId) {
    setAlertError('');
    setRetryingId(alertId);
    try {
      await salesInquiryApi.retryWhatsAppAlert(id, alertId);
      load();
    } catch (err) {
      setAlertError(apiErrorMessage(err));
    } finally {
      setRetryingId(null);
    }
  }

  async function handleSaveOutcome() {
    setOutcomeError('');
    if (!outcome) {
      setOutcomeError(t('salesInquiries.followUp.outcomeRequired'));
      return;
    }
    setSavingOutcome(true);
    try {
      await salesInquiryApi.recordFollowUpOutcome(id, { outcome, notes: outcomeNotes });
      load();
    } catch (err) {
      setOutcomeError(apiErrorMessage(err));
    } finally {
      setSavingOutcome(false);
    }
  }

  async function handleConvert() {
    setActionError('');
    try {
      await salesInquiryApi.convertToBuyer(id);
      setConvertConfirm(false);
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
      await salesInquiryApi.deleteInquiry(id, { reason });
      navigate('/sales-inquiries');
    } catch (err) {
      setDeleteError(apiErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!inquiry) return null;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{inquiry.inquiryNumber}</h1>
          <p style={{ color: 'var(--color-text-muted)' }}>
            <StatusBadge status={inquiry.status} /> · {t('salesInquiries.priority')} {inquiry.priority} · {t('salesInquiries.source')} {inquiry.source}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Link className="btn btn-secondary" to="/sales-inquiries">{t('salesInquiries.backToList')}</Link>
          {inquiry.status !== 'Converted' && (
            <>
              <button className="btn btn-secondary" onClick={() => setEditing(true)}>{t('common.edit')}</button>
              <button className="btn btn-primary" onClick={() => setConvertConfirm(true)}>{t('salesInquiries.convertToBuyer')}</button>
            </>
          )}
          {inquiry.convertedToBuyer && (
            <Link className="btn btn-secondary" to={`/buyers/${inquiry.convertedToBuyer._id}`}>{t('salesInquiries.viewBuyer')}</Link>
          )}
          {canDeleteInquiry && (
            <button className="btn btn-danger" onClick={() => setDeleteConfirm(true)}>{t('common.delete')}</button>
          )}
        </div>
      </div>

      <div className="form-grid">
        <div className="card">
          <h4>{t('salesInquiries.contactInfo')}</h4>
          <p><strong>{t('salesInquiries.contactPerson')}</strong> {inquiry.contactName}</p>
          <p><strong>{t('salesInquiries.company')}</strong> {inquiry.company || '-'}</p>
          <p><strong>{t('salesInquiries.phone')}</strong> {inquiry.phone}</p>
          <p><strong>{t('salesInquiries.email')}</strong> {inquiry.email || '-'}</p>
          <p><strong>{t('salesInquiries.address')}</strong> {inquiry.address || '-'}</p>
          <p><strong>{t('salesInquiries.source')}</strong> {inquiry.source}</p>
          {inquiry.assignedTo && <p><strong>{t('salesInquiries.assignedTo')}</strong> {inquiry.assignedTo.name} ({inquiry.assignedTo.role})</p>}
        </div>

        <div className="card">
          <h4>{t('salesInquiries.productInfo')}</h4>
          <p><strong>{t('salesInquiries.productName')}</strong> {inquiry.productName}</p>
          <p><strong>{t('salesInquiries.productId')}</strong> {inquiry.productId || '-'}</p>
          {inquiry.item && (
            <div className="item-picker-selected" style={{ marginBottom: 10 }}>
              {safeImageSrc(inquiry.item.mainPhoto?.url) ? (
                <img src={safeImageSrc(inquiry.item.mainPhoto?.url)} alt={inquiry.item.name} />
              ) : (
                <span className="item-picker-thumb-placeholder" />
              )}
              <div className="item-picker-selected-info">
                <Link to={`/inventory/${inquiry.item._id}`}><strong>{inquiry.item.itemId}</strong></Link> — {inquiry.item.name}
                {inquiry.item.category && <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{inquiry.item.category}</div>}
              </div>
            </div>
          )}
          <p><strong>{t('salesInquiries.quantity')}</strong> {inquiry.quantity}</p>
          <p><strong>{t('salesInquiries.expectedPriceBudget')}</strong> {inquiry.expectedPrice != null ? formatCurrency(inquiry.expectedPrice) : '-'}</p>
          <p><strong>{t('salesInquiries.mrp')}</strong> {inquiry.mrp != null ? formatCurrency(inquiry.mrp) : '-'}</p>
          <p><strong>{t('salesInquiries.hrMartPrice')}</strong> {inquiry.hrMartPrice != null ? formatCurrency(inquiry.hrMartPrice) : '-'}</p>
          {inquiry.item && (
            <p><strong>{t('customers.form.salesAgent')}</strong> {inquiry.salesAgent?.name || t('salesInquiries.followUp.noAgentLinked')}</p>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h4>{t('salesInquiries.tracking')}</h4>
        <div className="form-grid">
          <p><strong>{t('salesInquiries.followUpDate')}</strong> {formatDate(inquiry.followUpDate)}</p>
          <p><strong>{t('salesInquiries.created')}</strong> {formatDateTime(inquiry.createdAt)}</p>
          <p><strong>{t('salesInquiries.lastUpdated')}</strong> {formatDateTime(inquiry.updatedAt)}</p>
        </div>
        <p><strong>{t('salesInquiries.notesAndRequirements')}</strong></p>
        <p style={{ whiteSpace: 'pre-wrap' }}>{inquiry.notes || '-'}</p>
      </div>

      {(inquiry.matchedItem || inquiry.status === 'Waiting for Stock' || inquiry.status === 'Newly Available') && (
        <div className="card" style={{ marginTop: 16 }}>
          <h4>{t('salesInquiries.followUp.stockMatchTitle')}</h4>
          <div className="form-grid">
            <p><strong>{t('dashboard.stockLeads.col.matchedItem')}</strong> {inquiry.matchedItem ? (inquiry.matchedItem.itemId || inquiry.matchedItem.sku || inquiry.matchedItem.name) : '-'}</p>
            <p><strong>{t('dashboard.stockLeads.col.matchType')}</strong> {inquiry.matchType || '-'}</p>
            <p><strong>{t('salesInquiries.followUp.manualReview')}</strong> {inquiry.needsManualReview ? t('common.yes') : t('common.no')}</p>
          </div>
          {inquiry.matchReason && <p style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>{inquiry.matchReason}</p>}
        </div>
      )}

      {alerts.length > 0 && (
        <div className="card" style={{ marginTop: 16 }}>
          <h4>{t('salesInquiries.whatsapp.title')}</h4>
          {alertError && <p className="form-error">{alertError}</p>}
          {alerts.map((a) => (
            <div key={a._id} style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, flexWrap: 'wrap' }}>
              <span className={`badge badge-${WHATSAPP_STATUS_COLOR[a.whatsapp.status] || 'grey'}`}>{t(`salesInquiries.whatsapp.status.${a.whatsapp.status}`)}</span>
              <span style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>{t('salesInquiries.whatsapp.attempts', { count: a.whatsapp.attempts })}</span>
              <span style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>{formatDateTime(a.whatsapp.sentAt || a.createdAt)}</span>
              {a.whatsapp.status === 'Failed' && (
                <button className="btn btn-sm btn-secondary" disabled={retryingId === a._id} onClick={() => handleRetryWhatsApp(a._id)}>
                  {retryingId === a._id ? t('common.saving') : t('salesInquiries.whatsapp.retry')}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      <div className="card" style={{ marginTop: 16 }}>
        <h4>{t('salesInquiries.followUp.title')}</h4>
        {inquiry.followUpOutcome && (
          <p style={{ color: 'var(--color-text-muted)', fontSize: 13 }}>
            {t('salesInquiries.followUp.lastRecorded', { outcome: inquiry.followUpOutcome })} - {formatDateTime(inquiry.followUpAt)}
          </p>
        )}
        {outcomeError && <p className="form-error">{outcomeError}</p>}
        <div className="form-grid">
          <div className="form-field">
            <label>{t('salesInquiries.followUp.outcomeLabel')}</label>
            <select value={outcome} onChange={(e) => setOutcome(e.target.value)}>
              <option value="">{t('salesInquiries.followUp.selectOutcome')}</option>
              {FOLLOW_UP_OUTCOMES.map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
        </div>
        <div className="form-field">
          <label>{t('salesInquiries.followUp.notesLabel')}</label>
          <textarea rows={2} value={outcomeNotes} onChange={(e) => setOutcomeNotes(e.target.value)} />
        </div>
        <button className="btn btn-primary btn-sm" onClick={handleSaveOutcome} disabled={savingOutcome}>
          {savingOutcome ? t('common.saving') : t('salesInquiries.followUp.save')}
        </button>
      </div>

      {editing && (
        <SalesInquiryForm
          inquiry={inquiry}
          onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); load(); }}
        />
      )}

      {convertConfirm && (
        <ConfirmDialog
          title={t('salesInquiries.convertConfirmTitle')}
          message={actionError || t('salesInquiries.convertConfirmMessage', { name: inquiry.contactName })}
          confirmLabel={t('salesInquiries.convert')}
          onConfirm={handleConvert}
          onCancel={() => { setConvertConfirm(false); setActionError(''); }}
        />
      )}

      {deleteConfirm && (
        <Modal title={t('salesInquiries.deleteConfirmTitle')} onClose={() => { setDeleteConfirm(false); setDeleteReason(''); setDeleteError(''); }}>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <p>{t('salesInquiries.deleteConfirmMessage', { name: inquiry.contactName })}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={deleteReason} onChange={(e) => setDeleteReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setDeleteConfirm(false); setDeleteReason(''); setDeleteError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleDelete} disabled={deleting || !deleteReason.trim()}>
              {deleting ? t('common.saving') : t('common.delete')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
