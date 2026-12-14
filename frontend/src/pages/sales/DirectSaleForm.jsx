import { useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { itemApi, buyerApi, invoiceApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import { formatCurrency } from '../../utils/format';
import { isWholeRupee } from '../../utils/money';
import { useAuth } from '../../context/AuthContext';

// Direct Sales phase: Select Item -> Select Buyer -> Enter Sale Details ->
// Create Final Invoice -> Print/PDF. No Quotation, no Sale Proposal
// creation screen and no mandatory Approval step - this is now the
// primary entry point for a new sale (see Sidebar.jsx / ItemDetail.jsx's
// "Propose Sale" button, both of which route here).
function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return `di-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export default function DirectSaleForm() {
  const { t } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const preselectedItem = params.get('item') || '';

  const [items, setItems] = useState([]);
  const [buyers, setBuyers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [selectedItem, setSelectedItem] = useState(null);

  const [form, setForm] = useState({
    item: preselectedItem, buyer: '', quantity: 1, proposedPrice: '', discountAmount: 0, gstPercent: 18,
  });
  const [fieldErrors, setFieldErrors] = useState({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [idempotencyKey] = useState(generateIdempotencyKey);

  function load() {
    setLoading(true);
    setLoadError('');
    Promise.all([
      itemApi.list({ sellable: 'true', limit: 200 }),
      buyerApi.list({ limit: 200 }),
    ])
      .then(([itemsRes, buyersRes]) => {
        setItems(itemsRes.data.data);
        setBuyers(buyersRes.data.data);
      })
      .catch((err) => setLoadError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }
  useEffect(load, []);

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
    setFieldErrors((fe) => ({ ...fe, [field]: undefined }));
  }

  // Client-side preview only - the backend (buildLineItem, same formula)
  // remains the sole source of truth for what is actually stored and
  // billed. Never used to decide whether the submit should be blocked
  // beyond basic required-field/whole-rupee checks below.
  const unitPrice = Number(form.proposedPrice) || 0;
  const quantity = Number(form.quantity) || 1;
  const discount = Number(form.discountAmount) || 0;
  const gstPercent = Number(form.gstPercent) || 0;
  const subtotal = unitPrice * quantity;
  const taxableAmount = Math.max(subtotal - discount, 0);
  const gstAmount = Math.round(((taxableAmount * gstPercent) / 100) * 100) / 100;
  const grandTotal = Math.round((taxableAmount + gstAmount) * 100) / 100;

  function validate() {
    const errs = {};
    if (!form.item) errs.item = t('directSale.form.itemRequired');
    if (!form.buyer) errs.buyer = t('directSale.form.buyerRequired');
    if (isBatchItem) {
      if (!Number.isInteger(quantity) || quantity < 1) errs.quantity = t('directSale.form.quantityInvalid');
      else if (availableQuantity !== undefined && quantity > availableQuantity) errs.quantity = t('directSale.form.quantityExceedsAvailable', { available: availableQuantity });
    }
    if (!(unitPrice > 0)) errs.proposedPrice = t('directSale.form.priceRequired');
    else if (!isWholeRupee(form.proposedPrice)) errs.proposedPrice = t('common.wholeRupeeError', { field: t('directSale.form.unitPriceLabel') });
    if (!isWholeRupee(form.discountAmount)) errs.discountAmount = t('common.wholeRupeeError', { field: t('directSale.form.discountLabel') });
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!validate()) return;
    setSaving(true);
    try {
      const res = await invoiceApi.createDirect({
        item: form.item,
        buyer: form.buyer,
        quantity: isBatchItem ? quantity : 1,
        proposedPrice: unitPrice,
        discountAmount: discount,
        gstPercent,
        idempotencyKey,
      });
      navigate(`/invoices/${res.data.data._id}`);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  if (loading) return <LoadingState />;
  if (loadError) return <ErrorState message={loadError} onRetry={load} />;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('directSale.title')}</h1>
      </div>

      {items.length === 0 ? (
        <EmptyState message={t('directSale.noItems')} />
      ) : (
        <form onSubmit={handleSubmit} className="card">
          {error && <p className="form-error">{error}</p>}
          <div className="form-grid">
            <div className="form-field">
              <label>{t('directSale.form.itemLabel')} <span className="required">*</span></label>
              <select value={form.item} onChange={(e) => set('item', e.target.value)}>
                <option value="">{t('directSale.form.selectItem')}</option>
                {items.map((i) => (
                  <option key={i._id} value={i._id}>
                    {i.itemId} - {i.name}{i.trackingType === 'Batch' ? ` (${t('saleProposals.form.availableQtyShort', { qty: i.quantity })})` : ''}
                  </option>
                ))}
              </select>
              {fieldErrors.item && <span className="form-error">{fieldErrors.item}</span>}
            </div>

            <div className="form-field">
              <label>{t('directSale.form.buyerLabel')} <span className="required">*</span></label>
              <select value={form.buyer} onChange={(e) => set('buyer', e.target.value)}>
                <option value="">{t('directSale.form.selectBuyer')}</option>
                {buyers.map((b) => <option key={b._id} value={b._id}>{b.buyerId} - {b.businessName || b.name}</option>)}
              </select>
              {fieldErrors.buyer && <span className="form-error">{fieldErrors.buyer}</span>}
            </div>

            <div className="form-field">
              <label>{t('directSale.form.availableQuantityLabel')}</label>
              <input disabled value={selectedItem ? (isBatchItem ? availableQuantity : t('directSale.form.availableSerialized')) : '-'} />
            </div>

            {isBatchItem && (
              <div className="form-field">
                <label>{t('directSale.form.saleQuantityLabel')} <span className="required">*</span></label>
                <input type="number" min="1" step="1" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} />
                {fieldErrors.quantity && <span className="form-error">{fieldErrors.quantity}</span>}
              </div>
            )}

            <div className="form-field">
              <label>{t('directSale.form.unitPriceLabel')} <span className="required">*</span></label>
              <input type="number" min="1" step="1" value={form.proposedPrice} onChange={(e) => set('proposedPrice', e.target.value)} />
              {fieldErrors.proposedPrice && <span className="form-error">{fieldErrors.proposedPrice}</span>}
            </div>

            <div className="form-field">
              <label>{t('directSale.form.discountLabel')}</label>
              <input type="number" min="0" step="1" value={form.discountAmount} onChange={(e) => set('discountAmount', e.target.value)} />
              {fieldErrors.discountAmount && <span className="form-error">{fieldErrors.discountAmount}</span>}
            </div>

            <div className="form-field">
              <label>{t('directSale.form.gstLabel')}</label>
              <input type="number" min="0" step="0.01" value={form.gstPercent} onChange={(e) => set('gstPercent', e.target.value)} />
            </div>
          </div>

          <div className="card" style={{ marginTop: 16, background: 'var(--color-surface-alt, var(--color-surface))' }}>
            <div className="form-grid">
              <div><strong>{t('directSale.form.subtotal')}</strong><div>{formatCurrency(taxableAmount)}</div></div>
              <div><strong>{t('directSale.form.gstAmount')}</strong><div>{formatCurrency(gstAmount)}</div></div>
              <div><strong>{t('directSale.form.grandTotal')}</strong><div>{formatCurrency(grandTotal)}</div></div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? t('directSale.form.creating') : t('directSale.form.createInvoice')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
