// Phase INV-D: display-only helpers - never mutate Item.status itself (a
// Batch item's real status field is deliberately left untouched through
// the whole sale pipeline - see backend saleProposalController's
// itemStatusIsProposalDriven comment). These exist purely so the UI never
// claims a Batch item with zero remaining stock is "Available for Sale".

// The status label to actually display for one Item row/detail view.
export function effectiveItemStatus(item) {
  if (item.isArchived) return 'Archived';
  if (item.trackingType === 'Batch' && item.status === 'Available for Sale' && (item.quantity || 0) <= 0) {
    return 'Out of Stock';
  }
  return item.status;
}

// Reserved = everything ever received that is not currently available -
// i.e. committed to some sale at any stage (Submitted through Closed),
// derived purely from the item's own purchaseBatches (no extra lookup).
// "Available" is the existing, already-authoritative item.quantity.
export function batchQuantitySummary(item) {
  const totalQuantity = (item.purchaseBatches || []).reduce((sum, b) => sum + (b.quantity || 0), 0);
  const availableQuantity = item.quantity || 0;
  const reservedQuantity = Math.max(totalQuantity - availableQuantity, 0);
  return { totalQuantity, availableQuantity, reservedQuantity };
}
