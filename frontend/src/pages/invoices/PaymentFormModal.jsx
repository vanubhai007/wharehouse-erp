import { useState } from 'react';
import { paymentApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import FileUpload from '../../components/common/FileUpload';
import ConfirmDialog from '../../components/common/ConfirmDialog';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

export default function PaymentFormModal({ invoiceId, maxAmount, onClose, onSaved }) {
  const { t } = useAuth();
  const [form, setForm] = useState({ amount: '', mode: 'Bank Transfer', referenceNumber: '', notes: '', proof: [] });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Holds the entered amount only while the overpayment confirmation is
  // shown. This is purely a display preview of what the backend is expected
  // to do (it applies min(amount, outstanding) to the invoice and credits
  // the rest as a Buyer Advance) - the backend remains the sole source of
  // truth for the actual amounts recorded.
  const [overpayPreview, setOverpayPreview] = useState(null);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function submitPayment() {
    if (saving) return; // prevents a duplicate submit from a second click while the request is in flight
    setError('');
    setSaving(true);
    try {
      await paymentApi.create({ ...form, invoice: invoiceId, direction: 'Receivable', amount: Number(form.amount) });
      setOverpayPreview(null);
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
      setOverpayPreview(null);
    } finally {
      setSaving(false);
    }
  }

  function handleSubmit(e) {
    e.preventDefault();
    if (saving) return;
    setError('');
    if (!isWholeRupee(form.amount)) {
      setError(t('common.wholeRupeeError', { field: t('invoices.payment.amount') }));
      return;
    }
    const entered = Number(form.amount);
    if (maxAmount !== undefined && entered > maxAmount) {
      setOverpayPreview({ total: entered, applied: maxAmount, excess: entered - maxAmount });
      return;
    }
    submitPayment();
  }

  return (
    <Modal title={t('invoices.recordPayment')} onClose={onClose}>
      {error && <p className="form-error">{error}</p>}
      {maxAmount !== undefined && <p style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{t('invoices.payment.outstandingBalance', { amount: maxAmount })}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-grid">
          {/* Bug fix: min was 0.01 with step=1, so the browser's own native
              step-validation grid was {0.01, 1.01, 2.01, ...} - a whole-Rupee
              amount (the only kind the backend ever accepts - see
              paymentValidators.js) could never satisfy it, blocking the exact
              outstanding balance (e.g. 43660) with a native "nearest valid
              values are 43659.01 and 43660.01" browser tooltip before this
              form's own onSubmit handler ever ran. min=1 aligns the grid to
              {1, 2, 3, ...}, matching the backend's own amount > 0 +
              whole-Rupee rule exactly - no limit was loosened. */}
          <div className="form-field"><label>{t('invoices.payment.amount')} <span className="required">*</span></label><input required type="number" min="1" step="1" value={form.amount} onChange={(e) => set('amount', e.target.value)} /></div>
          <div className="form-field">
            <label>{t('invoices.payment.mode')}</label>
            <select value={form.mode} onChange={(e) => set('mode', e.target.value)}>
              <option value="Cash">{t('invoices.payment.mode.cash')}</option>
              <option value="Bank Transfer">{t('invoices.payment.mode.bankTransfer')}</option>
              <option value="UPI">{t('invoices.payment.mode.upi')}</option>
              <option value="Cheque">{t('invoices.payment.mode.cheque')}</option>
              <option value="Card">{t('invoices.payment.mode.card')}</option>
              <option value="Other">{t('invoices.payment.mode.other')}</option>
            </select>
          </div>
          <div className="form-field"><label>{t('invoices.payment.referenceNumber')}</label><input value={form.referenceNumber} onChange={(e) => set('referenceNumber', e.target.value)} /></div>
        </div>
        <div className="form-field"><label>{t('invoices.payment.notes')}</label><textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} /></div>
        <FileUpload folder="payments" label={t('invoices.payment.proofLabel')} files={form.proof} onChange={(f) => set('proof', f)} />
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('common.saving') : t('invoices.recordPayment')}</button>
        </div>
      </form>

      {overpayPreview && (
        <ConfirmDialog
          title={t('invoices.payment.confirmOverpaymentTitle')}
          message={
            <>
              <div>{t('invoices.payment.totalReceived')} <strong>₹{overpayPreview.total}</strong></div>
              <div>{t('invoices.payment.amountApplied')} <strong>₹{overpayPreview.applied}</strong></div>
              <div>{t('invoices.payment.excessCredited')} <strong>₹{overpayPreview.excess}</strong></div>
            </>
          }
          confirmLabel={saving ? t('common.saving') : t('invoices.payment.confirmAndRecord')}
          onConfirm={submitPayment}
          onCancel={() => setOverpayPreview(null)}
        />
      )}
    </Modal>
  );
}
