import { useState } from 'react';
import { buyerApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import ItemPicker from '../../components/common/ItemPicker';
import { SALES_INQUIRY_SOURCE, BUYER_ENQUIRY_STATUS, INQUIRY_PRIORITY } from '../../utils/constants';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

// Every field here is entered manually. A user does NOT need to select an
// existing Buyer or Inventory record - buyerName/productName are free text,
// and expectedPrice/mrp/hrMartPrice are independent, directly-editable
// fields that are never auto-replaced by inventory data. Linking to a real
// Buyer only happens through the explicit "Convert to Buyer" action.
const emptyForm = {
  buyerName: '',
  companyName: '',
  phone: '',
  email: '',
  address: '',
  productName: '',
  productId: '',
  item: null,
  quantity: 1,
  expectedPrice: '',
  mrp: '',
  hrMartPrice: '',
  priority: 'Medium',
  status: 'Open',
  source: 'Other',
  followUpDate: '',
  notes: '',
};

function toFormState(enquiry) {
  return {
    buyerName: enquiry.buyerName || '',
    companyName: enquiry.companyName || '',
    phone: enquiry.phone || '',
    email: enquiry.email || '',
    address: enquiry.address || '',
    productName: enquiry.productName || '',
    productId: enquiry.productId || '',
    item: enquiry.item || null,
    quantity: enquiry.quantity ?? 1,
    expectedPrice: enquiry.expectedPrice ?? '',
    mrp: enquiry.mrp ?? '',
    hrMartPrice: enquiry.hrMartPrice ?? '',
    priority: enquiry.priority || 'Medium',
    status: enquiry.status || 'Open',
    source: enquiry.source || 'Other',
    followUpDate: enquiry.followUpDate ? enquiry.followUpDate.slice(0, 10) : '',
    notes: enquiry.notes || '',
  };
}

export default function BuyerInquiryForm({ enquiry, onClose, onSaved }) {
  const { t } = useAuth();
  const [form, setForm] = useState(enquiry ? toFormState(enquiry) : emptyForm);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
    setFieldErrors((fe) => ({ ...fe, [field]: undefined }));
  }

  function validate() {
    const errs = {};
    if (!form.buyerName.trim()) errs.buyerName = t('buyerInquiries.form.errBuyerName');
    if (!form.phone.trim()) errs.phone = t('buyerInquiries.form.errPhone');
    if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) errs.email = t('buyerInquiries.form.errEmail');
    if (!form.productName.trim()) errs.productName = t('buyerInquiries.form.errProductName');
    for (const [field, labelKey] of [
      ['quantity', 'buyerInquiries.form.errLabelQuantity'],
      ['expectedPrice', 'buyerInquiries.form.errLabelExpectedPrice'],
      ['mrp', 'buyerInquiries.form.errLabelMrp'],
      ['hrMartPrice', 'buyerInquiries.form.errLabelHrMartPrice'],
    ]) {
      const v = form[field];
      if (v !== '' && v !== null && v !== undefined && (isNaN(Number(v)) || Number(v) < 0)) {
        errs[field] = t('buyerInquiries.form.errNonNegative', { label: t(labelKey) });
      } else if (['expectedPrice', 'mrp', 'hrMartPrice'].includes(field) && !isWholeRupee(v)) {
        // Final Change Phase, Change 3: whole-rupee amounts only - quantity
        // is a unit count, not a Rupee amount, so it is excluded here.
        errs[field] = t('common.wholeRupeeError', { field: t(labelKey) });
      }
    }
    setFieldErrors(errs);
    return Object.keys(errs).length === 0;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (!validate()) {
      setError(t('buyerInquiries.form.fixErrors'));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        buyerName: form.buyerName,
        companyName: form.companyName,
        phone: form.phone,
        email: form.email,
        address: form.address,
        productName: form.productName,
        productId: form.productId,
        item: form.item?._id || null,
        quantity: form.quantity === '' ? 1 : Number(form.quantity),
        priority: form.priority,
        status: form.status,
        source: form.source,
        notes: form.notes,
      };
      // Each price is mapped from its own form field only - changing one
      // never touches another.
      payload.expectedPrice = form.expectedPrice === '' ? undefined : Number(form.expectedPrice);
      payload.mrp = form.mrp === '' ? undefined : Number(form.mrp);
      payload.hrMartPrice = form.hrMartPrice === '' ? undefined : Number(form.hrMartPrice);
      payload.followUpDate = form.followUpDate || undefined;

      if (enquiry) await buyerApi.updateEnquiry(enquiry._id, payload);
      else await buyerApi.createEnquiry(payload);
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={enquiry ? t('buyerInquiries.form.editTitle') : t('buyerInquiries.form.newTitle')} onClose={onClose}>
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      <form onSubmit={handleSubmit}>
        <h4 style={{ marginTop: 0 }}>{t('buyerInquiries.buyerInfoHeading')}</h4>
        <div className="form-grid">
          <div className="form-field">
            <label>{t('buyerInquiries.form.buyerName')} <span className="required">*</span></label>
            <input required value={form.buyerName} onChange={(e) => set('buyerName', e.target.value)} />
            {fieldErrors.buyerName && <span className="form-error">{fieldErrors.buyerName}</span>}
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.companyName')}</label>
            <input value={form.companyName} onChange={(e) => set('companyName', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.phone')} <span className="required">*</span></label>
            <input required value={form.phone} onChange={(e) => set('phone', e.target.value)} />
            {fieldErrors.phone && <span className="form-error">{fieldErrors.phone}</span>}
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.email')}</label>
            <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
            {fieldErrors.email && <span className="form-error">{fieldErrors.email}</span>}
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.inquirySource')}</label>
            <select value={form.source} onChange={(e) => set('source', e.target.value)}>
              {SALES_INQUIRY_SOURCE.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>
        <div className="form-field">
          <label>{t('buyerInquiries.form.address')}</label>
          <textarea rows={2} value={form.address} onChange={(e) => set('address', e.target.value)} />
        </div>

        <h4>{t('buyerInquiries.form.productInfoHeading')}</h4>
        <div className="form-grid">
          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
            <label>{t('buyerInquiries.form.productName')} <span className="required">*</span></label>
            <input required value={form.productName} onChange={(e) => set('productName', e.target.value)} />
            {fieldErrors.productName && <span className="form-error">{fieldErrors.productName}</span>}
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.productId')}</label>
            <input value={form.productId} onChange={(e) => set('productId', e.target.value)} />
          </div>
          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
            <label>{t('inventory.itemPicker.label')}</label>
            <ItemPicker value={form.item} onSelect={(item) => set('item', item)} />
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{t('inventory.itemPicker.hint')}</span>
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.quantity')}</label>
            <input type="number" min="0.01" step="any" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} />
            {fieldErrors.quantity && <span className="form-error">{fieldErrors.quantity}</span>}
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.expectedBuyingPrice')}</label>
            <input type="number" min="0" step="1" value={form.expectedPrice} onChange={(e) => set('expectedPrice', e.target.value)} />
            {fieldErrors.expectedPrice && <span className="form-error">{fieldErrors.expectedPrice}</span>}
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.mrp')}</label>
            <input type="number" min="0" step="1" value={form.mrp} onChange={(e) => set('mrp', e.target.value)} />
            {fieldErrors.mrp && <span className="form-error">{fieldErrors.mrp}</span>}
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.hrMartPrice')}</label>
            <input type="number" min="0" step="1" value={form.hrMartPrice} onChange={(e) => set('hrMartPrice', e.target.value)} />
            {fieldErrors.hrMartPrice && <span className="form-error">{fieldErrors.hrMartPrice}</span>}
          </div>
        </div>

        <h4>{t('buyerInquiries.trackingHeading')}</h4>
        <div className="form-grid">
          <div className="form-field">
            <label>{t('buyerInquiries.form.priority')}</label>
            <select value={form.priority} onChange={(e) => set('priority', e.target.value)}>
              {INQUIRY_PRIORITY.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.inquiryStatus')}</label>
            <select value={form.status} onChange={(e) => set('status', e.target.value)}>
              {BUYER_ENQUIRY_STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>{t('buyerInquiries.form.followUpDate')}</label>
            <input type="date" value={form.followUpDate} onChange={(e) => set('followUpDate', e.target.value)} />
          </div>
        </div>

        <div className="form-field">
          <label>{t('buyerInquiries.form.notes')}</label>
          <textarea rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('common.saving') : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
