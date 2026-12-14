const Item = require('../models/Item');
const StockAllocation = require('../models/StockAllocation');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { generateId } = require('../utils/idGenerator');

// Deterministic FIFO order (Phase INV-C, approved rule A): purchase date
// ascending; equal dates break the tie by createdAt ascending, then by
// batchId ascending. batchId is itself issued from a strictly increasing
// Counter sequence (see utils/idGenerator.js), so it is always a valid,
// meaningful final tie-breaker, never an arbitrary one.
function fifoOrder(a, b) {
  const aDate = new Date(a.purchaseDate || a.createdAt || 0).getTime();
  const bDate = new Date(b.purchaseDate || b.createdAt || 0).getTime();
  if (aDate !== bDate) return aDate - bDate;
  const aCreated = new Date(a.createdAt || 0).getTime();
  const bCreated = new Date(b.createdAt || 0).getTime();
  if (aCreated !== bCreated) return aCreated - bCreated;
  return String(a.batchId).localeCompare(String(b.batchId));
}

// Pure, read-only - never touches the database, never mutates `item`. Used
// both for a proposal's up-front cost/margin preview (no reservation yet)
// and, re-run against a freshly re-read Item inside the real transaction,
// as the actual allocation plan that gets committed. Walks batches with
// remainingQuantity > 0 in FIFO order, consuming `quantity` across as many
// of them as needed. Never a weighted average - each line keeps that
// batch's own actual unitCost.
function planFifoAllocation(item, quantity) {
  const batches = (item.purchaseBatches || []).filter((b) => b.remainingQuantity > 0).slice().sort(fifoOrder);
  const lines = [];
  let remaining = quantity;
  for (const batch of batches) {
    if (remaining <= 0) break;
    const take = Math.min(remaining, batch.remainingQuantity);
    lines.push({ batchId: batch.batchId, quantity: take, unitCost: batch.unitCost });
    remaining -= take;
  }
  const totalCost = lines.reduce((sum, l) => sum + l.quantity * l.unitCost, 0);
  return { lines, totalCost, sufficientStock: remaining <= 0, shortBy: Math.max(remaining, 0) };
}

// Commits a FIFO allocation inside the caller's transaction: re-reads the
// Item fresh WITHIN the session (never trusts the `item` the caller already
// had in hand, which may be stale under concurrent load), re-plans against
// that fresh read, decrements each touched batch's remainingQuantity,
// resynchronizes the derived Item.quantity (same invariant INV-B already
// established), and writes one StockAllocation record per batch touched.
// Throws ApiError.conflict (never silently under/over-allocates) if the
// fresh stock turns out to be insufficient - the caller's transaction then
// rolls back everything, including the SaleProposal write that triggered
// this, since nothing is committed until the whole transaction commits.
async function commitFifoAllocation({ session, itemId, quantity, saleProposalId, invoiceId, actingUser }) {
  const freshItem = await Item.findById(itemId).session(session);
  if (!freshItem) throw ApiError.badRequest('Invalid item');
  if (freshItem.trackingType !== 'Batch') {
    throw ApiError.badRequest('Stock allocation only applies to a Batch-tracked (grouped) item.');
  }

  const plan = planFifoAllocation(freshItem, quantity);
  if (!plan.sufficientStock) {
    throw ApiError.conflict(
      `Insufficient stock: requested ${quantity}, only ${quantity - plan.shortBy} currently available for this item.`
    );
  }

  const allocations = [];
  for (const line of plan.lines) {
    const batch = freshItem.purchaseBatches.find((b) => b.batchId === line.batchId);
    batch.remainingQuantity -= line.quantity;

    const allocationId = await generateId('ALLOC-', 'stockAllocation');
    allocations.push({
      allocationId,
      item: freshItem._id,
      saleProposal: saleProposalId,
      invoice: invoiceId || undefined,
      batchId: line.batchId,
      quantity: line.quantity,
      unitCost: line.unitCost,
      totalCost: Math.round(line.quantity * line.unitCost * 100) / 100,
      createdBy: actingUser._id,
    });
  }

  freshItem.quantity = freshItem.purchaseBatches.reduce((sum, b) => sum + b.remainingQuantity, 0);
  await freshItem.save({ session });

  // Mongoose requires `ordered: true` explicitly whenever create() is given
  // both an array of multiple documents AND a session - confirmed
  // empirically against this exact Mongoose version (it otherwise throws
  // "Cannot call `create()` with a session and multiple documents unless
  // `ordered: true` is set").
  const created = await StockAllocation.create(allocations, { session, ordered: true });
  await recordAudit({
    entityType: 'SaleProposal',
    entityId: saleProposalId,
    action: 'STOCK_ALLOCATED',
    user: actingUser,
    toValue: { quantity, totalCost: plan.totalCost, batches: plan.lines.map((l) => ({ batchId: l.batchId, quantity: l.quantity })) },
    session,
  });

  return { allocations: created, totalCost: plan.totalCost, item: freshItem };
}

// Idempotent reversal: if this proposal has no 'Active' allocation left
// (never allocated in the first place - e.g. a Serialized item - or already
// reversed by an earlier call), this is a safe no-op, never an error. Each
// reversed allocation's exact quantity goes back onto the exact batch it
// was drawn from - never a different batch, never a blended adjustment -
// and Item.quantity is resynchronized the same way commitFifoAllocation
// keeps it in sync. Only ever restores allocations belonging to THIS
// saleProposal - another proposal's allocation against the same item is
// never touched.
async function reverseFifoAllocation({ session, saleProposalId, reason, actingUser }) {
  const active = await StockAllocation.find({ saleProposal: saleProposalId, status: 'Active' }).session(session);
  if (active.length === 0) return { reversed: [] };

  const itemIds = [...new Set(active.map((a) => String(a.item)))];
  const items = new Map();
  for (const id of itemIds) {
    items.set(id, await Item.findById(id).session(session));
  }

  for (const allocation of active) {
    const item = items.get(String(allocation.item));
    if (!item) continue; // defensive - an Item can never actually be deleted in this codebase
    const batch = item.purchaseBatches.find((b) => b.batchId === allocation.batchId);
    if (batch) batch.remainingQuantity += allocation.quantity;

    allocation.status = 'Reversed';
    allocation.reversedAt = new Date();
    allocation.reversedBy = actingUser._id;
    allocation.reversalReason = reason;
    await allocation.save({ session });
  }

  for (const item of items.values()) {
    item.quantity = item.purchaseBatches.reduce((sum, b) => sum + b.remainingQuantity, 0);
    await item.save({ session });
  }

  await recordAudit({
    entityType: 'SaleProposal',
    entityId: saleProposalId,
    action: 'STOCK_ALLOCATION_REVERSED',
    user: actingUser,
    remarks: reason,
    toValue: { allocationIds: active.map((a) => a.allocationId) },
    session,
  });

  return { reversed: active };
}

module.exports = { planFifoAllocation, commitFifoAllocation, reverseFifoAllocation };
