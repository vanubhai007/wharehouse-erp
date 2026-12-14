import { useEffect, useState } from 'react';
import { itemApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import Modal from '../../components/common/Modal';
import { formatCurrency } from '../../utils/format';
import PricingFormModal from './PricingFormModal';
import useOwners, { ownerName } from './useOwners';
import Sticker from '../stickers/Sticker';
import '../stickers/Sticker.css';
import { useAuth } from '../../context/AuthContext';

// Prints stickers for all of one owner's inventory items at once, using the
// same Sticker component and print isolation as the single-item
// PrintStickerModal. Items are loaded with the inventory list's own owner
// filter (every page), every item starts selected, and each has its own copy
// count. Printing is blocked while a selected item has no MRP/HR Mart Price,
// or when the total number of stickers is over MAX_STICKERS.
const PAGE_SIZE = 100;
const MAX_COPIES_PER_ITEM = 50;
const MAX_STICKERS = 1000;

const needsPricing = (item) => item.mrp == null || item.hrMartPrice == null;

async function fetchOwnerItems(ownerId) {
  const items = [];
  let page = 1;
  let totalPages = 1;
  do {
    const res = await itemApi.list({ owner: ownerId, page, limit: PAGE_SIZE });
    items.push(...res.data.data);
    totalPages = res.data.pagination.totalPages;
    page += 1;
  } while (page <= totalPages);
  // Only this owner's items, each once, even if the data changed between pages.
  const seen = new Set();
  return items.filter((i) => {
    if (String(i.owner?._id ?? i.owner) !== String(ownerId) || seen.has(i._id)) return false;
    seen.add(i._id);
    return true;
  });
}

export default function BulkStickerModal({ initialOwner = '', onClose, onItemUpdated }) {
  const { t } = useAuth();
  const { owners, loading: ownersLoading, error: ownersError } = useOwners();
  const [ownerId, setOwnerId] = useState(initialOwner);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [selected, setSelected] = useState(() => new Set());
  const [copies, setCopies] = useState({});
  const [pricingItem, setPricingItem] = useState(null);

  useEffect(() => {
    setItems([]);
    setSelected(new Set());
    setCopies({});
    setError('');
    if (!ownerId) return undefined;
    let active = true;
    setLoading(true);
    fetchOwnerItems(ownerId)
      .then((list) => {
        if (!active) return;
        setItems(list);
        setSelected(new Set(list.map((i) => i._id)));
        setCopies(Object.fromEntries(list.map((i) => [i._id, 1])));
      })
      .catch((err) => active && setError(apiErrorMessage(err)))
      .finally(() => active && setLoading(false));
    return () => { active = false; };
  }, [ownerId]);

  const chosen = items.filter((i) => selected.has(i._id));
  const missing = chosen.filter(needsPricing);
  const totalStickers = chosen.reduce((sum, i) => sum + (copies[i._id] || 1), 0);
  const overCap = totalStickers > MAX_STICKERS;
  const canPrint = chosen.length > 0 && missing.length === 0 && !overCap;

  function toggle(id) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function setItemCopies(id, value) {
    const n = Math.min(MAX_COPIES_PER_ITEM, Math.max(1, Math.floor(Number(value)) || 1));
    setCopies((prev) => ({ ...prev, [id]: n }));
  }

  function handlePrint() {
    if (!canPrint) return;
    window.print();
  }

  return (
    <>
      <Modal title={t('stickerControls.bulkModal.title')} onClose={onClose}>
        <div className="form-field" style={{ maxWidth: 420 }}>
          <label>{t('stickerControls.bulkModal.ownerLabel')}</label>
          <select value={ownerId} onChange={(e) => setOwnerId(e.target.value)} disabled={ownersLoading}>
            <option value="">{ownersLoading ? t('stickerControls.bulkModal.loadingOwners') : t('stickerControls.bulkModal.selectOwner')}</option>
            {owners.map((o) => (
              <option key={o._id} value={o._id}>{ownerName(o)} ({o.customerId})</option>
            ))}
          </select>
        </div>
        {ownersError && <div className="form-error">{ownersError}</div>}
        {error && <div className="form-error">{error}</div>}
        {loading && <p>{t('stickerControls.bulkModal.loadingItems')}</p>}

        {ownerId && !loading && !error && items.length === 0 && <p>{t('stickerControls.bulkModal.noItems')}</p>}

        {items.length > 0 && (
          <>
            <div style={{ display: 'flex', gap: 8, alignItems: 'center', margin: '12px 0 8px', flexWrap: 'wrap' }}>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => setSelected(new Set(items.map((i) => i._id)))}>{t('stickerControls.bulkModal.selectAll')}</button>
              <button type="button" className="btn btn-sm btn-secondary" onClick={() => setSelected(new Set())}>{t('stickerControls.bulkModal.selectNone')}</button>
              <span data-testid="bulk-summary" style={{ fontSize: 13, color: 'var(--color-text-muted)' }}>
                {t(totalStickers === 1 ? 'stickerControls.bulkModal.summary' : 'stickerControls.bulkModal.summaryPlural', { chosen: chosen.length, total: items.length, count: totalStickers })}
              </span>
            </div>

            <div style={{ maxHeight: '45vh', overflowY: 'auto' }}>
              <table className="data-table">
                <thead>
                  <tr><th /><th>{t('stickerControls.bulkModal.col.itemId')}</th><th>{t('stickerControls.bulkModal.col.name')}</th><th>{t('stickerControls.bulkModal.col.mrp')}</th><th>{t('stickerControls.bulkModal.col.hrMartPrice')}</th><th>{t('stickerControls.bulkModal.col.copies')}</th></tr>
                </thead>
                <tbody>
                  {items.map((i) => (
                    <tr key={i._id} data-item-id={i.itemId}>
                      <td><input type="checkbox" aria-label={t('stickerControls.bulkModal.selectAriaLabel', { id: i.itemId })} checked={selected.has(i._id)} onChange={() => toggle(i._id)} /></td>
                      <td style={{ whiteSpace: 'nowrap' }}>{i.itemId}</td>
                      <td>{i.name}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{i.mrp == null ? <span style={{ color: 'var(--color-danger)' }}>{t('stickerControls.bulkModal.notSet')}</span> : formatCurrency(i.mrp)}</td>
                      <td style={{ whiteSpace: 'nowrap' }}>{i.hrMartPrice == null ? <span style={{ color: 'var(--color-danger)' }}>{t('stickerControls.bulkModal.notSet')}</span> : formatCurrency(i.hrMartPrice)}</td>
                      <td>
                        <input
                          type="number"
                          min="1"
                          max={MAX_COPIES_PER_ITEM}
                          aria-label={t('stickerControls.bulkModal.copiesAriaLabel', { id: i.itemId })}
                          value={copies[i._id] || 1}
                          onChange={(e) => setItemCopies(i._id, e.target.value)}
                          style={{ width: 64 }}
                        />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {missing.length > 0 && (
              <div className="form-error" data-testid="bulk-missing" style={{ marginTop: 12 }}>
                {t(missing.length === 1 ? 'stickerControls.bulkModal.missingSingular' : 'stickerControls.bulkModal.missingPlural', { count: missing.length })}
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                  {missing.map((i) => (
                    <li key={i._id}>
                      {i.itemId} - {i.name}{' '}
                      <button type="button" className="btn btn-sm btn-primary" onClick={() => setPricingItem(i)}>{t('stickerControls.printModal.editPricing')}</button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {overCap && (
              <div className="form-error" data-testid="bulk-overcap" style={{ marginTop: 12 }}>
                {t('stickerControls.bulkModal.overCap', { count: totalStickers, max: MAX_STICKERS })}
              </div>
            )}
          </>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
          <button type="button" className="btn btn-secondary" onClick={onClose}>{t('common.close')}</button>
          <button type="button" className="btn btn-primary" onClick={handlePrint} disabled={!canPrint}>
            {t(totalStickers === 1 ? 'stickerControls.printModal.printSticker' : 'stickerControls.printModal.printStickers', { count: totalStickers })}
          </button>
        </div>
      </Modal>

      {pricingItem && (
        <PricingFormModal
          item={pricingItem}
          onClose={() => setPricingItem(null)}
          onSaved={(updated) => {
            setPricingItem(null);
            setItems((list) => list.map((row) => (row._id === updated._id ? { ...row, ...updated, owner: row.owner, currentLocation: row.currentLocation } : row)));
            if (onItemUpdated) onItemUpdated(updated);
          }}
        />
      )}

      {/* Print source, as in PrintStickerModal: off-screen until @media print
          (Sticker.css). Only rendered when printing is allowed, so a sticker
          without a real price or over the limit can never be printed. */}
      {canPrint && (
        <div className="sticker-print-root">
          {chosen.flatMap((i) => Array.from({ length: copies[i._id] || 1 }, (_, n) => (
            <Sticker key={`${i._id}-${n}`} row={{ productId: i.itemId, mrp: i.mrp, hrMartPrice: i.hrMartPrice, qrCodeUrl: i.qrCodeUrl }} />
          )))}
        </div>
      )}
    </>
  );
}
