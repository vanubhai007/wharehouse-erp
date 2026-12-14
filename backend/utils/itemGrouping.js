// Phase INV-B: builds the opaque lookup key that defines "the same grouped
// inventory entry" per the approved grouping rule - Owner (exact ObjectId)
// + Item Name + Category + Brand (case/whitespace-normalized) + Length x
// Width x Height (numeric equality in ft) + Condition (exact match - it is
// already a fixed enum, never free text, so no normalization is applied).
// Different purchase costs never appear in this key at all, so they can
// never prevent two stock-ins from grouping together.

function normalizeText(value) {
  return (value || '').toString().trim().replace(/\s+/g, ' ').toLowerCase();
}

// A dimension left blank must normalize identically every time (always ''),
// so two items that both omit, say, height still group correctly as long as
// every other field matches. Number(x).toString() avoids '2.5' vs '2.50'
// style mismatches if a dimension ever arrives as a string.
function normalizeDimension(value) {
  if (value === undefined || value === null || value === '') return '';
  const n = Number(value);
  return Number.isFinite(n) ? n.toString() : '';
}

function buildItemGroupKey({ owner, name, category, brand, length, width, height, condition }) {
  return [
    String(owner || ''),
    normalizeText(name),
    normalizeText(category),
    normalizeText(brand),
    normalizeDimension(length),
    normalizeDimension(width),
    normalizeDimension(height),
    (condition || '').toString().trim(),
  ].join('|');
}

module.exports = { buildItemGroupKey, normalizeText, normalizeDimension };
