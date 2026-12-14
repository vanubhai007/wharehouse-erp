import { useEffect, useState } from 'react';
import { saleProposalApi, dispatchApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

export default function DispatchForm({ preselectedProposal, onClose, onSaved }) {
  const { t } = useAuth();
  const [proposals, setProposals] = useState([]);
  const [form, setForm] = useState({
    saleProposal: preselectedProposal || '', deliveryAddress: '', deliveryContactName: '', deliveryContactPhone: '',
    transporterName: '', trackingReference: '', scheduledDate: '', outboundLogisticsCost: 0,
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    // Bug fix: an Owner-consolidated multi-item (Combined Invoice) proposal
    // is also 'Converted', so it was previously offered here too - but its
    // Invoice only ever links back via the plural `saleProposals` array,
    // never the singular `saleProposal` field this ordinary Dispatch path
    // looks up (see dispatchController.createDispatch), so submitting one
    // always failed with a misleading "No active invoice exists" error.
    // These must go through Combined Dispatch instead (Invoice page).
    saleProposalApi.list({ status: 'Converted' }).then((res) => {
      setProposals(res.data.data.filter((p) => !(Array.isArray(p.items) && p.items.length > 0)));
    });
  }, []);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!isWholeRupee(form.outboundLogisticsCost)) {
      setError(t('common.wholeRupeeError', { field: t('dispatch.outboundLogisticsCostLabel') }));
      return;
    }
    setSaving(true);
    try {
      await dispatchApi.create({ ...form, outboundLogisticsCost: Number(form.outboundLogisticsCost) || 0 });
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={t('dispatch.form.newTitle')} onClose={onClose}>
      {error && <p className="form-error">{error}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-field">
          <label>{t('dispatch.form.saleProposalLabel')} <span className="required">*</span></label>
          <select required value={form.saleProposal} onChange={(e) => set('saleProposal', e.target.value)}>
            <option value="">{t('dispatch.form.selectEllipsis')}</option>
            {proposals.map((p) => <option key={p._id} value={p._id}>{p.proposalNumber} - {p.item?.itemId}</option>)}
          </select>
        </div>
        <div className="form-field">
          <label>{t('dispatch.form.deliveryAddressLabel')} <span className="required">*</span></label>
          <textarea required rows={2} value={form.deliveryAddress} onChange={(e) => set('deliveryAddress', e.target.value)} />
        </div>
        <div className="form-grid">
          <div className="form-field"><label>{t('dispatch.form.contactNameLabel')}</label><input value={form.deliveryContactName} onChange={(e) => set('deliveryContactName', e.target.value)} /></div>
          <div className="form-field"><label>{t('dispatch.form.contactPhoneLabel')}</label><input value={form.deliveryContactPhone} onChange={(e) => set('deliveryContactPhone', e.target.value)} /></div>
          <div className="form-field"><label>{t('dispatch.transporterLabel')}</label><input value={form.transporterName} onChange={(e) => set('transporterName', e.target.value)} /></div>
          <div className="form-field"><label>{t('dispatch.trackingReferenceLabel')}</label><input value={form.trackingReference} onChange={(e) => set('trackingReference', e.target.value)} /></div>
          <div className="form-field"><label>{t('dispatch.form.scheduledDateLabel')}</label><input type="date" value={form.scheduledDate} onChange={(e) => set('scheduledDate', e.target.value)} /></div>
          <div className="form-field"><label>{t('dispatch.outboundLogisticsCostLabel')}</label><input type="number" min="0" step="1" value={form.outboundLogisticsCost} onChange={(e) => set('outboundLogisticsCost', e.target.value)} /></div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('dispatch.form.creating') : t('dispatch.form.createDispatch')}</button>
        </div>
      </form>
    </Modal>
  );
}
