import { useEffect, useState } from 'react';
import { itemApi, customerApi, warehouseApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import FileUpload from '../../components/common/FileUpload';
import ItemPhotoManager from '../../components/common/ItemPhotoManager';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

const CONDITIONS = ['New', 'Good', 'Fair', 'Needs Repair', 'Damaged'];

export default function ItemForm({ onClose, onSaved }) {
  const { t } = useAuth();
  const [customers, setCustomers] = useState([]);
  const [locations, setLocations] = useState([]);
  const [form, setForm] = useState({
    // Phase INV-D: sku/model/serialNumber are no longer collected here (the
    // new Lead-to-Stock matching uses Name+Category+Brand+Size instead) -
    // the legacy database fields themselves are untouched and still exist
    // on the Item model/API for any item created before this phase.
    name: '', category: '', description: '', brand: '',
    owner: '', trackingType: 'Serialized', quantity: 1, unit: 'pcs',
    length: '', width: '', height: '',
    purchaseSource: '', purchaseDate: '', purchaseCost: '', estimatedResaleValue: '', mrp: '', hrMartPrice: '',
    condition: 'Good', currentLocation: '', storageAreaSqFt: '', receivedDate: '',
    expectedDispatchDate: '', mainPhoto: null, photos: [], documents: [],
  });
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    customerApi.list({ limit: 200 }).then((res) => setCustomers(res.data.data));
    warehouseApi.listLocations({ isActive: true }).then((res) => setLocations(res.data.data));
  }, []);

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value }));
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    // Final Change Phase, Change 3: whole-rupee amounts only - checked here
    // too (not just the backend) so the user sees the problem immediately.
    for (const [field, label] of [
      ['purchaseCost', t('inventory.form.purchaseCost')],
      ['estimatedResaleValue', t('inventory.form.estimatedResaleValue')],
      ['mrp', t('inventory.form.mrpForStickers')],
      ['hrMartPrice', t('inventory.form.hrMartPriceForStickers')],
    ]) {
      if (!isWholeRupee(form[field])) {
        setError(t('common.wholeRupeeError', { field: label }));
        return;
      }
    }
    setSaving(true);
    try {
      const payload = { ...form, purchaseCost: Number(form.purchaseCost), quantity: Number(form.quantity) };
      if (form.estimatedResaleValue) payload.estimatedResaleValue = Number(form.estimatedResaleValue);
      if (form.mrp) payload.mrp = Number(form.mrp);
      else delete payload.mrp;
      if (form.hrMartPrice) payload.hrMartPrice = Number(form.hrMartPrice);
      else delete payload.hrMartPrice;
      if (form.length) payload.length = Number(form.length);
      else delete payload.length;
      if (form.width) payload.width = Number(form.width);
      else delete payload.width;
      if (form.height) payload.height = Number(form.height);
      else delete payload.height;
      if (form.storageAreaSqFt) payload.storageAreaSqFt = Number(form.storageAreaSqFt);
      if (!payload.currentLocation) delete payload.currentLocation;
      await itemApi.create(payload);
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={t('inventory.form.newTitle')} onClose={onClose} size="lg">
      {error && <p className="form-error" style={{ marginBottom: 12 }}>{error}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-grid">
          <div className="form-field">
            <label>{t('inventory.form.itemName')} <span className="required">*</span></label>
            <input required value={form.name} onChange={(e) => set('name', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.category')} <span className="required">*</span></label>
            <input required value={form.category} onChange={(e) => set('category', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.brand')}</label>
            <input value={form.brand} onChange={(e) => set('brand', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.ownerCustomer')} <span className="required">*</span></label>
            <select required value={form.owner} onChange={(e) => set('owner', e.target.value)}>
              <option value="">{t('inventory.form.selectOwner')}</option>
              {customers.map((c) => (
                <option key={c._id} value={c._id}>{c.businessName || c.name} ({c.customerId})</option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label>{t('inventory.form.trackingType')}</label>
            <select value={form.trackingType} onChange={(e) => set('trackingType', e.target.value)}>
              <option value="Serialized">{t('inventory.form.serializedOption')}</option>
              <option value="Batch">{t('inventory.form.batchOption')}</option>
            </select>
          </div>
          {form.trackingType === 'Batch' && (
            <div className="form-field">
              <label>{t('inventory.form.quantity')}</label>
              <input type="number" min="1" value={form.quantity} onChange={(e) => set('quantity', e.target.value)} />
              <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{t('inventory.form.quantityBatchHint')}</span>
            </div>
          )}
          <div className="form-field">
            <label>{t('inventory.form.condition')}</label>
            <select value={form.condition} onChange={(e) => set('condition', e.target.value)}>
              {CONDITIONS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          {/* Bug fix: no explicit step defaults to step=1 - length/width/
              height all allow decimals server-side (itemValidators.js uses
              isFloat for each), so step="any" is the correct fix. */}
          <div className="form-field">
            <label>{t('inventory.form.length')} ({t('inventory.form.ft')})</label>
            <input type="number" min="0" step="any" value={form.length} onChange={(e) => set('length', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.width')} ({t('inventory.form.ft')})</label>
            <input type="number" min="0" step="any" value={form.width} onChange={(e) => set('width', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.height')} ({t('inventory.form.ft')})</label>
            <input type="number" min="0" step="any" value={form.height} onChange={(e) => set('height', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.purchaseSource')}</label>
            <input value={form.purchaseSource} onChange={(e) => set('purchaseSource', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.purchaseDate')}</label>
            <input type="date" value={form.purchaseDate} onChange={(e) => set('purchaseDate', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{form.trackingType === 'Batch' ? t('inventory.form.purchaseCostPerUnit') : t('inventory.form.purchaseCost')} <span className="required">*</span></label>
            <input required type="number" min="0" step="1" value={form.purchaseCost} onChange={(e) => set('purchaseCost', e.target.value)} />
            {form.trackingType === 'Batch' && <span style={{ fontSize: 12, color: 'var(--color-text-muted)' }}>{t('inventory.form.purchaseCostBatchHint')}</span>}
          </div>
          <div className="form-field">
            <label>{t('inventory.form.estimatedResaleValue')}</label>
            <input type="number" min="0" step="1" value={form.estimatedResaleValue} onChange={(e) => set('estimatedResaleValue', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.mrpForStickers')}</label>
            <input type="number" min="0" step="1" value={form.mrp} onChange={(e) => set('mrp', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.hrMartPriceForStickers')}</label>
            <input type="number" min="0" step="1" value={form.hrMartPrice} onChange={(e) => set('hrMartPrice', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.warehouseLocation')}</label>
            <select value={form.currentLocation} onChange={(e) => set('currentLocation', e.target.value)}>
              <option value="">{t('inventory.form.notYetAssigned')}</option>
              {locations.map((l) => (
                <option key={l._id} value={l._id}>{l.code} (Zone {l.zone}, {l.areaSqFt} sqft total)</option>
              ))}
            </select>
          </div>
          {form.currentLocation && (
            <div className="form-field">
              <label>{t('inventory.form.storageArea')}</label>
              {/* Bug fix: no explicit step defaults to step=1 - area in sq ft
                  is naturally fractional, so step="any" is the correct fix
                  (same as ItemDetail.jsx's identical field). */}
              <input type="number" min="0" step="any" value={form.storageAreaSqFt} onChange={(e) => set('storageAreaSqFt', e.target.value)} />
            </div>
          )}
          <div className="form-field">
            <label>{t('inventory.form.receivedDate')}</label>
            <input type="date" value={form.receivedDate} onChange={(e) => set('receivedDate', e.target.value)} />
          </div>
          <div className="form-field">
            <label>{t('inventory.form.expectedDispatchDate')}</label>
            <input type="date" value={form.expectedDispatchDate} onChange={(e) => set('expectedDispatchDate', e.target.value)} />
          </div>
        </div>
        <div className="form-field">
          <label>{t('inventory.form.description')}</label>
          <textarea rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} />
        </div>

        <ItemPhotoManager
          mainPhoto={form.mainPhoto}
          photos={form.photos}
          onChange={({ mainPhoto, photos }) => setForm((f) => ({ ...f, mainPhoto, photos }))}
        />
        <FileUpload folder="items" label={t('inventory.form.billsDocuments')} files={form.documents} onChange={(f) => set('documents', f)} />

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('common.saving') : t('inventory.form.createItem')}</button>
        </div>
      </form>
    </Modal>
  );
}
