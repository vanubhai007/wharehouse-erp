const ApiError = require('./ApiError');

// Final Change Phase, Change 4: a record may only be permanently deleted
// when NOTHING else in the system references it - deleting a parent record
// that still has dependent operational or financial records would orphan
// them, which this project's own standing rules (and the owner's explicit
// Change 4-E instruction) forbid. `checks` is an array of
// { model, field, label } - for each, this runs
// model.countDocuments({ [field]: id }) and, if any check finds at least
// one match, throws a 409 naming every blocking dependency found (not just
// the first), so the caller gets one clear, complete picture rather than
// having to retry repeatedly as each dependency is discovered one at a
// time. Returns normally (no throw) when every check is clear.
//
// Bug fix (Invoice/Sale-Proposal deletion deadlock audit): `id` may also be
// a Mongo query operator object (e.g. { $in: [...] }) rather than a single
// id - `{ [field]: id }` composes correctly either way, so a caller that
// needs to check several linked ids at once (a Combined Invoice's several
// Sale Proposals) can do so without this utility needing to know that
// shape explicitly.
//
// A check may also supply `filter(id)` instead of `field`, returning a full
// Mongo filter object, for a dependency that can be reachable through more
// than one differently-shaped reference on the same model (e.g. a Sale
// Proposal can be referenced by an Invoice's legacy singular `saleProposal`
// field, its plural `saleProposals` array for a Multi-Owner Combined
// Invoice, or a `lineItems[].saleProposal` tag - a single `field` can never
// express that union).
//
// Optional `session`: every existing caller already ran this completely
// outside any transaction, so the dependency check and the eventual delete
// were never atomic with each other - passing a session now lets a caller
// (deleteInvoice) run the check AND its own mutation inside one
// transaction, so a concurrent write can never slip in between the check
// and the delete. Omitted entirely, this behaves exactly as before.
async function assertNoDependents(id, checks, { entityLabel = 'record', session } = {}) {
  const blocking = [];
  for (const { model, field, label, filter } of checks) {
    const query = model.countDocuments(filter ? filter(id) : { [field]: id });
    if (session) query.session(session);
    const count = await query;
    if (count > 0) blocking.push({ label, count });
  }
  if (blocking.length > 0) {
    const detail = blocking.map((b) => `${b.count} ${b.label}`).join(', ');
    throw new ApiError(
      409,
      `This ${entityLabel} cannot be deleted - it is still referenced by: ${detail}. Resolve or remove those first.`,
      { blocking }
    );
  }
}

module.exports = { assertNoDependents };
