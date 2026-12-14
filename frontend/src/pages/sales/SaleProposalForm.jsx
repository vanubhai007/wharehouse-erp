import { useEffect, useState } from 'react';
import { itemApi, buyerApi, saleProposalApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

// Phase INV-C follow-up: a client-generated idempotency key lets the
// backend's existing lookup-before-create (createProposal) recognize a
// retried submit as "the same request" and return the already-created
// proposal instead of reserving stock a second time (see
// SaleProposal.js's own idempotencyKey comment for why this is not yet
// backed by a unique index - a narrow race remains, deliberately not
// closed without separate approval). crypto.randomUUID() needs a secure
// context (HTTPS/localhost); the fallback below covers any browser or
// context where it is unavailable.
function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `sp-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// editingProposal: an existing Draft to edit (PUT) instead of creating a new
// proposal. Only ever passed for a proposal whose status is 'Draft' - the
// backend independently re-enforces that regardless of what the frontend sends.
export default function SaleProposalForm({ preselectedItem, editingProposal, onClose, onSaved }) {
  const { t } = useAuth();
  const isEditingDraft = !!editingProposal;
  const [items, setItems] = useState([]);
  const [buyers, setBuyers] = useState([]);
  const [selectedItem, setSelectedItem] = useState(null);
  const [form, setForm] = useState(
    editingProposal
      ? {
          item: editingProposal.item?._id || editingProposal.item,
          buyer: editingProposal.buyer?._id || editingProposal.buyer,
          quantity: editingProposal.quantity || 1,
          proposedPrice: editingProposal.proposedPrice,
          discountAmount: editingProposal.discountAmount,
          gstPercent: editingProposal.gstPercent,
        }
      : { item: preselectedItem || '', buyer: '', quantity: 1, proposedPrice: '', discountAmount: 0, gstPercent: 18 }
  );
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  // Generated exactly once per form instance (i.e. once per time this
  // modal is opened) - stable across a retried submit of the SAME attempt
  // (double-click, a network retry, re-clicking "Create Proposal" after a
  // transient error), but a genuinely new, separate proposal attempt
  // (closing and reopening the form) always gets a fresh key. Only ever
  // sent for a brand-new (non-Draft) proposal - editing/saving a Draft
  // never allocates stock at all, so it has no retry-duplication risk to
  // guard against.
  const [idempotencyKey] = useState(isEditingDraft ? null : generateIdempotencyKey);

  useEffect(() => {
    // Bug fix: plain `status: 'Available for Sale'` used to also list a
    // Batch item that has already been fully reserved (its status never
    // leaves 'Available for Sale' - see itemController.js's own comment
    // on buildItemFilter's `sellable` option) - `sellable: 'true'` excludes
    // that case while leaving Serialized items (whose status already
    // reflects an active proposal) exactly as they already worked.
    itemApi.list({ sellable: 'true', limit: 200 }).then((res) => setItems(res.data.data));
    buyerApi.list({ limit: 200 }).then((res) => setBuyers(res.data.data));
  }, []);

  // Phase INV-C: only a 'Batch'-tracked (grouped) item has a meaningful
  // available quantity to show or sell more than one of - looked up fresh
  // whenever the selected item changes, since the list above may be stale
  // by the time the user actually picks one.
  useEffect(() => {
    if (!form.item) {
      setSelectedItem(null);
      return;
    }
    itemApi.get(form.item).then((res) => setSelectedItem(res.data.data)).catch(() => setSelectedItem(null));
  }, [form.item]);

  const isBatchItem = selectedItem?.trackingType === 'Batch';
  const availableQuantity = selectedItem?.quantity;

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  function payload() {
    return {
      ...form,
      quantity: Number(form.quantity) || 1,
      proposedPrice: Number(form.proposedPrice),
      discountAmount: Number(form.discountAmount) || 0,
      gstPercent: Number(form.gstPercent) || 0,
    };
  }

  // Final Change Phase, Change 3: whole-rupee amounts only - checked here
  // too (not just the backend) so the user sees the problem immediately,
  // before either submit path below fires.
  function wholeRupeeError() {
    if (!isWholeRupee(form.proposedPrice)) return t('common.wholeRupeeError', { field: t(isBatchItem ? 'saleProposals.form.proposedPricePerUnitLabel' : 'saleProposals.form.proposedPriceLabel') });
    if (!isWholeRupee(form.discountAmount)) return t('common.wholeRupeeError', { field: t('saleProposals.form.discountAmount') });
    return '';
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    const moneyError = wholeRupeeError();
    if (moneyError) { setError(moneyError); return; }
    setSaving(true);
    try {
      if (isEditingDraft) {
        await saleProposalApi.updateDraft(editingProposal._id, payload());
      } else {
        await saleProposalApi.create({ ...payload(), idempotencyKey });
      }
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveDraft() {
    setError('');
    const moneyError = wholeRupeeError();
    if (moneyError) { setError(moneyError); return; }
    setSaving(true);
    try {
      if (isEditingDraft) {
        await saleProposalApi.updateDraft(editingProposal._id, payload());
      } else {
        await saleProposalApi.createDraft(payload());
      }
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={isEditingDraft ? t('saleProposals.form.editDraftTitle', { number: editingProposal.proposalNumber }) : t('saleProposals.form.newTitle')} onClose={onClose}>
      {error && <p className="form-error">{error}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-field">
          <label>{t('saleProposals.form.itemLabel')} <span className="required">*</span></label>
          <select required value={form.item} onChange={(e) => set('item', e.target.value)}>
            <option value="">{t('saleProposals.form.selectItem')}</option>
            {items.map((i) => (
              <option key={i._id} value={i._id}>
                {i.itemId} - {i.name}{i.trackingType === 'Batch' ? ` (${t('saleProposals.form.availableQtyShort', { qty: i.quantity })})` : ''} (Est. {i.estimatedResaleValue || 'N/A'})
              </option>
            ))}
          </select>
        </div>
        <div className="form-field">
          <label>{t('saleProposals.form.buyerLabel')} <span className="required">*</span></label>
          <select required value={form.buyer} onChange={(e) => set('buyer', e.target.value)}>
            <option value="">{t('saleProposals.form.selectBuyer')}</option>
            {buyers.map((b) => <option key={b._id} value={b._id}>{b.businessName || b.name}</option>)}
          </select>
        </div>
        {isBatchItem && (
          <div className="form-field">
            <label>{t('saleProposals.form.quantityLabel')} <span className="required">*</span></label>
            <input required type="number" min="1" max={availableQuantity || undefined} value={form.quantity} onChange={(e) => set('quantity', e.target.value)} />
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{t('saleProposals.form.availableQuantityHint', { quantity: availableQuantity ?? '-' })}</span>
          </div>
        )}
        <div className="form-grid">
          <div className="form-field">
            <label>{isBatchItem ? t('saleProposals.form.proposedPricePerUnitLabel') : t('saleProposals.form.proposedPriceLabel')} <span className="required">*</span></label>
            {/* Bug fix: same min/step mismatch as PaymentFormModal.jsx - see
                its comment. proposedPrice is also whole-Rupee-only
                (saleProposalValidators.js), so min=1 fixes the native step
                grid. */}
            <input required type="number" min="1" step="1" value={form.proposedPrice} onChange={(e) => set('proposedPrice', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('saleProposals.form.discountAmount')}</label>
            <input type="number" min="0" step="1" value={form.discountAmount} onChange={(e) => set('discountAmount', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('saleProposals.form.gstPercentLabel')}</label>
            {/* Bug fix: no explicit step defaults to step=1, blocking a
                decimal GST% (e.g. 18.5) even though it's allowed
                (saleProposalValidators.js only requires >= 0). */}
            <input type="number" min="0" step="any" value={form.gstPercent} onChange={(e) => set('gstPercent', e.target.value)} />
          </div>
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          {!isEditingDraft && (
            <button type="button" className="btn btn-secondary" onClick={handleSaveDraft} disabled={saving}>
              {saving ? t('common.saving') : t('saleProposals.form.saveAsDraft')}
            </button>
          )}
          <button type="submit" className="btn btn-primary" disabled={saving}>
            {saving ? t('common.saving') : isEditingDraft ? t('saleProposals.form.saveDraftChanges') : t('saleProposals.form.createProposal')}
          </button>
        </div>
      </form>
    </Modal>
  );
}
