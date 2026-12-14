import { useState } from 'react';
import { warehouseApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';

export default function LocationForm({ location, onClose, onSaved }) {
  const { t } = useAuth();
  const [form, setForm] = useState(
    location || { code: '', warehouseName: 'Main Warehouse', zone: '', aisle: '', rack: '', bin: '', areaSqFt: '', ratePerSqFtPerMonth: '', notes: '' }
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      const payload = { ...form, areaSqFt: Number(form.areaSqFt) };
      if (form.ratePerSqFtPerMonth) payload.ratePerSqFtPerMonth = Number(form.ratePerSqFtPerMonth);
      if (location) await warehouseApi.updateLocation(location._id, payload);
      else await warehouseApi.createLocation(payload);
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={location ? t('warehouse.form.editTitle') : t('warehouse.form.newTitle')} onClose={onClose}>
      {error && <p className="form-error">{error}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-grid">
          <div className="form-field"><label>{t('warehouse.form.code')} <span className="required">*</span></label><input required value={form.code} onChange={(e) => set('code', e.target.value)} /></div>
          <div className="form-field"><label>{t('warehouse.form.warehouseName')}</label><input value={form.warehouseName} onChange={(e) => set('warehouseName', e.target.value)} /></div>
          <div className="form-field"><label>{t('warehouse.form.zone')} <span className="required">*</span></label><input required value={form.zone} onChange={(e) => set('zone', e.target.value)} /></div>
          <div className="form-field"><label>{t('warehouse.form.aisle')}</label><input value={form.aisle} onChange={(e) => set('aisle', e.target.value)} /></div>
          <div className="form-field"><label>{t('warehouse.form.rack')}</label><input value={form.rack} onChange={(e) => set('rack', e.target.value)} /></div>
          <div className="form-field"><label>{t('warehouse.form.bin')}</label><input value={form.bin} onChange={(e) => set('bin', e.target.value)} /></div>
          {/* Bug fix: no explicit step defaults to step=1 - both fields
              allow decimals server-side (warehouseValidators.js's
              areaSqFt uses isFloat; ratePerSqFtPerMonth is confirmed
              decimal-allowed by wholeRupeeValidation.test.js), so
              step="any" is the correct fix for both. */}
          <div className="form-field"><label>{t('warehouse.form.area')} <span className="required">*</span></label><input required type="number" min="0" step="any" value={form.areaSqFt} onChange={(e) => set('areaSqFt', e.target.value)} /></div>
          <div className="form-field"><label>{t('warehouse.form.rateOverride')}</label><input type="number" min="0" step="any" value={form.ratePerSqFtPerMonth} onChange={(e) => set('ratePerSqFtPerMonth', e.target.value)} /></div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('common.saving') : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
