import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { buyerApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import Modal from '../../components/common/Modal';
import { formatCurrency, formatDate, formatDateTime } from '../../utils/format';
import { safeImageSrc } from '../../utils/safeUrl';
import BuyerInquiryForm from './BuyerInquiryForm';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

export default function BuyerInquiryDetail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { can, t } = useAuth();
  const canDeleteEnquiry = can('buyerEnquiries', 'singleDelete');
  const [enquiry, setEnquiry] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState(false);
  const [convertConfirm, setConvertConfirm] = useState(false);
  const [negotiateModal, setNegotiateModal] = useState(false);
  const [negotiatePrice, setNegotiatePrice] = useState('');
  const [negotiateNote, setNegotiateNote] = useState('');
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleteReason, setDeleteReason] = useState('');
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');

  function load() {
    setLoading(true);
    buyerApi
      .getEnquiry(id)
      .then((res) => setEnquiry(res.data.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  async function handleConvert() {
    setActionError('');
    try {
      await buyerApi.convertEnquiryToBuyer(id);
      setConvertConfirm(false);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleNegotiate() {
    if (!negotiatePrice) {
      setActionError(t('buyerInquiries.proposedPriceRequired'));
      return;
    }
    if (!isWholeRupee(negotiatePrice)) {
      setActionError(t('common.wholeRupeeError', { field: t('buyerInquiries.proposedPrice') }));
      return;
    }
    setSaving(true);
    setActionError('');
    try {
      await buyerApi.negotiate(id, { proposedPrice: Number(negotiatePrice), note: negotiateNote });
      setNegotiateModal(false);
      setNegotiatePrice('');
      setNegotiateNote('');
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    } finally {
      setSaving(false);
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
      await buyerApi.deleteEnquiry(id, { reason });
      navigate('/buyer-inquiries');
    } catch (err) {
      setDeleteError(apiErrorMessage(err));
    } finally {
      setDeleting(false);
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!enquiry) return null;

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <h1>{enquiry.buyerName}</h1>
          <p style={{ color: 'var(--color-text-muted)' }}>
            <StatusBadge status={enquiry.status} /> · {t('buyerInquiries.priorityLabel')} {enquiry.priority} · {t('buyerInquiries.sourceLabel')} {enquiry.source}
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Link className="btn btn-secondary" to="/buyer-inquiries">{t('buyerInquiries.backToList')}</Link>
          {enquiry.status !== 'Converted' && (
            <>
              <button className="btn btn-secondary" onClick={() => setEditing(true)}>{t('common.edit')}</button>
              <button className="btn btn-secondary" onClick={() => setNegotiateModal(true)}>{t('buyerInquiries.addOffer')}</button>
              <button className="btn btn-primary" onClick={() => setConvertConfirm(true)}>{t('buyerInquiries.convertToBuyer')}</button>
            </>
          )}
          {enquiry.convertedToBuyer && (
            <Link className="btn btn-secondary" to={`/buyers/${enquiry.convertedToBuyer._id}`}>{t('buyerInquiries.viewBuyer')}</Link>
          )}
          {canDeleteEnquiry && (
            <button className="btn btn-danger" onClick={() => setDeleteConfirm(true)}>{t('common.delete')}</button>
          )}
        </div>
      </div>

      <div className="form-grid">
        <div className="card">
          <h4>{t('buyerInquiries.buyerInfoHeading')}</h4>
          <p><strong>{t('buyerInquiries.buyerNameLabel')}</strong> {enquiry.buyerName}</p>
          <p><strong>{t('buyerInquiries.companyLabel')}</strong> {enquiry.companyName || '-'}</p>
          <p><strong>{t('buyerInquiries.phoneLabel')}</strong> {enquiry.phone}</p>
          <p><strong>{t('buyerInquiries.emailLabel')}</strong> {enquiry.email || '-'}</p>
          <p><strong>{t('buyerInquiries.addressLabel')}</strong> {enquiry.address || '-'}</p>
          {enquiry.buyer && <p><strong>{t('buyerInquiries.linkedBuyerRecordLabel')}</strong> <Link to={`/buyers/${enquiry.buyer._id}`}>{enquiry.buyer.buyerId}</Link></p>}
        </div>

        <div className="card">
          <h4>{t('buyerInquiries.productInfoHeading')}</h4>
          <p><strong>{t('buyerInquiries.productNameLabel')}</strong> {enquiry.productName}</p>
          <p><strong>{t('buyerInquiries.productIdLabel')}</strong> {enquiry.productId || '-'}</p>
          {enquiry.item && (
            <div className="item-picker-selected" style={{ marginBottom: 10 }}>
              {safeImageSrc(enquiry.item.mainPhoto?.url) ? (
                <img src={safeImageSrc(enquiry.item.mainPhoto?.url)} alt={enquiry.item.name} />
              ) : (
                <span className="item-picker-thumb-placeholder" />
              )}
              <div className="item-picker-selected-info">
                <Link to={`/inventory/${enquiry.item._id}`}><strong>{enquiry.item.itemId}</strong></Link> — {enquiry.item.name}
                {enquiry.item.category && <div style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{enquiry.item.category}</div>}
              </div>
            </div>
          )}
          <p><strong>{t('buyerInquiries.quantityLabel')}</strong> {enquiry.quantity}</p>
          <p><strong>{t('buyerInquiries.expectedBuyingPriceLabel')}</strong> {enquiry.expectedPrice != null ? formatCurrency(enquiry.expectedPrice) : '-'}</p>
          <p><strong>{t('buyerInquiries.mrpLabel')}</strong> {enquiry.mrp != null ? formatCurrency(enquiry.mrp) : '-'}</p>
          <p><strong>{t('buyerInquiries.hrMartPriceLabel')}</strong> {enquiry.hrMartPrice != null ? formatCurrency(enquiry.hrMartPrice) : '-'}</p>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h4>{t('buyerInquiries.trackingHeading')}</h4>
        <div className="form-grid">
          <p><strong>{t('buyerInquiries.followUpDateLabel')}</strong> {formatDate(enquiry.followUpDate)}</p>
          <p><strong>{t('buyerInquiries.createdLabel')}</strong> {formatDateTime(enquiry.createdAt)}</p>
          <p><strong>{t('buyerInquiries.lastUpdatedLabel')}</strong> {formatDateTime(enquiry.updatedAt)}</p>
        </div>
        <p><strong>{t('buyerInquiries.notesLabel')}</strong></p>
        <p style={{ whiteSpace: 'pre-wrap' }}>{enquiry.notes || '-'}</p>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h4>{t('buyerInquiries.negotiationHistoryHeading')}</h4>
        {(!enquiry.negotiationHistory || enquiry.negotiationHistory.length === 0) ? (
          <p>{t('buyerInquiries.noOffers')}</p>
        ) : (
          <table className="data-table">
            <thead><tr><th>{t('buyerInquiries.col.date')}</th><th>{t('buyerInquiries.proposedPrice')}</th><th>{t('buyerInquiries.note')}</th><th>{t('buyerInquiries.col.by')}</th></tr></thead>
            <tbody>
              {enquiry.negotiationHistory.map((h, idx) => (
                <tr key={idx}>
                  <td>{formatDateTime(h.at)}</td>
                  <td>{formatCurrency(h.proposedPrice)}</td>
                  <td>{h.note || '-'}</td>
                  <td>{h.by?.name || '-'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {editing && (
        <BuyerInquiryForm
          enquiry={enquiry}
          onClose={() => setEditing(false)}
          onSaved={() => { setEditing(false); load(); }}
        />
      )}

      {negotiateModal && (
        <Modal title={t('buyerInquiries.addOffer')} onClose={() => setNegotiateModal(false)}>
          {actionError && <p className="form-error">{actionError}</p>}
          <div className="form-field">
            <label>{t('buyerInquiries.proposedPrice')} <span className="required">*</span></label>
            <input type="number" min="0" step="1" value={negotiatePrice} onChange={(e) => setNegotiatePrice(e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.note')}</label>
            <textarea rows={2} value={negotiateNote} onChange={(e) => setNegotiateNote(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => setNegotiateModal(false)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleNegotiate} disabled={saving}>{saving ? t('common.saving') : t('buyerInquiries.addOffer')}</button>
          </div>
        </Modal>
      )}

      {convertConfirm && (
        <ConfirmDialog
          title={t('buyerInquiries.convertConfirmTitle')}
          message={actionError || t('buyerInquiries.convertConfirmMessage', { name: enquiry.buyerName })}
          confirmLabel={t('buyerInquiries.convert')}
          onConfirm={handleConvert}
          onCancel={() => { setConvertConfirm(false); setActionError(''); }}
        />
      )}

      {deleteConfirm && (
        <Modal title={t('buyerInquiries.deleteConfirmTitle')} onClose={() => { setDeleteConfirm(false); setDeleteReason(''); setDeleteError(''); }}>
          {deleteError && <p className="form-error">{deleteError}</p>}
          <p>{t('buyerInquiries.deleteConfirmMessage', { name: enquiry.buyerName })}</p>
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
