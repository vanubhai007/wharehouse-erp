import { useEffect, useState } from 'react';
import { salesInquiryApi, userApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import ItemPicker from '../../components/common/ItemPicker';
import { SALES_INQUIRY_SOURCE, SALES_INQUIRY_STATUS, INQUIRY_PRIORITY } from '../../utils/constants';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

// Every field here is entered manually by the user. A product does NOT
// need to exist in Inventory - productName/productId are free text, and
// expectedPrice/mrp/hrMartPrice are independent, directly-editable fields
// that are never auto-replaced by inventory data.
const emptyForm = {
  contactName: '',
  company: '',
  phone: '',
  email: '',
  address: '',
  source: 'Other',
  productName: '',
  productId: '',
  item: null,
  brand: '',
  category: '',
  model: '',
  length: '',
  width: '',
  height: '',
  specifications: '',
  quantity: 1,
  expectedPrice: '',
  mrp: '',
  hrMartPrice: '',
  priority: 'Medium',
  status: 'New',
  assignedTo: '',
  followUpDate: '',
  notes: '',
};

function toFormState(inquiry) {
  return {
    contactName: inquiry.contactName || '',
    company: inquiry.company || '',
    phone: inquiry.phone || '',
    email: inquiry.email || '',
    address: inquiry.address || '',
    source: inquiry.source || 'Other',
    productName: inquiry.productName || '',
    productId: inquiry.productId || '',
    item: inquiry.item || null,
    brand: inquiry.brand || '',
    category: inquiry.category || '',
    model: inquiry.model || '',
    length: inquiry.length ?? '',
    width: inquiry.width ?? '',
    height: inquiry.height ?? '',
    specifications: inquiry.specifications || '',
    quantity: inquiry.quantity ?? 1,
    expectedPrice: inquiry.expectedPrice ?? '',
    mrp: inquiry.mrp ?? '',
    hrMartPrice: inquiry.hrMartPrice ?? '',
    priority: inquiry.priority || 'Medium',
    status: inquiry.status || 'New',
    assignedTo: inquiry.assignedTo?._id || inquiry.assignedTo || '',
    followUpDate: inquiry.followUpDate ? inquiry.followUpDate.slice(0, 10) : '',
    notes: inquiry.notes || '',
  };
}

export default function SalesInquiryForm({ inquiry, onClose, onSaved }) {
  const { user, t } = useAuth();
  const [staff, setStaff] = useState([]);
  const [form, setForm] = useState(inquiry ? toFormState(inquiry) : emptyForm);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (user?.role === 'Admin') userApi.list({ limit: 100 }).then((res) => setStaff(res.data.data)).catch(() => {});
  }, [user]);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
    setFieldErrors((fe) => ({ ...fe, [field]: undefined }));
  }

  function validate() {
    const errs = {};
    if (!form.contactName.trim()) errs.contactName = t('salesInquiries.form.contactNameRequired');
    if (!form.phone.trim()) errs.phone = t('salesInquiries.form.phoneRequired');
    if (form.email && !/^\S+@\S+\.\S+$/.test(form.email)) errs.email = t('salesInquiries.form.invalidEmail');
    if (!form.productName.trim()) errs.productName = t('salesInquiries.form.productNameRequired');
    for (const [field, labelKey] of [
      ['quantity', 'salesInquiries.form.fieldQuantity'],
      ['expectedPrice', 'salesInquiries.form.fieldExpectedPrice'],
      ['mrp', 'salesInquiries.form.fieldMrp'],
      ['hrMartPrice', 'salesInquiries.form.fieldHrMartPrice'],
    ]) {
      const v = form[field];
      if (v !== '' && v !== null && v !== undefined && (isNaN(Number(v)) || Number(v) < 0)) {
        errs[field] = t('salesInquiries.form.mustBeNonNegative', { field: t(labelKey) });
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
      setError(t('salesInquiries.form.fixHighlighted'));
      return;
    }
    setSaving(true);
    try {
      const payload = {
        contactName: form.contactName,
        company: form.company,
        phone: form.phone,
        email: form.email,
        address: form.address,
        source: form.source,
        productName: form.productName,
        productId: form.productId,
        item: form.item?._id || null,
        brand: form.brand,
        category: form.category,
        model: form.model,
        specifications: form.specifications,
        length: form.length === '' ? undefined : Number(form.length),
        width: form.width === '' ? undefined : Number(form.width),
        height: form.height === '' ? undefined : Number(form.height),
        quantity: form.quantity === '' ? 1 : Number(form.quantity),
        priority: form.priority,
        status: form.status,
        notes: form.notes,
      };
      // Each price is mapped from its own form field only - changing one
      // never touches another.
      payload.expectedPrice = form.expectedPrice === '' ? undefined : Number(form.expectedPrice);
      payload.mrp = form.mrp === '' ? undefined : Number(form.mrp);
      payload.hrMartPrice = form.hrMartPrice === '' ? undefined : Number(form.hrMartPrice);
      payload.assignedTo = form.assignedTo || undefined;
      payload.followUpDate = form.followUpDate || undefined;

      if (inquiry) await salesInquiryApi.update(inquiry._id, payload);
      else await salesInquiryApi.create(payload);
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={inquiry ? t('salesInquiries.form.editTitle') : t('salesInquiries.form.newTitle')} onClose={onClose}>
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      <form onSubmit={handleSubmit}>
        <h4 style={{ marginTop: 0 }}>{t('salesInquiries.contactInfo')}</h4>
        <div className="form-grid">
          <div className="form-field">
            <label>{t('salesInquiries.form.contactPersonName')} <span className="required">*</span></label>
            <input required value={form.contactName} onChange={(e) => set('contactName', e.target.value)} />
            {fieldErrors.contactName && <span className="form-error">{fieldErrors.contactName}</span>}
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.companyName')}</label>
            <input value={form.company} onChange={(e) => set('company', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.phoneNumber')} <span className="required">*</span></label>
            <input required value={form.phone} onChange={(e) => set('phone', e.target.value)} />
            {fieldErrors.phone && <span className="form-error">{fieldErrors.phone}</span>}
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.email')}</label>
            <input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} />
            {fieldErrors.email && <span className="form-error">{fieldErrors.email}</span>}
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.inquirySource')}</label>
            <select value={form.source} onChange={(e) => set('source', e.target.value)}>
              {SALES_INQUIRY_SOURCE.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>
        <div className="form-field">
          <label>{t('salesInquiries.form.address')}</label>
          <textarea rows={2} value={form.address} onChange={(e) => set('address', e.target.value)} />
        </div>

        <h4>{t('salesInquiries.form.productInfoHint')}</h4>
        <div className="form-grid">
          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
            <label>{t('salesInquiries.form.productNameLabel')} <span className="required">*</span></label>
            <input required value={form.productName} onChange={(e) => set('productName', e.target.value)} placeholder={t('salesInquiries.form.productNamePlaceholder')} />
            {fieldErrors.productName && <span className="form-error">{fieldErrors.productName}</span>}
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.productIdLabel')}</label>
            <input value={form.productId} onChange={(e) => set('productId', e.target.value)} placeholder={t('salesInquiries.form.productIdPlaceholder')} />
          </div>
          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
            <label>{t('inventory.itemPicker.label')}</label>
            <ItemPicker value={form.item} onSelect={(item) => set('item', item)} />
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{t('inventory.itemPicker.hint')}</span>
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.brandLabel')}</label>
            <input value={form.brand} onChange={(e) => set('brand', e.target.value)} placeholder={t('salesInquiries.form.brandPlaceholder')} />
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.categoryLabel')}</label>
            <input value={form.category} onChange={(e) => set('category', e.target.value)} placeholder={t('salesInquiries.form.categoryPlaceholder')} />
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.modelLabel')}</label>
            <input value={form.model} onChange={(e) => set('model', e.target.value)} placeholder={t('salesInquiries.form.modelPlaceholder')} />
          </div>
          {/* Bug fix: no explicit step defaults to step=1 - length/width/
              height all allow decimals server-side (salesInquiryValidators.js
              uses isFloat for each, same convention as Item's own
              length/width/height), so step="any" is the correct fix. */}
          <div className="form-field">
            <label>{t('salesInquiries.form.lengthLabel')} ({t('inventory.form.ft')})</label>
            <input type="number" min="0" step="any" value={form.length} onChange={(e) => set('length', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.widthLabel')} ({t('inventory.form.ft')})</label>
            <input type="number" min="0" step="any" value={form.width} onChange={(e) => set('width', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.heightLabel')} ({t('inventory.form.ft')})</label>
            <input type="number" min="0" step="any" value={form.height} onChange={(e) => set('height', e.target.value)} />
            <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{t('salesInquiries.form.sizeHint')}</span>
          </div>
          <div className="form-field" style={{ gridColumn: '1 / -1' }}>
            <label>{t('salesInquiries.form.specificationsLabel')}</label>
            <textarea rows={2} value={form.specifications} onChange={(e) => set('specifications', e.target.value)} placeholder={t('salesInquiries.form.specificationsPlaceholder')} />
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.quantityLabel')}</label>
            <input type="number" min="0.01" step="any" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} />
            {fieldErrors.quantity && <span className="form-error">{fieldErrors.quantity}</span>}
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.expectedPriceBudgetLabel')}</label>
            <input type="number" min="0" step="1" value={form.expectedPrice} onChange={(e) => set('expectedPrice', e.target.value)} />
            {fieldErrors.expectedPrice && <span className="form-error">{fieldErrors.expectedPrice}</span>}
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.mrpIfApplicable')}</label>
            <input type="number" min="0" step="1" value={form.mrp} onChange={(e) => set('mrp', e.target.value)} />
            {fieldErrors.mrp && <span className="form-error">{fieldErrors.mrp}</span>}
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.hrMartPriceIfApplicable')}</label>
            <input type="number" min="0" step="1" value={form.hrMartPrice} onChange={(e) => set('hrMartPrice', e.target.value)} />
            {fieldErrors.hrMartPrice && <span className="form-error">{fieldErrors.hrMartPrice}</span>}
          </div>
        </div>

        <h4>{t('salesInquiries.tracking')}</h4>
        <div className="form-grid">
          <div className="form-field">
            <label>{t('salesInquiries.form.priorityLabel')}</label>
            <select value={form.priority} onChange={(e) => set('priority', e.target.value)}>
              {INQUIRY_PRIORITY.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.inquiryStatus')}</label>
            {/* Phase INV-E: Converted is a workflow outcome of the dedicated
                Convert to Buyer action only, never a directly-selectable
                value here - same convention SalesInquiryList's inline
                status select already follows. */}
            <select value={form.status} onChange={(e) => set('status', e.target.value)}>
              {SALES_INQUIRY_STATUS.filter((s) => s !== 'Converted' || form.status === 'Converted').map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div className="form-field">
            <label>{t('salesInquiries.form.followUpDateLabel')}</label>
            <input type="date" value={form.followUpDate} onChange={(e) => set('followUpDate', e.target.value)} />
          </div>
          {staff.length > 0 && (
            <div className="form-field">
              <label>{t('salesInquiries.form.assignedToLabel')}</label>
              <select value={form.assignedTo} onChange={(e) => set('assignedTo', e.target.value)}>
                <option value="">{t('salesInquiries.form.unassigned')}</option>
                {staff.map((s) => <option key={s._id} value={s._id}>{s.name} ({s.role})</option>)}
              </select>
            </div>
          )}
        </div>

        <div className="form-field">
          <label>{t('salesInquiries.form.notesAndRequirements')}</label>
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
