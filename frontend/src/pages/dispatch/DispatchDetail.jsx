import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { dispatchApi } from '../../api/endpoints';
import { apiErrorMessage, downloadAuthenticated } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import FileUpload from '../../components/common/FileUpload';
import { formatCurrency, formatDate } from '../../utils/format';
import { safeUrl } from '../../utils/safeUrl';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

export default function DispatchDetail() {
  const { t } = useAuth();
  const { id } = useParams();
  const [dispatch, setDispatch] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [dispatchModal, setDispatchModal] = useState(false);
  const [scheduleModal, setScheduleModal] = useState(false);
  const [deliverConfirm, setDeliverConfirm] = useState(false);
  const [closeConfirm, setCloseConfirm] = useState(false);
  const [transporterName, setTransporterName] = useState('');
  const [trackingReference, setTrackingReference] = useState('');
  const [outboundLogisticsCost, setOutboundLogisticsCost] = useState(0);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const [downloadError, setDownloadError] = useState('');

  function load() {
    setLoading(true);
    dispatchApi
      .get(id)
      .then((res) => {
        setDispatch(res.data.data);
        setTransporterName(res.data.data.transporterName || '');
        setTrackingReference(res.data.data.trackingReference || '');
        setOutboundLogisticsCost(res.data.data.outboundLogisticsCost || 0);
      })
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, [id]);

  async function handleSchedule() {
    setSaving(true);
    setActionError('');
    try {
      await dispatchApi.schedule(id, { transporterName, trackingReference });
      setScheduleModal(false);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleClose() {
    setActionError('');
    try {
      await dispatchApi.close(id);
      setCloseConfirm(false);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleMarkDispatched() {
    setActionError('');
    if (!isWholeRupee(outboundLogisticsCost)) {
      setActionError(t('common.wholeRupeeError', { field: t('dispatch.outboundLogisticsCostLabel') }));
      return;
    }
    setSaving(true);
    try {
      await dispatchApi.markDispatched(id, { transporterName, trackingReference, outboundLogisticsCost: Number(outboundLogisticsCost) });
      setDispatchModal(false);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleConfirmDelivery() {
    setActionError('');
    try {
      await dispatchApi.confirmDelivery(id);
      setDeliverConfirm(false);
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    }
  }

  async function handleDownload() {
    setDownloadError('');
    try {
      await downloadAuthenticated(dispatchApi.pdfPath(id), `${dispatch.dispatchNumber}.pdf`, 'view');
    } catch (err) {
      setDownloadError(apiErrorMessage(err));
    }
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!dispatch) return null;

  return (
    <div className="page">
      {downloadError && <p className="form-error">{downloadError}</p>}
      <div className="page-header">
        <div>
          <h1>{dispatch.dispatchNumber}</h1>
          <StatusBadge status={dispatch.status} />
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" onClick={handleDownload}>{t('dispatch.downloadNote')}</button>
          {dispatch.status === 'Pending' && (
            <button className="btn btn-secondary" onClick={() => setScheduleModal(true)}>{t('dispatch.schedule')}</button>
          )}
          {(dispatch.status === 'Pending' || dispatch.status === 'Scheduled') && (
            <button className="btn btn-primary" onClick={() => setDispatchModal(true)}>{t('dispatch.markDispatched')}</button>
          )}
          {dispatch.status === 'Dispatched' && (
            <button className="btn btn-primary" onClick={() => setDeliverConfirm(true)}>{t('dispatch.confirmDelivery')}</button>
          )}
          {dispatch.status === 'Delivered' && (
            <button className="btn btn-primary" onClick={() => setCloseConfirm(true)}>{t('dispatch.closeDispatch')}</button>
          )}
        </div>
      </div>

      <div className="form-grid">
        <div className="card">
          <h4>{t('dispatch.itemAndBuyer')}</h4>
          <p><strong>{t('dispatch.itemLabel')}</strong> {dispatch.item?.itemId} - {dispatch.item?.name}</p>
          <p><strong>{t('dispatch.buyerLabel')}</strong> {dispatch.buyer?.businessName || dispatch.buyer?.name}</p>
          <p><strong>{t('dispatch.deliveryAddress')}</strong> {dispatch.deliveryAddress}</p>
          <p><strong>{t('dispatch.contact')}</strong> {dispatch.deliveryContactName} {dispatch.deliveryContactPhone}</p>
        </div>
        <div className="card">
          <h4>{t('dispatch.logistics')}</h4>
          <p><strong>{t('dispatch.transporter')}</strong> {dispatch.transporterName || '-'}</p>
          <p><strong>{t('dispatch.trackingRef')}</strong> {dispatch.trackingReference || '-'}</p>
          <p><strong>{t('dispatch.scheduled')}</strong> {formatDate(dispatch.scheduledDate)}</p>
          <p><strong>{t('dispatch.dispatched')}</strong> {formatDate(dispatch.dispatchedDate)}</p>
          <p><strong>{t('dispatch.delivered')}</strong> {formatDate(dispatch.deliveredDate)}</p>
          <p><strong>{t('dispatch.outboundCost')}</strong> {formatCurrency(dispatch.outboundLogisticsCost)}</p>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h4>{t('dispatch.deliveryProof')}</h4>
        <ProofUploader dispatchId={id} initialFiles={dispatch.deliveryProof} onDone={load} />
      </div>

      {scheduleModal && (
        <Modal title={t('dispatch.scheduleModalTitle')} onClose={() => { setScheduleModal(false); setActionError(''); }}>
          {actionError && <p className="form-error">{actionError}</p>}
          <div className="form-grid">
            <div className="form-field"><label>{t('dispatch.transporterLabel')}</label><input value={transporterName} onChange={(e) => setTransporterName(e.target.value)} /></div>
            <div className="form-field"><label>{t('dispatch.trackingReferenceLabel')}</label><input value={trackingReference} onChange={(e) => setTrackingReference(e.target.value)} /></div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button className="btn btn-secondary" onClick={() => { setScheduleModal(false); setActionError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleSchedule} disabled={saving}>{saving ? t('common.saving') : t('dispatch.confirmSchedule')}</button>
          </div>
        </Modal>
      )}

      {dispatchModal && (
        <Modal title={t('dispatch.markDispatchedModalTitle')} onClose={() => { setDispatchModal(false); setActionError(''); }}>
          {actionError && <p className="form-error">{actionError}</p>}
          <div className="form-grid">
            <div className="form-field"><label>{t('dispatch.transporterLabel')}</label><input value={transporterName} onChange={(e) => setTransporterName(e.target.value)} /></div>
            <div className="form-field"><label>{t('dispatch.trackingReferenceLabel')}</label><input value={trackingReference} onChange={(e) => setTrackingReference(e.target.value)} /></div>
            <div className="form-field"><label>{t('dispatch.outboundLogisticsCostLabel')}</label><input type="number" min="0" step="1" value={outboundLogisticsCost} onChange={(e) => setOutboundLogisticsCost(e.target.value)} /></div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
            <button className="btn btn-secondary" onClick={() => { setDispatchModal(false); setActionError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleMarkDispatched} disabled={saving}>{saving ? t('common.saving') : t('dispatch.confirmDispatched')}</button>
          </div>
        </Modal>
      )}

      {deliverConfirm && (
        <ConfirmDialog
          title={t('dispatch.confirmDeliveryTitle')}
          message={actionError || t('dispatch.confirmDeliveryMessage')}
          confirmLabel={t('dispatch.confirmDelivery')}
          onConfirm={handleConfirmDelivery}
          onCancel={() => { setDeliverConfirm(false); setActionError(''); }}
        />
      )}

      {closeConfirm && (
        <ConfirmDialog
          title={t('dispatch.closeConfirmTitle')}
          message={actionError || t('dispatch.closeConfirmMessage')}
          confirmLabel={t('dispatch.closeDispatch')}
          onConfirm={handleClose}
          onCancel={() => { setCloseConfirm(false); setActionError(''); }}
        />
      )}
    </div>
  );
}

// Delivery proof uses the dispatch-specific multipart endpoint (rather than
// the generic uploader) since it must append directly to the dispatch
// document's deliveryProof array server-side.
function ProofUploader({ dispatchId, initialFiles, onDone }) {
  const { t } = useAuth();
  const [files, setFiles] = useState(initialFiles || []);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [removeTarget, setRemoveTarget] = useState(null);

  async function handleFiles(fileList) {
    if (!fileList || fileList.length === 0) return;
    setUploading(true);
    setError('');
    try {
      const formData = new FormData();
      Array.from(fileList).forEach((f) => formData.append('files', f));
      const res = await dispatchApi.addProof(dispatchId, formData);
      setFiles(res.data.data.deliveryProof);
      onDone();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setUploading(false);
    }
  }

  // Authorized deletion: removes the file reference from this dispatch's
  // deliveryProof array (mirrors the existing Item media-removal pattern) -
  // enforced server-side by the same role gate as adding one, not merely by
  // this button being present.
  async function handleRemove() {
    setError('');
    try {
      const res = await dispatchApi.removeProof(dispatchId, removeTarget);
      setFiles(res.data.data.deliveryProof);
      setRemoveTarget(null);
      onDone();
    } catch (err) {
      setError(apiErrorMessage(err));
      setRemoveTarget(null);
    }
  }

  return (
    <div className="form-field">
      <div className="upload-zone" onClick={() => document.getElementById(`proof-input-${dispatchId}`).click()}>
        {uploading ? t('dispatch.uploading') : t('dispatch.clickToUpload')}
      </div>
      <input id={`proof-input-${dispatchId}`} type="file" multiple accept="image/*,.pdf" style={{ display: 'none' }} onChange={(e) => handleFiles(e.target.files)} />
      {error && <span className="form-error">{error}</span>}
      <div className="thumb-gallery">
        {files.map((f) => {
          const href = safeUrl(f.url);
          return (
            <div key={f._id} className="thumb" style={{ position: 'relative' }}>
              {href ? (
                <a href={href} target="_blank" rel="noreferrer">
                  <img src={href} alt="proof" />
                </a>
              ) : (
                t('dispatch.unavailableFile')
              )}
              <button
                type="button"
                className="btn btn-sm btn-danger"
                style={{ position: 'absolute', top: 2, right: 2, padding: '0 6px' }}
                onClick={() => setRemoveTarget(f._id)}
                aria-label={t('dispatch.removeFileAria')}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      {removeTarget && (
        <ConfirmDialog
          title={t('dispatch.removeProofTitle')}
          message={t('dispatch.removeProofMessage')}
          confirmLabel={t('dispatch.remove')}
          danger
          onConfirm={handleRemove}
          onCancel={() => setRemoveTarget(null)}
        />
      )}
    </div>
  );
}
