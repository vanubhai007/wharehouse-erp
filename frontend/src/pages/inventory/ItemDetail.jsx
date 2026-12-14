import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { itemApi, warehouseApi, expenseApi } from '../../api/endpoints';
import { apiErrorMessage, downloadAuthenticated } from '../../api/client';
import { LoadingState, ErrorState } from '../../components/common/States';
import StatusBadge from '../../components/common/StatusBadge';
import Modal from '../../components/common/Modal';
import FileUpload from '../../components/common/FileUpload';
import ItemPhotoManager from '../../components/common/ItemPhotoManager';
import { formatCurrency, formatDate, formatDateTime } from '../../utils/format';
import { safeImageSrc } from '../../utils/safeUrl';
import { ITEM_STATUS, ITEM_STATUS_TRANSITIONS } from '../../utils/constants';
import { effectiveItemStatus, batchQuantitySummary } from '../../utils/itemStatus';
import { useAuth } from '../../context/AuthContext';
import ExpenseFormModal from '../costing/ExpenseFormModal';
import PricingFormModal from './PricingFormModal';
import PrintStickerModal from './PrintStickerModal';

const TABS = ['Overview', 'Photos & Documents', 'Cost Sheet', 'History', 'QR Code'];
const TAB_KEYS = {
  Overview: 'inventory.tab.overview',
  'Photos & Documents': 'inventory.tab.photosDocs',
  'Cost Sheet': 'inventory.tab.costSheet',
  History: 'inventory.tab.history',
  'QR Code': 'inventory.tab.qrCode',
};

