import { useState } from 'react';
import { itemApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';
import { isWholeRupee } from '../../utils/money';

// Scoped pricing-only edit, since MRP/HR Mart Price (used on printed
// stickers) are usually set some time after the item is first received,
// not necessarily at creation. Shared by ItemDetail and the inline
// Print Sticker flow (ItemList/PrintStickerModal) so there is a single
// authorized place to set these prices.
export default function PricingFormModal({ item, onClose, onSaved }) {
  const { t } = useAuth();
  const [estimatedResaleValue, setEstimatedResaleValue] = useState(item.estimatedResaleValue ?? '');
  const [mrp, setMrp] = useState(item.mrp ?? '');
  const [hrMartPrice, setHrMartPrice] = useState(item.hrMartPrice ?? '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    for (const [value, label] of [[estimatedResaleValue, t('stickerControls.pricingModal.estimatedResaleValue')], [mrp, t('stickerControls.pricingModal.mrp')], [hrMartPrice, t('stickerControls.pricingModal.hrMartPrice')]]) {
      if (!isWholeRupee(value)) {
        setError(t('common.wholeRupeeError', { field: label }));
        return;
      }
    }
    setSaving(true);
    try {
      const updated = await itemApi.update(item._id, {
        estimatedResaleValue: estimatedResaleValue === '' ? undefined : Number(estimatedResaleValue),
        mrp: mrp === '' ? undefined : Number(mrp),
        hrMartPrice: hrMartPrice === '' ? undefined : Number(hrMartPrice),
      });
      onSaved(updated.data.data);
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal title={t('stickerControls.pricingModal.title')} onClose={onClose}>
      {error && <p className="form-error">{error}</p>}
      <form onSubmit={handleSubmit}>
        <div className="form-field">
          <label>{t('stickerControls.pricingModal.estimatedResaleValue')}</label>
          <input type="number" min="0" step="1" value={estimatedResaleValue} onChange={(e) => setEstimatedResaleValue(e.target.value)} />
        </div>
        <div className="form-field">
          <label>{t('stickerControls.pricingModal.mrp')}</label>
          <input type="number" min="0" step="1" value={mrp} onChange={(e) => setMrp(e.target.value)} />
        </div>
        <div className="form-field">
          <label>{t('stickerControls.pricingModal.hrMartPrice')}</label>
          <input type="number" min="0" step="1" value={hrMartPrice} onChange={(e) => setHrMartPrice(e.target.value)} />
        </div>
        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.cancel')}</button>
          <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('common.saving') : t('common.save')}</button>
        </div>
      </form>
    </Modal>
  );
}
