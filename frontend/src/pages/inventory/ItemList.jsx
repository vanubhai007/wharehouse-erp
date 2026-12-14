import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { itemApi } from '../../api/endpoints';
import { apiErrorMessage, downloadAuthenticated } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import { safeImageSrc } from '../../utils/safeUrl';
import Pagination from '../../components/common/Pagination';
import StatusBadge from '../../components/common/StatusBadge';
import { formatCurrency } from '../../utils/format';
import { ITEM_STATUS } from '../../utils/constants';
import { effectiveItemStatus, batchQuantitySummary } from '../../utils/itemStatus';
import ItemForm from './ItemForm';
import PrintStickerModal from './PrintStickerModal';
import BulkStickerModal from './BulkStickerModal';
import useOwners, { ownerName } from './useOwners';
import Modal from '../../components/common/Modal';
import { useAuth } from '../../context/AuthContext';

// Matches the server's limit on items per "Download Selected" PDF.
const MAX_SELECTED_FOR_PDF = 200;

// Professional Inventory Status Filtering: the primary workflow states get
// their own tab (with a live count badge), sharing the exact same `status`
// state as the plain dropdown below it - so either control can set it, and
// neither one ever gets out of sync with the other. Every ITEM_STATUS value
// not listed here (Handover Pending, Received, In Warehouse, Sale Proposed,
// Approval Pending, Approved) stays reachable through that dropdown -
// nothing is removed or renamed.
const STATUS_TABS = [
  { value: '', labelKey: 'inventory.tab.all', countKey: 'all' },
  { value: 'Available for Sale', labelKey: 'status.availableForSale', countKey: 'Available for Sale' },
  { value: 'Sold', labelKey: 'status.sold', countKey: 'Sold' },
  { value: 'Dispatch Pending', labelKey: 'status.dispatchPending', countKey: 'Dispatch Pending' },
  { value: 'Dispatched', labelKey: 'status.dispatched', countKey: 'Dispatched' },
  { value: 'Closed', labelKey: 'inventory.tab.deliveredClosed', countKey: 'Closed' },
  { value: 'Under Refurbishment', labelKey: 'status.underRefurbishment', countKey: 'Under Refurbishment' },
];

const istDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

