import { useState } from 'react';
import Modal from '../../components/common/Modal';
import PricingFormModal from './PricingFormModal';
import Sticker from '../stickers/Sticker';
import '../stickers/Sticker.css';
import { useAuth } from '../../context/AuthContext';

// Prints a sticker for an EXISTING inventory item only - there is no
// separate Sticker Generator page. Every printed field (Product ID, MRP,
// HR Mart Price, QR code) is read live from the item record, never typed or
// invented here - the QR code is the item's existing one (item.qrCodeUrl,
// generated once at item creation), not a new one generated for printing.
export default function PrintStickerModal({ item, onClose, onItemUpdated }) {
  const { t } = useAuth();
  const [localItem, setLocalItem] = useState(item);
  const [copies, setCopies] = useState(1);
  const [pricingModal, setPricingModal] = useState(false);

  const missingMrp = localItem.mrp == null;
  const missingHrPrice = localItem.hrMartPrice == null;
  const missingPrice = missingMrp || missingHrPrice;

  const row = {
    productId: localItem.itemId,
    mrp: localItem.mrp,
    hrMartPrice: localItem.hrMartPrice,
    qrCodeUrl: localItem.qrCodeUrl,
  };

  function handlePrint() {
    if (missingPrice) return;
    window.print();
  }

  return (
    <>
      <Modal title={t('stickerControls.printModal.title', { itemId: localItem.itemId })} onClose={onClose}>
        <p style={{ color: 'var(--color-text-muted)', marginTop: 0, fontSize: 13 }}>
          {t('stickerControls.printModal.hint')}
        </p>

        {missingPrice && (
          <div className="form-error" style={{ marginBottom: 14 }}>
            {missingMrp && missingHrPrice
              ? t('stickerControls.printModal.missingBoth')
              : missingMrp
              ? t('stickerControls.printModal.missingMrp')
              : t('stickerControls.printModal.missingHrPrice')}{' '}
            {t('stickerControls.printModal.printingBlocked')}{' '}
            <button type="button" className="btn btn-sm btn-primary" onClick={() => setPricingModal(true)}>
              {t('stickerControls.printModal.editPricing')}
            </button>
          </div>
        )}

        <div className="form-field" style={{ maxWidth: 180 }}>
          <label>{t('stickerControls.printModal.numberOfCopies')}</label>
          <input
            type="number"
            min="1"
            value={copies}
            onChange={(e) => setCopies(Math.max(1, Number(e.target.value) || 1))}
          />
        </div>

        <p style={{ fontSize: 12, color: 'var(--color-text-muted)', marginBottom: 6 }}>
          {t('stickerControls.printModal.previewLabel')}
        </p>
        <div className="sticker-modal-preview">
          <Sticker row={row} />
        </div>

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>
            {t('common.close')}
          </button>
          <button type="button" className="btn btn-primary" onClick={handlePrint} disabled={missingPrice}>
            {t(copies > 1 ? 'stickerControls.printModal.printStickers' : 'stickerControls.printModal.printSticker', { count: copies })}
          </button>
        </div>
      </Modal>

      {pricingModal && (
        <PricingFormModal
          item={localItem}
          onClose={() => setPricingModal(false)}
          onSaved={(updated) => {
            setPricingModal(false);
            setLocalItem(updated);
            if (onItemUpdated) onItemUpdated(updated);
          }}
        />
      )}

      {/* Real print source, kept off-screen until @media print repositions
          it (see Sticker.css) - intentionally not nested inside the modal
          above, so print isolation never depends on the modal's layout. */}
      <div className="sticker-print-root">
        {Array.from({ length: copies }, (_, i) => (
          <Sticker key={i} row={row} />
        ))}
      </div>
    </>
  );
}
