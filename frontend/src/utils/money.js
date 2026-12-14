// Final Change Phase, Change 3: mirrors backend/utils/money.js - the owner
// wants whole-number INR amounts (no decimal places) on direct user-entered
// Rupee fields, never on a percentage/rate field, and never on a field the
// backend itself computes from a formula. Checks the numeric value, not the
// string shape, so 12000, "12000" and "12000.00" are all valid; only a
// genuine fractional value (12000.50) is invalid.
export function isWholeRupee(value) {
  if (value === '' || value === null || value === undefined) return true; // leave requiredness to the field's own rule
  const n = Number(value);
  return Number.isFinite(n) && Number.isInteger(n);
}
