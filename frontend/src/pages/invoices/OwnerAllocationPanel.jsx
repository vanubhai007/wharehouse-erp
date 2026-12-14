import { useEffect, useState } from 'react';
import Modal from '../../components/common/Modal';
import { paymentAllocationApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { formatCurrency, formatDate } from '../../utils/format';
import { useAuth } from '../../context/AuthContext';

// Phase 4 (Buyer Payment Allocation). Shown on every Invoice (a
// Multi-Owner Combined Invoice with several Owner proposals, or an
// ordinary legacy single-owner invoice with exactly one) - the backend
// treats both identically, so this panel needs no special-casing either.
// Allocating never marks an Owner as settled - that remains a completely
// separate, not-yet-built workflow (Owner Settlement).
export default function OwnerAllocationPanel({ invoiceId, payments }) {
  const { user, t } = useAuth();
  const canManage = ['Admin', 'Accounts'].includes(user?.role);
  const activePayments = payments.filter((p) => (p.status || 'Active') === 'Active');

  const [summary, setSummary] = useState(null);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ payment: '', saleProposal: '', amount: '', reason: '' });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  // Bug fix: this fetch was unconditional for every role, but
  // GET /payment-allocations/invoice/:id/summary is Admin/Accounts-only
  // (routes/paymentAllocationRoutes.js's canManage) - every other role
  // viewing any Invoice got a raw permission-denied error rendered in
  // place of this panel. Skipping the fetch entirely for a role that can
  // never see this data matches how the "Allocate" button itself was
  // already correctly gated below.
  function load() {
    if (!canManage) return;
    paymentAllocationApi.invoiceSummary(invoiceId).then((res) => setSummary(res.data.data)).catch((err) => setError(apiErrorMessage(err)));
  }
  useEffect(load, [invoiceId]);

  function openModal(proposalId) {
    setForm({ payment: activePayments[0]?._id || '', saleProposal: proposalId || '', amount: '', reason: '' });
    setFormError('');
    setModalOpen(true);
  }

  async function submit() {
    setSaving(true);
    setFormError('');
    try {
      await paymentAllocationApi.create(form);
      setModalOpen(false);
      load();
    } catch (err) {
      setFormError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (activePayments.length === 0) return null; // nothing to allocate until a payment is received
  if (error) return <p className="form-error">{error}</p>;
  if (!summary) return null;

  return (
    <div className="card" style={{ marginTop: 16 }}>
      <h4>{t('invoices.allocation.title')}</h4>
      <div className="stat-cards" style={{ marginBottom: 12 }}>
        <div className="stat-card"><div className="label">{t('invoices.allocation.received')}</div><div className="value">{formatCurrency(summary.totalReceived)}</div></div>
        <div className="stat-card"><div className="label">{t('invoices.allocation.allocated')}</div><div className="value">{formatCurrency(summary.totalAllocated)}</div></div>
        <div className="stat-card"><div className="label">{t('invoices.allocation.unallocated')}</div><div className="value">{formatCurrency(summary.unallocatedBalance)}</div></div>
      </div>

      <table className="data-table">
        <thead><tr><th>{t('invoices.allocation.col.proposal')}</th><th>{t('invoices.allocation.col.ownerTotal')}</th><th>{t('invoices.allocation.col.allocated')}</th><th>{t('invoices.allocation.col.outstanding')}</th><th>{t('common.actions')}</th></tr></thead>
        <tbody>
          {summary.ownerBreakdown.map((row) => (
            <tr key={row.saleProposal}>
              <td>{row.proposalNumber}</td>
              <td>{formatCurrency(row.ownerTotal)}</td>
              <td>{formatCurrency(row.allocated)}</td>
              <td>{formatCurrency(row.outstanding)}</td>
              <td>
                {canManage && (
                  <button className="btn btn-sm btn-secondary" onClick={() => openModal(row.saleProposal)}>{t('invoices.allocation.allocate')}</button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {modalOpen && (
        <Modal title={t('invoices.allocation.modalTitle')} onClose={() => setModalOpen(false)}>
          {formError && <p className="form-error">{formError}</p>}
          <div className="form-grid">
            <div className="form-field">
              <label>{t('invoices.allocation.payment')}</label>
              <select value={form.payment} onChange={(e) => setForm({ ...form, payment: e.target.value })}>
                {activePayments.map((p) => (
                  <option key={p._id} value={p._id}>{formatCurrency(p.amount)} - {formatDate(p.date)} ({p.mode})</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>{t('invoices.allocation.col.proposal')}</label>
              <select value={form.saleProposal} onChange={(e) => setForm({ ...form, saleProposal: e.target.value })}>
                {summary.ownerBreakdown.map((row) => (
                  <option key={row.saleProposal} value={row.saleProposal}>{row.proposalNumber} ({t('invoices.allocation.col.outstanding')}: {formatCurrency(row.outstanding)})</option>
                ))}
              </select>
            </div>
            <div className="form-field">
              <label>{t('customers.profile.colAmount')} <span className="required">*</span></label>
              {/* Bug fix: no explicit step defaults to step=1, so the native
                  step grid was {0.01, 1.01, 2.01, ...} - this amount is NOT
                  whole-Rupee-restricted (paymentAllocationController.js only
                  requires > 0), so step="any" is the correct fix. */}
              <input type="number" min="0.01" step="any" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
            </div>
            <div className="form-field" style={{ gridColumn: '1 / -1' }}>
              <label>{t('invoices.allocation.reasonHint')}</label>
              <textarea rows={2} value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} />
            </div>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button className="btn btn-secondary" onClick={() => setModalOpen(false)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={submit} disabled={saving || !form.payment || !form.saleProposal || !form.amount}>
              {saving ? t('common.saving') : t('common.save')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
