import { useEffect, useState } from 'react';
import { itemApi, refurbishmentApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';

export default function RefurbishmentForm({ onClose, onSaved }) {
  const { t } = useAuth();
  const [items, setItems] = useState([]);
  const [form, setForm] = useState({ item: '', workDescription: '', assignedTo: '', startDate: new Date().toISOString().slice(0, 10) });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    itemApi.list({ limit: 200 }).then((res) => setItems(res.data.data));
  }, []);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    setSaving(true);
    try {
      await refurbishmentApi.create(form);
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={t('refurbishment.form.newTitle')} onClose={onClose}>
      {error && <p className="form-error">{error}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-field">
          <label>{t('refurbishment.form.item')} <span className="required">*</span></label>
          <select required value={form.item} onChange={(e) => set('item', e.target.value)}>
            <option value="">{t('refurbishment.form.selectItem')}</option>
            {items.map((i) => <option key={i._id} value={i._id}>{i.itemId} - {i.name} ({i.status})</option>)}
          </select>
        </div>
        <div className="form-field">
          <label>{t('refurbishment.form.workDescription')} <span className="required">*</span></label>
          <textarea required rows={2} value={form.workDescription} onChange={(e) => set('workDescription', e.target.value)} />
        </div>
        <div className="form-grid">
          <div className="form-field">
            <label>{t('refurbishment.form.assignedTo')} <span className="required">*</span></label>
            <input required value={form.assignedTo} onChange={(e) => set('assignedTo', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('refurbishment.form.startDate')}</label>
            <input type="date" value={form.startDate} onChange={(e) => set('startDate', e.target.value)} />
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('refurbishment.form.creating') : t('refurbishment.form.createJob')}</button>
        </div>
      </form>
    </Modal>
  );
}
