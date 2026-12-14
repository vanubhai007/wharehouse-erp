import { useEffect, useState } from 'react';
import Modal from '../../components/common/Modal';
import StatusBadge from '../../components/common/StatusBadge';
import { combinedDispatchApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

// Phase 6 (Combined Dispatch Workflow). Shown on every Invoice (a
// Multi-Owner Combined Invoice, or an ordinary legacy single-owner
// invoice - both work identically here, same as every other Phase 2+
// feature). One Master Dispatch per Invoice, wrapping one ordinary
// Dispatch per Owner/Item underneath - this panel shows the master
// status and the full Owner-wise/Item-wise breakdown together.
export default function CombinedDispatchPanel({ invoiceId }) {
  const { user, can, t } = useAuth();
  const canManage = can('dispatch', 'edit');
  const canCreate = can('dispatch', 'create');

  const [dispatch, setDispatch] = useState(null);
  const [error, setError] = useState('');
  const [createModal, setCreateModal] = useState(false);
  const [createForm, setCreateForm] = useState({ deliveryAddress: '', deliveryContactName: '', deliveryContactPhone: '', transporterName: '' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');
  const [logisticsCost, setLogisticsCost] = useState('');

  function load() {
    combinedDispatchApi
      .list({ invoice: invoiceId })
      .then(async (res) => {
        const match = res.data.data.find((d) => String(d.invoice?._id || d.invoice) === String(invoiceId));
        if (match) {
          const full = await combinedDispatchApi.get(match._id);
          setDispatch(full.data.data);
        } else {
          setDispatch(null);
        }
      })
      .catch((err) => setError(apiErrorMessage(err)));
  }
  useEffect(load, [invoiceId]);

  async function handleCreate() {
    setSaving(true);
    setFormError('');
    try {
      await combinedDispatchApi.create({ invoice: invoiceId, ...createForm });
      setCreateModal(false);
      load();
    } catch (err) {
      setFormError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleAction(action, body) {
    setError('');
    try {
      await action(dispatch._id, body);
      load();
    } catch (err) {
      setError(apiErrorMessage(err));
    }
  }

  if (error) return <p className="form-error">{error}</p>;

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h4>{t('dispatch.combined.title')}</h4>

      {!dispatch && canCreate && (
        <button className="btn btn-sm btn-secondary" onClick={() => setCreateModal(true)}>{t('dispatch.combined.create')}</button>
      )}

      {dispatch && (
        <>
          <p>{t('dispatch.combined.number')}: <strong>{dispatch.dispatchNumber}</strong> · <StatusBadge status={dispatch.status} /></p>
          <p>{t('dispatch.combined.deliveryAddress')}: {dispatch.deliveryAddress}</p>
          {dispatch.scheduledDate && <p>{t('dispatch.combined.scheduledDate')}: {formatDate(dispatch.scheduledDate)}</p>}
          {dispatch.outboundLogisticsCost > 0 && <p>{t('dispatch.combined.logisticsCost')}: {formatCurrency(dispatch.outboundLogisticsCost)}</p>}

          <table className="data-table" style={{ marginTop: 8 }}>
            <thead><tr><th>{t('dispatch.combined.col.item')}</th><th>{t('dispatch.combined.col.proposal')}</th><th>{t('dispatch.combined.col.quantity')}</th><th>{t('common.status')}</th></tr></thead>
            <tbody>
              {(dispatch.dispatches || []).map((d) => (
                <tr key={d._id}>
                  <td>{d.item?.itemId || d.item}</td>
                  <td>{d.saleProposal?.proposalNumber || d.saleProposal}</td>
                  <td>{d.quantity}</td>
                  <td><StatusBadge status={d.status} /></td>
                </tr>
              ))}
            </tbody>
          </table>

          {canManage && (
            <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
              {dispatch.status === 'Pending' && (
                <button className="btn btn-sm btn-secondary" onClick={() => handleAction(combinedDispatchApi.schedule, {})}>{t('dispatch.combined.schedule')}</button>
              )}
              {['Pending', 'Scheduled'].includes(dispatch.status) && (
                <>
                  {/* Minor fix: min="0" was missing entirely (step=1 default
                      already correctly matches the whole-Rupee backend rule
                      - combinedDispatchController.js's markDispatched - but
                      a negative value had no native hint before this). */}
                  <input type="number" min="0" step="1" placeholder={t('dispatch.combined.logisticsCost')} value={logisticsCost} onChange={(e) => setLogisticsCost(e.target.value)} style={{ width: 140 }} />
                  <button className="btn btn-sm btn-primary" onClick={() => handleAction(combinedDispatchApi.markDispatched, { outboundLogisticsCost: logisticsCost ? Number(logisticsCost) : undefined })}>{t('dispatch.combined.markDispatched')}</button>
                </>
              )}
              {dispatch.status === 'Dispatched' && (
                <button className="btn btn-sm btn-primary" onClick={() => handleAction(combinedDispatchApi.confirmDelivery, {})}>{t('dispatch.combined.confirmDelivery')}</button>
              )}
              {dispatch.status === 'Delivered' && (
                <button className="btn btn-sm btn-secondary" onClick={() => handleAction(combinedDispatchApi.close, {})}>{t('dispatch.combined.closeDispatch')}</button>
              )}
            </div>
          )}
        </>
      )}

      {createModal && (
        <Modal title={t('dispatch.combined.create')} onClose={() => setCreateModal(false)}>
          {formError && <p className="form-error">{formError}</p>}
          <div className="form-grid">
            <div className="form-field" style={{ gridColumn: '1 / -1' }}>
              <label>{t('dispatch.combined.deliveryAddress')} <span className="required">*</span></label>
              <textarea rows={2} value={createForm.deliveryAddress} onChange={(e) => setCreateForm({ ...createForm, deliveryAddress: e.target.value })} />
            </div>
            <div className="form-field">
              <label>{t('dispatch.combined.contactName')}</label>
              <input value={createForm.deliveryContactName} onChange={(e) => setCreateForm({ ...createForm, deliveryContactName: e.target.value })} />
            </div>
            <div className="form-field">
              <label>{t('dispatch.combined.contactPhone')}</label>
              <input value={createForm.deliveryContactPhone} onChange={(e) => setCreateForm({ ...createForm, deliveryContactPhone: e.target.value })} />
            </div>
            <div className="form-field">
              <label>{t('dispatch.combined.transporter')}</label>
              <input value={createForm.transporterName} onChange={(e) => setCreateForm({ ...createForm, transporterName: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button className="btn btn-secondary" onClick={() => setCreateModal(false)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleCreate} disabled={saving || !createForm.deliveryAddress.trim()}>
              {saving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