export default function ItemList() {
  const { can, t, user } = useAuth();
  // Final Change Phase, Change 4: see CustomerList.jsx for the full rationale.
  const isAdmin = user?.role === 'Admin';
  const [params, setParams] = useSearchParams();
  const [data, setData] = useState({ data: [], pagination: { page: 1, totalPages: 1 } });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [search, setSearch] = useState(params.get('search') || '');
  const [status, setStatus] = useState(params.get('status') || '');
  const [owner, setOwner] = useState(params.get('owner') || '');
  const [showArchived, setShowArchived] = useState(false);
  const [showCompleted, setShowCompleted] = useState(false);
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState('');
  const [stickerItem, setStickerItem] = useState(null);
  const [bulkStickers, setBulkStickers] = useState(false);
  // Selected rows for "Download Selected", kept across pages: _id -> itemId.
  const [selected, setSelected] = useState(() => new Map());
  const [restoreTarget, setRestoreTarget] = useState(null);
  const [restoreReason, setRestoreReason] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const [counts, setCounts] = useState({});
  const { owners } = useOwners();

  // Tab badge counts are independent of search/page/the current status
  // itself (a count must not disappear just because its own tab is
  // selected) - only isArchived inclusion can change them, so this is its
  // own effect rather than piggybacking on load() below, to avoid an extra
  // request on every search keystroke or page change.
  useEffect(() => {
    itemApi
      .statusCounts({ includeArchived: showArchived ? 'true' : undefined })
      .then((res) => setCounts(res.data.data))
      .catch(() => {});
  }, [showArchived]);

  function load() {
    setLoading(true);
    setError('');
    itemApi
      .list({
        search,
        status,
        owner,
        page,
        limit: 15,
        includeArchived: showArchived ? 'true' : undefined,
        excludeCompleted: showCompleted ? undefined : 'true',
      })
      .then((res) => setData(res.data))
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }

  useEffect(load, [page, status, owner, showArchived, showCompleted]);
  useEffect(() => {
    const t = setTimeout(() => { setPage(1); load(); }, 350);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    const next = {};
    if (search) next.search = search;
    if (status) next.status = status;
    if (owner) next.owner = owner;
    setParams(next, { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search, status, owner]);

  // Downloads the currently filtered list (search + status + owner) as a PDF:
  // every matching item, not just this page (within the PDF's row limit).
  async function handleDownloadPdf() {
    setExporting(true);
    setExportError('');
    try {
      // Dated in IST, matching the date printed inside the PDF.
      await downloadAuthenticated(
        itemApi.exportPdfPath({ search, status, owner, excludeCompleted: showCompleted ? undefined : 'true' }),
        `inventory-${istDay()}.pdf`
      );
    } catch (err) {
      setExportError(apiErrorMessage(err));
    } finally {
      setExporting(false);
    }
  }

  // Downloads exactly the ticked items (whatever the current filters).
  async function handleDownloadSelected() {
    if (selected.size === 0 || selected.size > MAX_SELECTED_FOR_PDF) return;
    setExporting(true);
    setExportError('');
    try {
      await downloadAuthenticated(itemApi.exportPdfPath({ ids: [...selected.keys()].join(',') }), `inventory-selected-${istDay()}.pdf`);
    } catch (err) {
      setExportError(apiErrorMessage(err));
    } finally {
      setExporting(false);
    }
  }

  function toggleSelected(item) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(item._id)) next.delete(item._id); else next.set(item._id, item.itemId);
      return next;
    });
  }

  const pageAllSelected = data.data.length > 0 && data.data.every((i) => selected.has(i._id));
  function togglePage() {
    setSelected((prev) => {
      const next = new Map(prev);
      data.data.forEach((i) => (pageAllSelected ? next.delete(i._id) : next.set(i._id, i.itemId)));
      return next;
    });
  }

  async function confirmRestore() {
    const reason = restoreReason.trim();
    if (!reason) {
      setRestoreError(t('common.reasonRequired'));
      return;
    }
    setRestoring(true);
    setRestoreError('');
    try {
      await itemApi.restore(restoreTarget._id, { reason });
      setRestoreTarget(null);
      setRestoreReason('');
      load();
    } catch (err) {
      setRestoreError(apiErrorMessage(err));
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('inventory.title')}</h1>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-secondary" onClick={handleDownloadPdf} disabled={exporting}>
            {exporting ? t('inventory.preparingPdf') : t('inventory.downloadPdf')}
          </button>
          <button className="btn btn-secondary" onClick={() => setBulkStickers(true)}>{t('inventory.printOwnerStickers')}</button>
          <button className="btn btn-primary" onClick={() => setShowForm(true)}>{t('inventory.new')}</button>
        </div>
      </div>

      {exportError && <p className="form-error">{exportError}</p>}

      <div className="tabs">
        {STATUS_TABS.map((tabDef) => (
          <button
            key={tabDef.value}
            className={`tab-btn ${status === tabDef.value ? 'active' : ''}`}
            onClick={() => { setStatus(tabDef.value); setPage(1); }}
          >
            {t(tabDef.labelKey)} ({counts[tabDef.countKey] ?? 0})
          </button>
        ))}
      </div>

      <div className="toolbar">
        <input placeholder={t('inventory.searchPlaceholder')} value={search} onChange={(e) => setSearch(e.target.value)} style={{ minWidth: 280 }} />
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }}>
          <option value="">{t('inventory.allStatuses')}</option>
          {ITEM_STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select value={owner} onChange={(e) => { setOwner(e.target.value); setPage(1); }} aria-label="Owner">
          <option value="">{t('inventory.allOwners')}</option>
          {owners.map((o) => <option key={o._id} value={o._id}>{ownerName(o)} ({o.customerId})</option>)}
        </select>
        {isAdmin && (
          <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <input type="checkbox" checked={showArchived} onChange={(e) => { setShowArchived(e.target.checked); setPage(1); }} />
            {t('common.showArchived')}
          </label>
        )}
        <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <input type="checkbox" checked={showCompleted} onChange={(e) => { setShowCompleted(e.target.checked); setPage(1); }} />
          {t('inventory.showCompleted')}
        </label>
      </div>

      {selected.size > 0 && (
        <div className="toolbar" style={{ alignItems: 'center' }}>
          <span>{t('inventory.selectedCount', { count: selected.size })}</span>
          <button className="btn btn-sm btn-secondary" onClick={handleDownloadSelected} disabled={exporting || selected.size > MAX_SELECTED_FOR_PDF}>
            {t('inventory.downloadSelected', { count: selected.size })}
          </button>
          <button className="btn btn-sm btn-secondary" onClick={() => setSelected(new Map())}>{t('inventory.clear')}</button>
          {selected.size > MAX_SELECTED_FOR_PDF && (
            <span style={{ color: 'var(--color-danger)' }}>{t('inventory.selectAtMost', { max: MAX_SELECTED_FOR_PDF })}</span>
          )}
        </div>
      )}

      {loading ? <LoadingState /> : error ? <ErrorState message={error} onRetry={load} /> : data.data.length === 0 ? (
        <EmptyState message={t('inventory.empty')} />
      ) : (
        <>
          <div className="table-responsive">
            <table className="data-table">
              <thead>
                <tr><th><input type="checkbox" aria-label="Select all on this page" checked={pageAllSelected} onChange={togglePage} /></th><th>{t('inventory.col.photo')}</th><th>{t('inventory.col.itemId')}</th><th>{t('inventory.col.name')}</th><th>{t('inventory.col.category')}</th><th>{t('inventory.col.owner')}</th><th>{t('common.status')}</th><th>{t('inventory.col.quantity')}</th><th>{t('inventory.col.location')}</th><th>{t('inventory.col.purchaseCost')}</th><th>{t('common.actions')}</th></tr>
              </thead>
              <tbody>
                {data.data.map((i) => {
                  const thumbHref = safeImageSrc(i.mainPhoto?.url);
                  const { availableQuantity, reservedQuantity } = batchQuantitySummary(i);
                  return (
                  <tr key={i._id}>
                    <td><input type="checkbox" aria-label={`Select ${i.itemId}`} checked={selected.has(i._id)} onChange={() => toggleSelected(i)} /></td>
                    <td>
                      {thumbHref ? (
                        <img src={thumbHref} alt={i.name} style={{ width: 40, height: 40, objectFit: 'cover', borderRadius: 'var(--radius)' }} />
                      ) : (
                        <span style={{ display: 'inline-block', width: 40, height: 40, borderRadius: 'var(--radius)', background: 'var(--color-bg)', border: '1px solid var(--color-border)' }} />
                      )}
                    </td>
                    <td><Link to={`/inventory/${i._id}`}>{i.itemId}</Link></td>
                    <td>{i.name}</td>
                    <td>{i.category}</td>
                    <td>{i.owner?.businessName || i.owner?.name || '-'}</td>
                    <td><StatusBadge status={effectiveItemStatus(i)} /></td>
                    <td>
                      {i.trackingType === 'Batch'
                        ? `${t('inventory.col.available')}: ${availableQuantity}${reservedQuantity > 0 ? ` (${t('inventory.col.reserved')}: ${reservedQuantity})` : ''}`
                        : '-'}
                    </td>
                    <td>{i.currentLocation?.code || '-'}</td>
                    <td>{formatCurrency(i.purchaseCost)}</td>
                    <td>
                      {!i.isArchived && (
                        <button className="btn btn-sm btn-secondary" onClick={() => setStickerItem(i)}>
                          {t('inventory.printSticker')}
                        </button>
                      )}{' '}
                      {i.isArchived && isAdmin && can('items', 'restore') && (
                        <button className="btn btn-sm btn-primary" onClick={() => { setRestoreTarget(i); setRestoreReason(''); setRestoreError(''); }}>
                          {t('common.restore')}
                        </button>
                      )}
                    </td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <div className="mobile-card-list">
            {data.data.map((i) => {
              const thumbHref = safeImageSrc(i.mainPhoto?.url);
              const { availableQuantity, reservedQuantity } = batchQuantitySummary(i);
              return (
              <div className="mobile-card" key={i._id}>
                <div className="mobile-card-title">
                  <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input type="checkbox" aria-label={`Select ${i.itemId}`} checked={selected.has(i._id)} onChange={() => toggleSelected(i)} />
                    {thumbHref ? (
                      <img src={thumbHref} alt={i.name} style={{ width: 32, height: 32, objectFit: 'cover', borderRadius: 'var(--radius)' }} />
                    ) : null}
                    <Link to={`/inventory/${i._id}`}>{i.itemId}</Link> — {i.name}
                  </span>
                  <StatusBadge status={effectiveItemStatus(i)} />
                </div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('inventory.col.category')}</span><span className="mobile-card-value">{i.category}</span></div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('inventory.col.owner')}</span><span className="mobile-card-value">{i.owner?.businessName || i.owner?.name || '-'}</span></div>
                {i.trackingType === 'Batch' && (
                  <div className="mobile-card-row"><span className="mobile-card-label">{t('inventory.col.quantity')}</span><span className="mobile-card-value">{t('inventory.col.available')}: {availableQuantity}{reservedQuantity > 0 ? ` (${t('inventory.col.reserved')}: ${reservedQuantity})` : ''}</span></div>
                )}
                <div className="mobile-card-row"><span className="mobile-card-label">{t('inventory.col.location')}</span><span className="mobile-card-value">{i.currentLocation?.code || '-'}</span></div>
                <div className="mobile-card-row"><span className="mobile-card-label">{t('inventory.col.purchaseCost')}</span><span className="mobile-card-value">{formatCurrency(i.purchaseCost)}</span></div>
                <div className="mobile-card-actions">
                  {!i.isArchived && (
                    <button className="btn btn-sm btn-secondary" onClick={() => setStickerItem(i)}>{t('inventory.printSticker')}</button>
                  )}
                  {i.isArchived && isAdmin && can('items', 'restore') && (
                    <button className="btn btn-sm btn-primary" onClick={() => { setRestoreTarget(i); setRestoreReason(''); setRestoreError(''); }}>{t('common.restore')}</button>
                  )}
                </div>
              </div>
              );
            })}
          </div>

          <Pagination page={data.pagination.page} totalPages={data.pagination.totalPages} onChange={setPage} />
        </>
      )}

      {showForm && <ItemForm onClose={() => setShowForm(false)} onSaved={() => { setShowForm(false); load(); }} />}

      {stickerItem && (
        <PrintStickerModal
          item={stickerItem}
          onClose={() => setStickerItem(null)}
          onItemUpdated={(updated) => {
            setStickerItem(updated);
            setData((d) => ({ ...d, data: d.data.map((row) => (row._id === updated._id ? { ...row, ...updated, owner: row.owner, currentLocation: row.currentLocation } : row)) }));
          }}
        />
      )}

      {bulkStickers && (
        <BulkStickerModal
          initialOwner={owner}
          onClose={() => setBulkStickers(false)}
          onItemUpdated={(updated) => {
            setData((d) => ({ ...d, data: d.data.map((row) => (row._id === updated._id ? { ...row, ...updated, owner: row.owner, currentLocation: row.currentLocation } : row)) }));
          }}
        />
      )}

      {restoreTarget && (
        <Modal title={t('inventory.restoreTitle')} onClose={() => setRestoreTarget(null)}>
          {restoreError && <p className="form-error">{restoreError}</p>}
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={restoreReason} onChange={(e) => setRestoreReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => setRestoreTarget(null)}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={confirmRestore} disabled={restoring || !restoreReason.trim()}>
              {restoring ? t('common.restoring') : t('common.restore')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