export default function ItemDetail() {
  const { id } = useParams();
  const { user, can, t } = useAuth();
  // Final Change Phase, Change 4: see CustomerList.jsx for the full
  // rationale. Scoped only to the Item itself - the Expense archive/
  // restore UI further down this same page is explicitly unchanged (the
  // owner's decision keeps Expenses on the existing archive mechanism).
  const isAdmin = user?.role === 'Admin';
  const navigate = useNavigate();
  const [item, setItem] = useState(null);
  const [costSheet, setCostSheet] = useState(null);
  const [history, setHistory] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('Overview');
  const [statusModal, setStatusModal] = useState(false);
  const [targetStatus, setTargetStatus] = useState('');
  const [remarks, setRemarks] = useState('');
  const [archiveConfirm, setArchiveConfirm] = useState(false);
  const [archiveReason, setArchiveReason] = useState('');
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState('');
  const [restoreConfirm, setRestoreConfirm] = useState(false);
  const [restoreReason, setRestoreReason] = useState('');
  const [restoring, setRestoring] = useState(false);
  const [restoreError, setRestoreError] = useState('');
  const [expenses, setExpenses] = useState([]);
  const [showArchivedExpenses, setShowArchivedExpenses] = useState(false);
  const [expenseArchiveTarget, setExpenseArchiveTarget] = useState(null);
  const [expenseArchiveReason, setExpenseArchiveReason] = useState('');
  const [expenseArchiveMode, setExpenseArchiveMode] = useState('archive');
  const [expenseArchiving, setExpenseArchiving] = useState(false);
  const [expenseArchiveError, setExpenseArchiveError] = useState('');
  const [savingStatus, setSavingStatus] = useState(false);
  const [moveModal, setMoveModal] = useState(false);
  const [locations, setLocations] = useState([]);
  const [expenseModal, setExpenseModal] = useState(false);
  const [pricingModal, setPricingModal] = useState(false);
  const [stickerModal, setStickerModal] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [actionError, setActionError] = useState('');
  const [exportError, setExportError] = useState('');

  function load() {
    setLoading(true);
    Promise.all([itemApi.get(id), itemApi.costSheet(id), itemApi.history(id)])
      .then(([itemRes, costRes, histRes]) => {
        setItem(itemRes.data.data);
        setCostSheet(costRes.data.data);
        setHistory(histRes.data.data);
      })
      .catch((err) => setError(apiErrorMessage(err)))
      .finally(() => setLoading(false));
  }

  useEffect(load, [id]);

  function loadExpenses() {
    expenseApi
      .list({ item: id, includeArchived: showArchivedExpenses ? 'true' : undefined })
      .then((res) => setExpenses(res.data.data))
      .catch(() => setExpenses([]));
  }
  useEffect(loadExpenses, [id, showArchivedExpenses]);

  function openExpenseArchiveModal(expense, mode) {
    setExpenseArchiveTarget(expense);
    setExpenseArchiveMode(mode);
    setExpenseArchiveReason('');
    setExpenseArchiveError('');
  }

  async function confirmExpenseArchive() {
    const reason = expenseArchiveReason.trim();
    if (!reason) {
      setExpenseArchiveError(t('common.reasonRequired'));
      return;
    }
    setExpenseArchiving(true);
    setExpenseArchiveError('');
    try {
      if (expenseArchiveMode === 'archive') await expenseApi.archive(expenseArchiveTarget._id, { reason });
      else await expenseApi.restore(expenseArchiveTarget._id, { reason });
      setExpenseArchiveTarget(null);
      loadExpenses();
      load();
    } catch (err) {
      setExpenseArchiveError(apiErrorMessage(err));
    } finally {
      setExpenseArchiving(false);
    }
  }

  const isCorrectionRole = ['Admin', 'Warehouse Manager'].includes(user?.role);
  const forwardOptions = item ? ITEM_STATUS_TRANSITIONS[item.status] || [] : [];
  const prevStatus = item ? ITEM_STATUS[ITEM_STATUS.indexOf(item.status) - 1] : null;
  const correctionOption = isCorrectionRole && prevStatus && !forwardOptions.includes(prevStatus) ? prevStatus : null;
  const allowedNext = correctionOption ? [...forwardOptions, correctionOption] : forwardOptions;

  async function handleStatusChange() {
    setSavingStatus(true);
    setActionError('');
    try {
      await itemApi.changeStatus(id, { status: targetStatus, remarks });
      setStatusModal(false);
      setRemarks('');
      load();
    } catch (err) {
      setActionError(apiErrorMessage(err));
    } finally {
      setSavingStatus(false);
    }
  }

  async function handleDelete() {
    const reason = archiveReason.trim();
    if (!reason) {
      setArchiveError(t('common.reasonRequired'));
      return;
    }
    setArchiving(true);
    setArchiveError('');
    try {
      await itemApi.deleteItem(id, { reason });
      setArchiveConfirm(false);
      setArchiveReason('');
      navigate('/inventory');
    } catch (err) {
      setArchiveError(apiErrorMessage(err));
    } finally {
      setArchiving(false);
    }
  }

  async function handleRestore() {
    const reason = restoreReason.trim();
    if (!reason) {
      setRestoreError(t('common.reasonRequired'));
      return;
    }
    setRestoring(true);
    setRestoreError('');
    try {
      await itemApi.restore(id, { reason });
      setRestoreConfirm(false);
      setRestoreReason('');
      load();
    } catch (err) {
      setRestoreError(apiErrorMessage(err));
    } finally {
      setRestoring(false);
    }
  }

  // This one item as an inventory PDF (the same export as the Inventory list).
  async function handleDownloadPdf() {
    setExporting(true);
    setExportError('');
    try {
      const path = itemApi.exportPdfPath({ ids: item._id, includeArchived: item.isArchived ? 'true' : '' });
      await downloadAuthenticated(path, `${item.itemId}.pdf`);
    } catch (err) {
      setExportError(apiErrorMessage(err));
    } finally {
      setExporting(false);
    }
  }

  function openMoveModal() {
    warehouseApi.listLocations({ isActive: true }).then((res) => setLocations(res.data.data));
    setMoveModal(true);
  }

  if (loading) return <LoadingState />;
  if (error) return <ErrorState message={error} onRetry={load} />;
  if (!item) return null;

  return (
    <div className="page">
      {exportError && <p className="form-error">{exportError}</p>}
      <div className="page-header">
        <div>
          <h1>{item.name}</h1>
          <p style={{ color: 'var(--color-text-muted)' }}>
            {item.itemId} · {item.category} · <StatusBadge status={effectiveItemStatus(item)} />
          </p>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {!item.isArchived && allowedNext.length > 0 && (
            <button className="btn btn-primary" onClick={() => { setTargetStatus(allowedNext[0]); setStatusModal(true); }}>
              {t('inventory.changeStatus')}
            </button>
          )}
          <button className="btn btn-secondary" onClick={openMoveModal}>{t('inventory.moveLocation')}</button>
          <button className="btn btn-secondary" onClick={() => setStickerModal(true)}>{t('inventory.printSticker')}</button>
          <button className="btn btn-secondary" onClick={handleDownloadPdf} disabled={exporting}>
            {exporting ? t('inventory.preparingPdf') : t('inventory.downloadPdf')}
          </button>
          {/* Direct Sales phase: routes to the new Direct Sale screen
              (no Sale Proposal creation / Approval step) rather than
              the old Sale Proposal form - label key reused as-is. */}
          {!item.isArchived && item.status === 'Available for Sale' && (
            <button className="btn btn-secondary" onClick={() => navigate(`/sales/direct?item=${item._id}`)}>{t('inventory.proposeSale')}</button>
          )}
          {!item.isArchived && can('items', 'singleDelete') && (
            <button className="btn btn-danger" onClick={() => setArchiveConfirm(true)}>{t('common.delete')}</button>
          )}
          {item.isArchived && isAdmin && can('items', 'restore') && (
            <button className="btn btn-primary" onClick={() => setRestoreConfirm(true)}>{t('common.restore')}</button>
          )}
        </div>
      </div>

      <div className="tabs">
        {TABS.map((tabName) => (
          <button key={tabName} className={`tab-btn ${tab === tabName ? 'active' : ''}`} onClick={() => setTab(tabName)}>{t(TAB_KEYS[tabName])}</button>
        ))}
      </div>

      {tab === 'Overview' && (
        <>
          <div className="card form-grid">
            <div><strong>{t('inventory.owner')}</strong> {item.owner?.businessName || item.owner?.name}</div>
            {/* Phase INV-D: SKU, Model and Serial Number are no longer
                displayed here (the new Lead-to-Stock matching uses
                Name+Category+Brand+Size instead) - the legacy fields
                themselves remain in the database/API, untouched, for any
                item that already has them. */}
            <div><strong>{t('inventory.brandLabel')}</strong> {item.brand || '-'}</div>
            <div><strong>{t('inventory.condition')}</strong> {item.condition}</div>
            <div><strong>{t('inventory.dimensions')}</strong> {(item.length || item.width || item.height) ? `${item.length ?? '-'} x ${item.width ?? '-'} x ${item.height ?? '-'} ${t('inventory.form.ft')}` : t('inventory.notSet')}</div>
            <div><strong>{t('inventory.tracking')}</strong> {item.trackingType}</div>
            {item.trackingType === 'Batch' && (() => {
              const { totalQuantity, availableQuantity, reservedQuantity } = batchQuantitySummary(item);
              return (
                <div>
                  <strong>{t('inventory.col.quantity')}</strong> {t('inventory.col.total')}: {totalQuantity} {item.unit} · {t('inventory.col.available')}: {availableQuantity} · {t('inventory.col.reserved')}: {reservedQuantity}
                </div>
              );
            })()}
            <div><strong>{t('inventory.purchaseCostLabel')}</strong> {formatCurrency(item.purchaseCost)}</div>
            <div><strong>{t('inventory.currentLocation')}</strong> {item.currentLocation?.code || t('inventory.notYetAssigned')}</div>
            <div><strong>{t('inventory.storageArea')}</strong> {item.storageAreaSqFt || 0} sq ft</div>
            <div><strong>{t('inventory.receivedDate')}</strong> {formatDate(item.receivedDate)}</div>
            <div><strong>{t('inventory.expectedDispatch')}</strong> {formatDate(item.expectedDispatchDate)}</div>
            <div style={{ gridColumn: '1 / -1' }}><strong>{t('inventory.description')}</strong> {item.description || '-'}</div>
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <h4>{t('inventory.pricing')}</h4>
              <button className="btn btn-sm btn-secondary" onClick={() => setPricingModal(true)}>{t('inventory.editPricing')}</button>
            </div>
            <div className="form-grid">
              <div><strong>{t('inventory.estimatedResaleValue')}</strong> {formatCurrency(item.estimatedResaleValue)}</div>
              <div><strong>{t('inventory.mrp')}</strong> {item.mrp != null ? formatCurrency(item.mrp) : t('inventory.notSet')}</div>
              <div><strong>{t('inventory.hrMartPrice')}</strong> {item.hrMartPrice != null ? formatCurrency(item.hrMartPrice) : t('inventory.notSet')}</div>
            </div>
          </div>
        </>
      )}

      {tab === 'Photos & Documents' && (
        <div className="card">
          <ItemPhotoManager
            mainPhoto={item.mainPhoto}
            photos={item.photos}
            onChange={async ({ mainPhoto, photos }) => {
              await itemApi.update(id, { mainPhoto, photos });
              load();
            }}
          />
          <h4 style={{ marginTop: 20 }}>{t('inventory.documents')}</h4>
          <FileUpload
            folder="items"
            files={item.documents}
            onChange={async (files) => {
              await itemApi.update(id, { documents: files });
              load();
            }}
          />
        </div>
      )}

      {tab === 'Cost Sheet' && costSheet && (
        <div className="card">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <h4>{t('inventory.costBreakdown')}</h4>
            {!item.isArchived && can('expenses', 'create') && (
              <button className="btn btn-sm btn-secondary" onClick={() => setExpenseModal(true)}>{t('inventory.addExpense')}</button>
            )}
          </div>
          <table className="data-table">
            <tbody>
              <tr><td>{t('inventory.cost.base')}</td><td>{formatCurrency(costSheet.baseCost)}</td></tr>
              <tr><td>{t('inventory.cost.rental')}</td><td>{formatCurrency(costSheet.rental)}</td></tr>
              <tr><td>{t('inventory.cost.refurbishment')}</td><td>{formatCurrency(costSheet.refurbishment)}</td></tr>
              <tr><td>{t('inventory.cost.marketing')}</td><td>{formatCurrency(costSheet.marketing)}</td></tr>
              <tr><td>{t('inventory.cost.logistics')}</td><td>{formatCurrency(costSheet.logistics)}</td></tr>
              <tr><td>{t('inventory.cost.commission')}</td><td>{formatCurrency(costSheet.commission)}</td></tr>
              <tr><td>{t('inventory.cost.other')}</td><td>{formatCurrency(costSheet.other)}</td></tr>
              <tr style={{ fontWeight: 700 }}><td>{t('inventory.cost.total')}</td><td>{formatCurrency(costSheet.totalCost)}</td></tr>
            </tbody>
          </table>

          {item.trackingType === 'Batch' && item.purchaseBatches && item.purchaseBatches.length > 0 && (
            <div style={{ marginTop: 20 }}>
              <h4 style={{ margin: 0 }}>{t('inventory.batches.title')}</h4>
              <p style={{ fontSize: 13, color: 'var(--color-text-muted)', marginTop: 4 }}>
                {t('inventory.batches.totalQuantity', { quantity: item.quantity, unit: item.unit })}
              </p>
              <table className="data-table">
                <thead>
                  <tr>
                    <th>{t('inventory.batches.col.batchId')}</th>
                    <th>{t('inventory.batches.col.quantity')}</th>
                    <th>{t('inventory.batches.col.remaining')}</th>
                    <th>{t('inventory.batches.col.unitCost')}</th>
                    <th>{t('inventory.batches.col.purchaseDate')}</th>
                    <th>{t('inventory.batches.col.purchaseSource')}</th>
                  </tr>
                </thead>
                <tbody>
                  {item.purchaseBatches.map((b) => (
                    <tr key={b.batchId}>
                      <td>{b.batchId}</td>
                      <td>{b.quantity}</td>
                      <td>{b.remainingQuantity}</td>
                      <td>{formatCurrency(b.unitCost)}</td>
                      <td>{formatDate(b.purchaseDate)}</td>
                      <td>{b.purchaseSource || '-'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 20 }}>
            <h4 style={{ margin: 0 }}>{t('inventory.expenseEntries')}</h4>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <input type="checkbox" checked={showArchivedExpenses} onChange={(e) => setShowArchivedExpenses(e.target.checked)} />
              {t('common.showArchived')}
            </label>
          </div>
          {expenses.length === 0 ? <p>{t('inventory.noExpenseEntries')}</p> : (
            <table className="data-table">
              <thead><tr><th>{t('inventory.col.date')}</th><th>{t('inventory.col.category')}</th><th>{t('expense.form.amount')}</th><th>{t('inventory.col.vendor')}</th><th>{t('common.status')}</th><th>{t('inventory.col.archive')}</th><th>{t('common.actions')}</th></tr></thead>
              <tbody>
                {expenses.map((e) => (
                  <tr key={e._id}>
                    <td>{formatDate(e.date)}</td><td>{e.category}</td><td>{formatCurrency(e.amount)}</td>
                    <td>{e.vendor || '-'}</td><td><StatusBadge status={e.paymentStatus} /></td>
                    <td>{e.isArchived && <StatusBadge status="Archived" />}</td>
                    <td>
                      {!e.isArchived && can('expenses', 'singleDelete') && (
                        <button className="btn btn-sm btn-danger" onClick={() => openExpenseArchiveModal(e, 'archive')}>{t('common.archive')}</button>
                      )}
                      {e.isArchived && can('expenses', 'restore') && (
                        <button className="btn btn-sm btn-primary" onClick={() => openExpenseArchiveModal(e, 'restore')}>{t('common.restore')}</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'History' && history && (
        <div className="card">
          <h4>{t('inventory.statusHistory')}</h4>
          <ul style={{ paddingLeft: 18 }}>
            {history.statusHistory.map((h, idx) => (
              <li key={idx} style={{ marginBottom: 8 }}>
                {h.from ? `${h.from} → ` : ''}<strong>{h.to}</strong> {t('dashboard.by')} {h.changedBy?.name || h.changedByName || t('dashboard.system')} {t('dashboard.on')} {formatDateTime(h.at)}
                {h.remarks && <div style={{ color: 'var(--color-text-muted)', fontSize: 12 }}>{h.remarks}</div>}
              </li>
            ))}
          </ul>
          <h4 style={{ marginTop: 20 }}>{t('inventory.locationHistory')}</h4>
          <ul style={{ paddingLeft: 18 }}>
            {history.locationHistory.map((l, idx) => (
              <li key={idx}>
                {l.location?.code} - {l.areaSqFt} sq ft, {formatDate(l.startDate)} to {l.endDate ? formatDate(l.endDate) : t('inventory.present')}
              </li>
            ))}
          </ul>
        </div>
      )}

      {tab === 'QR Code' && (
        <div className="card" style={{ textAlign: 'center' }}>
          {safeImageSrc(item.qrCodeUrl) ? (
            <>
              <img src={safeImageSrc(item.qrCodeUrl)} alt="QR Code" style={{ width: 220, height: 220 }} />
              <div style={{ marginTop: 12 }}>
                <a className="btn btn-secondary btn-sm" href={safeImageSrc(item.qrCodeUrl)} download={`${item.itemId}-qr.png`}>{t('inventory.downloadQr')}</a>{' '}
                <button className="btn btn-secondary btn-sm" onClick={() => window.print()}>{t('inventory.print')}</button>
              </div>
            </>
          ) : (
            <p>{t('inventory.qrNotAvailable')}</p>
          )}
        </div>
      )}

      {statusModal && (
        <Modal title={t('inventory.changeStatusTitle')} onClose={() => { setStatusModal(false); setActionError(''); }}>
          {actionError && <p className="form-error">{actionError}</p>}
          <div className="form-field">
            <label>{t('inventory.newStatus')}</label>
            <select value={targetStatus} onChange={(e) => setTargetStatus(e.target.value)}>
              {allowedNext.map((s) => (
                <option key={s} value={s}>
                  {s}
                  {s === correctionOption ? ` ${t('inventory.correction')}` : ''}
                </option>
              ))}
            </select>
          </div>
          <div className="form-field">
            <label>{t('inventory.remarks')}</label>
            <textarea rows={2} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setStatusModal(false); setActionError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleStatusChange} disabled={savingStatus}>
              {savingStatus ? t('inventory.updating') : t('inventory.updateStatus')}
            </button>
          </div>
        </Modal>
      )}

      {moveModal && (
        <Modal title={t('inventory.moveLocationTitle')} onClose={() => setMoveModal(false)}>
          <MoveLocationForm
            itemId={id}
            locations={locations}
            onSaved={() => { setMoveModal(false); load(); }}
            onCancel={() => setMoveModal(false)}
          />
        </Modal>
      )}

      {expenseModal && (
        <ExpenseFormModal
          itemId={id}
          onClose={() => setExpenseModal(false)}
          onSaved={() => { setExpenseModal(false); load(); }}
        />
      )}

      {pricingModal && (
        <PricingFormModal
          item={item}
          onClose={() => setPricingModal(false)}
          onSaved={() => { setPricingModal(false); load(); }}
        />
      )}

      {stickerModal && (
        <PrintStickerModal
          item={item}
          onClose={() => setStickerModal(false)}
          onItemUpdated={load}
        />
      )}

      {archiveConfirm && (
        <Modal
          title={t('inventory.deleteTitle')}
          onClose={() => { setArchiveConfirm(false); setArchiveReason(''); setArchiveError(''); }}
        >
          {archiveError && <p className="form-error">{archiveError}</p>}
          <p>{t('inventory.deleteHint')}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={archiveReason} onChange={(e) => setArchiveReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setArchiveConfirm(false); setArchiveReason(''); setArchiveError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-danger" onClick={handleDelete} disabled={archiving || !archiveReason.trim()}>
              {archiving ? t('common.saving') : t('common.delete')}
            </button>
          </div>
        </Modal>
      )}

      {restoreConfirm && (
        <Modal
          title={t('inventory.restoreTitle')}
          onClose={() => { setRestoreConfirm(false); setRestoreReason(''); setRestoreError(''); }}
        >
          {restoreError && <p className="form-error">{restoreError}</p>}
          <p>{t('inventory.restoreHint')}</p>
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={restoreReason} onChange={(e) => setRestoreReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => { setRestoreConfirm(false); setRestoreReason(''); setRestoreError(''); }}>{t('common.cancel')}</button>
            <button className="btn btn-primary" onClick={handleRestore} disabled={restoring || !restoreReason.trim()}>
              {restoring ? t('common.restoring') : t('common.restore')}
            </button>
          </div>
        </Modal>
      )}

      {expenseArchiveTarget && (
        <Modal
          title={expenseArchiveMode === 'archive' ? t('inventory.expenseArchiveTitle') : t('inventory.expenseRestoreTitle')}
          onClose={() => setExpenseArchiveTarget(null)}
        >
          {expenseArchiveError && <p className="form-error">{expenseArchiveError}</p>}
          <div className="form-field">
            <label>{t('common.reason')} <span className="required">*</span></label>
            <textarea rows={2} value={expenseArchiveReason} onChange={(e) => setExpenseArchiveReason(e.target.value)} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button className="btn btn-secondary" onClick={() => setExpenseArchiveTarget(null)}>{t('common.cancel')}</button>
            <button
              className={expenseArchiveMode === 'archive' ? 'btn btn-danger' : 'btn btn-primary'}
              onClick={confirmExpenseArchive}
              disabled={expenseArchiving || !expenseArchiveReason.trim()}
            >
              {expenseArchiving ? t('common.saving') : expenseArchiveMode === 'archive' ? t('common.archive') : t('common.restore')}
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function MoveLocationForm({ itemId, locations, onSaved, onCancel }) {
  const { t } = useAuth();
  const [locationId, setLocationId] = useState('');
  const [areaSqFt, setAreaSqFt] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      await itemApi.moveLocation(itemId, { locationId, areaSqFt: areaSqFt ? Number(areaSqFt) : undefined });
      onSaved();
    } catch (err) {
      setError(apiErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit}>
      {error && <p className="form-error">{error}</p>}
      <div className="form-field">
        <label>{t('inventory.newLocation')}</label>
        <select required value={locationId} onChange={(e) => setLocationId(e.target.value)}>
          <option value="">{t('inventory.selectLocation')}</option>
          {locations.map((l) => <option key={l._id} value={l._id}>{l.code}</option>)}
        </select>
      </div>
      <div className="form-field">
        <label>{t('inventory.areaOccupied')}</label>
        {/* Bug fix: no explicit step defaults to step=1, so the native step
            grid was {0, 1, 2, ...} - area in sq ft is naturally fractional
            (models/Item.js's areaSqFt has no integer restriction), so
            step="any" is the correct fix. */}
        <input type="number" min="0" step="any" value={areaSqFt} onChange={(e) => setAreaSqFt(e.target.value)} />
      </div>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
        <button type="button" className="btn btn-secondary" onClick={onCancel}>{t('common.cancel')}</button>
        <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? t('inventory.moving') : t('inventory.move')}</button>
      </div>
    </form>
  );
}
