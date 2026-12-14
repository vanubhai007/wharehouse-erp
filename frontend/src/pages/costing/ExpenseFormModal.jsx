import { useState } from 'react';
import { expenseApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import FileUpload from '../../components/common/FileUpload';
import { EXPENSE_CATEGORIES } from '../../utils/constants';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

export default function ExpenseFormModal({ itemId, onClose, onSaved }) {
  const { t } = useAuth();
  const [form, setForm] = useState({
    category: 'Refurbishment', amount: '', date: new Date().toISOString().slice(0, 10), vendor: '', paymentStatus: 'Unpaid', notes: '', receipts: [],
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [forceDuplicate, setForceDuplicate] = useState(false);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!isWholeRupee(form.amount)) {
      setError(t('common.wholeRupeeError', { field: t('expense.form.amount') }));
      return;
    }
    setSaving(true);
    try {
      await expenseApi.create({ ...form, item: itemId, amount: Number(form.amount), force: forceDuplicate });
      onSaved();
    } catch (err) {
      if (err.response?.status === 409) {
        setError(`${apiErrorMessage(err)} ${t('expense.form.clickSaveAnyway')}`);
        setForceDuplicate(true);
      } else {
        setError(apiErrorMessage(err));
      }
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={t('expense.form.addTitle')} onClose={onClose}>
      {error && <p className="form-error" style={{ marginBottom: 10 }}>{error}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-grid">
          <div className="form-field">
            <label>{t('expense.form.category')}</label>
            <select value={form.category} onChange={(e) => set('category', e.target.value)}>
              {EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>{t('expense.form.amount')} <span className="required">*</span></label>
            {/* Bug fix: same min/step mismatch as PaymentFormModal.jsx - see
                its comment. Expense amount is also whole-Rupee-only
                (expenseValidators.js), so min=1 fixes the native step grid. */}
            <input required type="number" min="1" step="1" value={form.amount} onChange={(e) => set('amount', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('expense.form.date')}</label>
            <input type="date" value={form.date} onChange={(e) => set('date', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('expense.form.vendor')}</label>
            <input value={form.vendor} onChange={(e) => set('vendor', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('expense.form.paymentStatus')}</label>
            <select value={form.paymentStatus} onChange={(e) => set('paymentStatus', e.target.value)}>
              <option>Unpaid</option><option>Partially Paid</option><option>Paid</option>
            </select>
          </div>
        </div>
        <div className="form-field">
          <label>{t('expense.form.notes')}</label>
          <textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>
        <FileUpload folder="expenses" label={t('expense.form.receipts')} files={form.receipts} onChange={(f) => set('receipts', f)} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? t('common.saving') : forceDuplicate ? t('expense.form.saveAnyway') : t('expense.form.saveExpense')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
