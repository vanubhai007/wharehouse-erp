import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { itemApi, buyerApi, invoiceApi } from '../../api/endpoints';
import { apiErrorMessage } from '../../api/client';
import { LoadingState, ErrorState, EmptyState } from '../../components/common/States';
import { formatCurrency } from '../../utils/format';
import { isWholeRupee } from '../../utils/money';
import { useAuth } from '../../context/AuthContext';

// Combined Invoice creation UI: one Buyer, multiple Items across multiple
// Owners, one POST to /api/invoices/combined (see
// validators/invoiceValidators.js's combinedInvoiceValidator for the exact
// payload shape this mirrors - { buyer, items: [{ item, proposedPrice,
// discountAmount, gstPercent, quantity }] }). The backend groups items by
// each item's CURRENT owner into one SaleProposal per Owner and rejects the
// same item appearing twice in one request - this form never lets the user
// reach that second case at all (an already-added item is removed from the
// pick list, so there is nothing left to "merge": its quantity is edited
// directly on its own row instead).
// Always includes the Owner's own customerId alongside their name/business
// name - two distinct Owners can otherwise display an identical-looking
// label (same name, or one left blank), which has caused real confusion in
// manual testing about whether two added Items truly belong to different
// Owners. The id makes that unambiguous at a glance.
function ownerLabel(owner) {
  if (!owner) return '-';
  const label = owner.businessName || owner.name || '-';
  return owner.customerId ? `${label} (${owner.customerId})` : label;
}

