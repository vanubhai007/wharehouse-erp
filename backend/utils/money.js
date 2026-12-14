// Final Change Phase, Change 3: the owner wants whole-number INR amounts
// (no decimal places) rejected at the moment a user submits one - never
// on a percentage/rate field, and never on a field this codebase computes
// from a formula (GST/commission math can legitimately produce a
// fractional result even from whole-rupee inputs). See each
// validators/*.js file's own comment for which fields this applies to.
//
// Deliberately NOT wired in as a Mongoose schema-level `validate` - that
// would re-run on every future save of an existing document (even one
// touching an unrelated field), and this codebase has real historical
// fractional amounts already on record (e.g. purchaseCost, Expense.amount,
// Refurbishment.repairCost - confirmed via existing report test fixtures),
// which must stay exactly as they are and remain editable. Checked only at
// the express-validator request-body layer, which only ever runs on a new
// incoming HTTP submission, never retroactively against stored data.
//
// Checks the numeric VALUE, not the string shape - 12000, "12000" and
// "12000.00" are all whole rupee amounts; only a genuine fractional value
// (12000.50) is rejected. Never rounds or truncates - returning false
// simply fails validation, which already rejects without modifying what
// was submitted.
function isWholeRupee(value) {
  if (value === undefined || value === null || value === '') return true; // leave requiredness to the field's own rule
  const n = Number(value);
  return Number.isFinite(n) && Number.isInteger(n);
}

module.exports = { isWholeRupee };