export default function CombinedSaleForm() {
  const { t } = useAuth();
  const navigate = useNavigate();

  const [items, setItems] = useState([]);
  const [buyers, setBuyers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [buyerSearch, setBuyerSearch] = useState('');
  const [buyerId, setBuyerId] = useState('');

  const [itemSearch, setItemSearch] = useState('');
  const [itemToAdd, setItemToAdd] = useState('');
  const [addRowError, setAddRowError] = useState('');

  const [rows, setRows] = useState([]);
  const [rowErrors, setRowErrors] = useState({});
  const [buyerError, setBuyerError] = useState('');
  const [itemsError, setItemsError] = useState('');

  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const submittingRef = useRef(false);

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

  const selectedBuyer = useMemo(() => buyers.find((b) => b._id === buyerId) || null, [buyers, buyerId]);

  const filteredBuyers = useMemo(() => {
    const q = buyerSearch.trim().toLowerCase();
    const matches = !q ? buyers : buyers.filter((b) =>
      [b.buyerId, b.name, b.businessName, b.phone].some((v) => v && v.toLowerCase().includes(q))
    );
    // Keeps the already-selected Buyer in the dropdown even if a later
    // search term would otherwise filter it out, so the <select> never
    // silently appears to lose its value while the user is still typing.
    if (buyerId && !matches.some((b) => b._id === buyerId)) {
      const selected = buyers.find((b) => b._id === buyerId);
      if (selected) return [selected, ...matches];
    }
    return matches;
  }, [buyers, buyerSearch, buyerId]);

  // Already-added items are removed from the pick list entirely - the only
  // way to add more of a Batch item already on the invoice is to edit its
  // own row's quantity, never a second row for the same item (the backend
  // rejects that outright - see createCombinedInvoice).
  const addedItemIds = useMemo(() => new Set(rows.map((r) => r.itemId)), [rows]);
  const availableToAdd = useMemo(() => {
    const q = itemSearch.trim().toLowerCase();
    const matches = items.filter((i) => {
      if (addedItemIds.has(i._id)) return false;
      if (!q) return true;
      return [i.itemId, i.name, i.sku].some((v) => v && v.toLowerCase().includes(q));
    });
    // Same reasoning as filteredBuyers above - keeps a picked-but-not-yet-
    // added item visible in the dropdown even if a later search term
    // would otherwise filter it out.
    if (itemToAdd && !matches.some((i) => i._id === itemToAdd)) {
      const selected = items.find((i) => i._id === itemToAdd && !addedItemIds.has(i._id));
      if (selected) return [selected, ...matches];
    }
    return matches;
  }, [items, itemSearch, addedItemIds, itemToAdd]);

  function selectBuyer(value) {
    setBuyerError('');
    setBuyerId(value);
  }

  function addRow() {
    setAddRowError('');
    const item = items.find((i) => i._id === itemToAdd);
    if (!item) {
      setAddRowError(t('combinedSale.form.selectItemToAdd'));
      return;
    }
    if (addedItemIds.has(item._id)) {
      // Defensive only - the pick list already excludes this item, so this
      // should be unreachable through the UI.
      setAddRowError(t('combinedSale.form.itemAlreadyAdded'));
      return;
    }
    setRows((prev) => [
      ...prev,
      {
        key: item._id,
        itemId: item._id,
        itemCode: item.itemId,
        description: `${item.name} (${item.category})`,
        sku: item.sku,
        owner: ownerLabel(item.owner),
        trackingType: item.trackingType,
        availableQuantity: item.quantity,
        quantity: 1,
        proposedPrice: item.hrMartPrice ? String(item.hrMartPrice) : '',
        discountAmount: 0,
        gstPercent: 18,
      },
    ]);
    setItemToAdd('');
    setItemsError('');
  }

  function removeRow(key) {
    setRows((prev) => prev.filter((r) => r.key !== key));
    setRowErrors((prev) => { const next = { ...prev }; delete next[key]; return next; });
  }

  function updateRow(key, field, value) {
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, [field]: value } : r)));
    setRowErrors((prev) => ({ ...prev, [key]: { ...prev[key], [field]: undefined } }));
  }

  // Mirrors backend/controllers/invoiceController.js's buildLineItem exactly
  // (same formula, per line) so this preview can never disagree with what
  // the created invoice actually stores.
  function computeLine(row) {
    const unitPrice = Number(row.proposedPrice) || 0;
    const quantity = Number(row.quantity) || 1;
    const discount = Number(row.discountAmount) || 0;
    const gstPercent = Number(row.gstPercent) || 0;
    const taxableAmount = Math.max(unitPrice * quantity - discount, 0);
    const gstAmount = Math.round(((taxableAmount * gstPercent) / 100) * 100) / 100;
    const lineTotal = Math.round((taxableAmount + gstAmount) * 100) / 100;
    return { unitPrice, quantity, discount, gstPercent, taxableAmount, gstAmount, lineTotal };
  }

  const computedRows = useMemo(() => rows.map((r) => ({ row: r, line: computeLine(r) })), [rows]);
  const totals = useMemo(() => computedRows.reduce((acc, { line }) => ({
    subtotal: acc.subtotal + line.unitPrice * line.quantity,
    discountTotal: acc.discountTotal + line.discount,
    taxableAmount: acc.taxableAmount + line.taxableAmount,
    gstAmount: Math.round((acc.gstAmount + line.gstAmount) * 100) / 100,
    grandTotal: Math.round((acc.grandTotal + line.lineTotal) * 100) / 100,
  }), { subtotal: 0, discountTotal: 0, taxableAmount: 0, gstAmount: 0, grandTotal: 0 }), [computedRows]);

  function validate() {
    let ok = true;
    if (!buyerId) {
      setBuyerError(t('combinedSale.form.buyerRequired'));
      ok = false;
    }
    if (rows.length === 0) {
      setItemsError(t('combinedSale.form.itemsRequired'));
      ok = false;
    }
    const nextRowErrors = {};
    for (const row of rows) {
      const errs = {};
      const { unitPrice, quantity, discount } = computeLine(row);
      if (!(unitPrice > 0)) errs.proposedPrice = t('combinedSale.form.priceRequired');
      else if (!isWholeRupee(row.proposedPrice)) errs.proposedPrice = t('common.wholeRupeeError', { field: t('combinedSale.form.col.unitPrice') });
      if (!isWholeRupee(row.discountAmount)) errs.discountAmount = t('common.wholeRupeeError', { field: t('combinedSale.form.col.discount') });
      if (row.trackingType === 'Batch') {
        if (!Number.isInteger(quantity) || quantity < 1) errs.quantity = t('combinedSale.form.quantityInvalid');
        else if (row.availableQuantity !== undefined && quantity > row.availableQuantity) {
          errs.quantity = t('combinedSale.form.quantityExceedsAvailable', { available: row.availableQuantity });
        }
      } else if (quantity !== 1) {
        errs.quantity = t('combinedSale.form.quantityBatchOnly');
      }
      if (Object.keys(errs).length > 0) {
        nextRowErrors[row.key] = errs;
        ok = false;
      }
    }
    setRowErrors(nextRowErrors);
    return ok;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    // Defense in depth against a rapid double-click beating React's own
    // `disabled` re-render - checked and set before anything else runs.
    if (submittingRef.current) return;
    if (!validate()) return;
    submittingRef.current = true;
    setSaving(true);
    try {
      const payload = {
        buyer: buyerId,
        items: rows.map((r) => ({
          item: r.itemId,
          proposedPrice: Number(r.proposedPrice),
          discountAmount: Number(r.discountAmount) || 0,
          gstPercent: Number(r.gstPercent) || 0,
          quantity: r.trackingType === 'Batch' ? Number(r.quantity) : 1,
        })),
      };
      const res = await invoiceApi.createCombined(payload);
      navigate(`/invoices/${res.data.data._id}`);
    } catch (err) {
      setError(apiErrorMessage(err));
      submittingRef.current = false;
      setSaving(false);
    }
  }

  if (loading) return <LoadingState />;
  if (loadError) return <ErrorState message={loadError} onRetry={load} />;

  return (
    <div className="page">
      <div className="page-header">
        <h1>{t('combinedSale.title')}</h1>
      </div>

      {items.length === 0 ? (
        <EmptyState message={t('combinedSale.noItems')} />
      ) : (
        <form onSubmit={handleSubmit}>
          {error && <p className="form-error">{error}</p>}

          <div className="card">
            <h4>{t('combinedSale.form.buyerSectionTitle')}</h4>
            <div className="form-grid">
              <div className="form-field">
                <label>{t('combinedSale.form.buyerSearchLabel')}</label>
                <input placeholder={t('combinedSale.form.buyerSearchPlaceholder')} value={buyerSearch} onChange={(e) => setBuyerSearch(e.target.value)} />
              </div>
              <div className="form-field">
                <label>{t('combinedSale.form.buyerLabel')} <span className="required">*</span></label>
                <select value={buyerId} onChange={(e) => selectBuyer(e.target.value)}>
                  <option value="">{t('combinedSale.form.selectBuyer')}</option>
                  {filteredBuyers.map((b) => <option key={b._id} value={b._id}>{b.buyerId} - {b.businessName || b.name}</option>)}
                </select>
                {buyerError && <span className="form-error">{buyerError}</span>}
              </div>
            </div>
            {selectedBuyer && (
              <div className="form-grid" style={{ marginTop: 8 }}>
                <div><strong>{t('combinedSale.form.buyerDetails.phone')}</strong><div>{selectedBuyer.phone || '-'}</div></div>
                <div><strong>{t('combinedSale.form.buyerDetails.email')}</strong><div>{selectedBuyer.email || '-'}</div></div>
                <div><strong>{t('combinedSale.form.buyerDetails.address')}</strong><div>{selectedBuyer.address || '-'}</div></div>
                <div><strong>{t('combinedSale.form.buyerDetails.gstin')}</strong><div>{selectedBuyer.gstin || '-'}</div></div>
              </div>
            )}
          </div>

          <div className="card" style={{ marginTop: 16 }}>
            <h4>{t('combinedSale.form.itemsSectionTitle')}</h4>
            {addRowError && <p className="form-error">{addRowError}</p>}
            <div className="form-grid">
              <div className="form-field">
                <label>{t('combinedSale.form.itemSearchLabel')}</label>
                <input placeholder={t('combinedSale.form.itemSearchPlaceholder')} value={itemSearch} onChange={(e) => setItemSearch(e.target.value)} />
              </div>
              <div className="form-field">
                <label>{t('combinedSale.form.itemLabel')}</label>
                <select value={itemToAdd} onChange={(e) => setItemToAdd(e.target.value)}>
                  <option value="">{t('combinedSale.form.selectItemToAdd')}</option>
                  {availableToAdd.map((i) => (
                    <option key={i._id} value={i._id}>
                      {i.itemId} - {i.name} ({t('combinedSale.form.col.owner')}: {ownerLabel(i.owner)})
                      {i.trackingType === 'Batch' ? ` - ${t('saleProposals.form.availableQtyShort', { qty: i.quantity })}` : ''}
                    </option>
                  ))}
                </select>
              </div>
              <div className="form-field" style={{ alignSelf: 'end' }}>
                <button type="button" className="btn btn-secondary" onClick={addRow} disabled={!itemToAdd}>{t('combinedSale.form.addItem')}</button>
              </div>
            </div>

            {itemsError && <p className="form-error">{itemsError}</p>}

            {rows.length === 0 ? (
              <p style={{ color: 'var(--color-text-muted)' }}>{t('combinedSale.form.noRows')}</p>
            ) : (
              <>
                <div className="table-responsive">
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th>{t('combinedSale.form.col.item')}</th>
                        <th>{t('combinedSale.form.col.owner')}</th>
                        <th>{t('combinedSale.form.col.quantity')}</th>
                        <th>{t('combinedSale.form.col.unitPrice')}</th>
                        <th>{t('combinedSale.form.col.discount')}</th>
                        <th>{t('combinedSale.form.col.gstPercent')}</th>
                        <th>{t('combinedSale.form.col.total')}</th>
                        <th>{t('common.actions')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {computedRows.map(({ row, line }) => (
                        <tr key={row.key}>
                          <td>{row.itemCode} - {row.description}</td>
                          <td>{row.owner}</td>
                          <td>
                            {row.trackingType === 'Batch' ? (
                              <input type="number" min="1" step="1" style={{ width: 70 }} value={row.quantity} onChange={(e) => updateRow(row.key, 'quantity', e.target.value)} />
                            ) : (
                              1
                            )}
                            {rowErrors[row.key]?.quantity && <div className="form-error">{rowErrors[row.key].quantity}</div>}
                          </td>
                          <td>
                            <input type="number" min="1" step="1" style={{ width: 90 }} value={row.proposedPrice} onChange={(e) => updateRow(row.key, 'proposedPrice', e.target.value)} />
                            {rowErrors[row.key]?.proposedPrice && <div className="form-error">{rowErrors[row.key].proposedPrice}</div>}
                          </td>
                          <td>
                            <input type="number" min="0" step="1" style={{ width: 80 }} value={row.discountAmount} onChange={(e) => updateRow(row.key, 'discountAmount', e.target.value)} />
                            {rowErrors[row.key]?.discountAmount && <div className="form-error">{rowErrors[row.key].discountAmount}</div>}
                          </td>
                          <td>
                            <input type="number" min="0" step="0.01" style={{ width: 70 }} value={row.gstPercent} onChange={(e) => updateRow(row.key, 'gstPercent', e.target.value)} />
                          </td>
                          <td>{formatCurrency(line.lineTotal)}</td>
                          <td><button type="button" className="btn btn-sm btn-danger" onClick={() => removeRow(row.key)}>{t('combinedSale.form.removeRow')}</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="mobile-card-list">
                  {computedRows.map(({ row, line }) => (
                    <div className="mobile-card" key={row.key}>
                      <div className="mobile-card-title">{row.itemCode} - {row.description}</div>
                      <div className="mobile-card-row"><span className="mobile-card-label">{t('combinedSale.form.col.owner')}</span><span className="mobile-card-value">{row.owner}</span></div>
                      <div className="mobile-card-row">
                        <span className="mobile-card-label">{t('combinedSale.form.col.quantity')}</span>
                        <span className="mobile-card-value">
                          {row.trackingType === 'Batch' ? (
                            <input type="number" min="1" step="1" style={{ width: 70 }} value={row.quantity} onChange={(e) => updateRow(row.key, 'quantity', e.target.value)} />
                          ) : 1}
                        </span>
                      </div>
                      {rowErrors[row.key]?.quantity && <p className="form-error">{rowErrors[row.key].quantity}</p>}
                      <div className="mobile-card-row">
                        <span className="mobile-card-label">{t('combinedSale.form.col.unitPrice')}</span>
                        <span className="mobile-card-value"><input type="number" min="1" step="1" style={{ width: 90 }} value={row.proposedPrice} onChange={(e) => updateRow(row.key, 'proposedPrice', e.target.value)} /></span>
                      </div>
                      {rowErrors[row.key]?.proposedPrice && <p className="form-error">{rowErrors[row.key].proposedPrice}</p>}
                      <div className="mobile-card-row">
                        <span className="mobile-card-label">{t('combinedSale.form.col.discount')}</span>
                        <span className="mobile-card-value"><input type="number" min="0" step="1" style={{ width: 80 }} value={row.discountAmount} onChange={(e) => updateRow(row.key, 'discountAmount', e.target.value)} /></span>
                      </div>
                      {rowErrors[row.key]?.discountAmount && <p className="form-error">{rowErrors[row.key].discountAmount}</p>}
                      <div className="mobile-card-row">
                        <span className="mobile-card-label">{t('combinedSale.form.col.gstPercent')}</span>
                        <span className="mobile-card-value"><input type="number" min="0" step="0.01" style={{ width: 70 }} value={row.gstPercent} onChange={(e) => updateRow(row.key, 'gstPercent', e.target.value)} /></span>
                      </div>
                      <div className="mobile-card-row"><span className="mobile-card-label">{t('combinedSale.form.col.total')}</span><span className="mobile-card-value">{formatCurrency(line.lineTotal)}</span></div>
                      <div className="mobile-card-actions">
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => removeRow(row.key)}>{t('combinedSale.form.removeRow')}</button>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>

          <div className="card" style={{ marginTop: 16, background: 'var(--color-surface-alt, var(--color-surface))' }}>
            <h4>{t('combinedSale.form.previewSectionTitle')}</h4>
            <div className="form-grid">
              <div><strong>{t('combinedSale.form.subtotal')}</strong><div>{formatCurrency(totals.subtotal)}</div></div>
              <div><strong>{t('combinedSale.form.discountTotal')}</strong><div>{formatCurrency(totals.discountTotal)}</div></div>
              <div><strong>{t('combinedSale.form.taxableAmount')}</strong><div>{formatCurrency(totals.taxableAmount)}</div></div>
              <div><strong>{t('combinedSale.form.gstAmount')}</strong><div>{formatCurrency(totals.gstAmount)}</div></div>
              <div><strong>{t('combinedSale.form.grandTotal')}</strong><div>{formatCurrency(totals.grandTotal)}</div></div>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? t('combinedSale.form.creating') : t('combinedSale.form.createInvoice')}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
