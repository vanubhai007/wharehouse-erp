const mongoose = require('mongoose');
const AgentCommission = require('../models/AgentCommission');
const SaleProposal = require('../models/SaleProposal');
const Invoice = require('../models/Invoice');
const SalesAgent = require('../models/SalesAgent');
const Item = require('../models/Item');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { createRecoveryCaseInSession } = require('./agentCommissionRecoveryController');

const listCommissions = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.agent) filter.agent = req.query.agent;
  if (req.query.status) filter.status = req.query.status;
  const commissions = await AgentCommission.find(filter)
    .populate('agent', 'agentId name')
    .populate('item', 'itemId name')
    .populate('invoice', 'invoiceNumber buyerSnapshot')
    .populate('saleProposal', 'proposalNumber')
    .sort({ createdAt: -1 });
  res.json({ success: true, data: commissions });
});

// Commission formula (per the confirmed business rule - flat percentage
// only, no tiers/categories/formulas):
//   goodsValue = proposal.proposedPrice - proposal.discountAmount
//   commissionAmount = goodsValue * agent.commissionPercent / 100
// Calculated once the sale is confirmed (proposal Converted, i.e. an
// invoice already exists) - never merely because Item.salesAgent is set.
// Idempotent: calling this twice for the same proposal (whether from the
// automatic invoice-creation hook below, the standalone endpoint, or both)
// returns the existing record instead of recalculating it, exactly like
// settlementController's equivalent gate. Returns `{ commission: null }`
// (never throws) when there is simply no agent to attribute - that is an
// expected, normal case for the many sales with no Sales Agent involved,
// not an error.
async function calculateCommission(proposal, invoice, actingUser) {
  // Phase 3 (Group Approval + Sales Agent Commission): a multi-item
  // Owner-consolidated proposal (proposal.items populated - Phase 1/2)
  // never reaches the single-item code below at all - it has its own
  // multi-agent-aware calculation, since one Owner Proposal may contain
  // items attributed to different Sales Agents (commission attribution is
  // Item-level, never assumed to be one agent just because all items
  // share one Owner Proposal). A legacy single-item proposal is completely
  // unchanged from this point on.
  if (Array.isArray(proposal.items) && proposal.items.length > 0) {
    return calculateGroupCommission(proposal, invoice, actingUser);
  }

  // Excludes Reversed (Phase 12a) so a corrected commission can be created
  // for the same proposal after a reversal - a Reversed record is never
  // treated as "already exists" here, matching the partial unique index.
  const existing = await AgentCommission.findOne({ saleProposal: proposal._id, status: { $ne: 'Reversed' } });
  if (existing) return { commission: existing, created: false };

  const item = proposal.item;
  if (!item) return { commission: null, created: false };

  // Phase F Commission Integration: Invoice.salesAgent is the sole source
  // of truth for a NEW invoice (one created after this field existed on
  // the schema - detected here by field presence on the stored document,
  // never by invoice date, and never by inspecting Mongoose-internal
  // properties). Item.salesAgent continues to be used, exactly as before,
  // for an OLD invoice (field genuinely absent). A new invoice's
  // Item.salesAgent is never consulted, even if it names a different
  // agent - matching the confirmed business rule exactly. No migration or
  // backfill is involved; this is a per-document check run fresh each time.
  const isNewInvoice = await Invoice.exists({ _id: invoice._id, salesAgent: { $exists: true } });
  const agentId = isNewInvoice ? invoice.salesAgent : item.salesAgent;
  if (!agentId) return { commission: null, created: false };

  const agent = await SalesAgent.findById(agentId);
  if (!agent) return { commission: null, created: false };

  // Phase INV-C: proposedPrice is a per-unit price (see SaleProposal.js) -
  // numerically identical to the pre-INV-C formula for every proposal
  // whose quantity is 1 (every proposal that predates this phase, and
  // every Serialized-item sale).
  const goodsValue = Math.round((proposal.proposedPrice * (proposal.quantity || 1) - proposal.discountAmount) * 100) / 100;
  const commissionPercent = agent.commissionPercent;
  const commissionAmount = Math.round(((goodsValue * commissionPercent) / 100) * 100) / 100;

  const commission = await AgentCommission.create({
    agent: agent._id,
    item: item._id,
    saleProposal: proposal._id,
    invoice: invoice._id,
    goodsValue,
    commissionPercent,
    commissionAmount,
    createdBy: actingUser._id,
    // Phase 12a.5: set explicitly, not via a schema default - see
    // AgentCommission.js for why a default would misreport this field on
    // every read of an already-reversed record.
    activeForDuplicateCheck: true,
  });

  await recordAudit({
    entityType: 'AgentCommission',
    entityId: commission._id,
    action: 'CREATE',
    user: actingUser,
    toValue: { goodsValue, commissionPercent, commissionAmount },
  });
  return { commission, created: true };
}

// Phase 3 (Sales Agent Commission, multi-agent split): one Owner
// SaleProposal's items may be attributed to different Sales Agents
// (Item.salesAgent, per-item) - commission attribution is Item-level,
// never Owner-level. Groups this proposal's items by their resolved
// agent and creates one AgentCommission record per distinct agent, each
// identifying exactly which items contributed to it (`items[]` - Phase
// 1). Idempotent per (proposal, agent) pair, matching the compound
// unique index exactly (models/AgentCommission.js, Phase 1) - calling
// this again only fills in any agent not yet covered for this proposal,
// never duplicates one that already has an active record. An item with
// no resolvable agent is simply excluded from any commission - the same
// normal, expected "no agent involved" case the single-item path already
// returns `null` for, just per-item here instead of for the whole sale.
async function calculateGroupCommission(proposal, invoice, actingUser) {
  // Same Phase F rule as the single-item path above: Invoice.salesAgent,
  // if present, would be the sole source of truth for a NEW invoice - but
  // createCombinedInvoice (Phase 2) never sets it, by design, since a
  // Combined Invoice can span multiple owners/agents and has no single
  // agent to name there. So this always falls through to each Item's own
  // salesAgent, which is exactly the Item-level attribution this phase
  // requires - confirmed, not assumed, by reading createCombinedInvoice.
  const isNewInvoice = await Invoice.exists({ _id: invoice._id, salesAgent: { $exists: true } });

  const itemsByAgent = new Map(); // agent id string -> [{ entry, item }]
  for (const entry of proposal.items) {
    const item = await Item.findById(entry.item);
    if (!item) continue;
    const agentId = isNewInvoice ? invoice.salesAgent : item.salesAgent;
    if (!agentId) continue;
    const key = String(agentId);
    if (!itemsByAgent.has(key)) itemsByAgent.set(key, []);
    itemsByAgent.get(key).push({ entry, item });
  }

  const results = [];
  for (const [agentId, group] of itemsByAgent) {
    // Per-agent duplicate guard, matching the new compound index exactly -
    // this agent may already have an active commission for this proposal
    // from an earlier call (e.g. the automatic hook, then a manual retry),
    // while a DIFFERENT agent on the same proposal still needs their own
    // record created. Never re-checked against the whole proposal alone,
    // which would have incorrectly blocked a second agent entirely.
    const existingForAgent = await AgentCommission.findOne({ saleProposal: proposal._id, agent: agentId, status: { $ne: 'Reversed' } });
    if (existingForAgent) {
      results.push({ commission: existingForAgent, created: false });
      continue;
    }

    const agent = await SalesAgent.findById(agentId);
    if (!agent) continue;

    // Same per-line formula buildProposalFields/createSettlement already
    // use elsewhere (proposedPrice * quantity - discountAmount), summed
    // across only the items this agent actually contributed - never the
    // whole proposal's goods value just because they share one Owner
    // Proposal.
    const goodsValue = Math.round(
      group.reduce((sum, { entry }) => sum + (entry.proposedPrice * (entry.quantity || 1) - (entry.discountAmount || 0)), 0) * 100
    ) / 100;
    const commissionPercent = agent.commissionPercent;
    const commissionAmount = Math.round(((goodsValue * commissionPercent) / 100) * 100) / 100;

    const commission = await AgentCommission.create({
      agent: agent._id,
      // Legacy singular `item` field: the first item in this agent's
      // group, so any existing single-item-assuming read still finds
      // something sane - `items` below is the real, complete record.
      item: group[0].item._id,
      items: group.map(({ item }) => item._id),
      saleProposal: proposal._id,
      invoice: invoice._id,
      goodsValue,
      commissionPercent,
      commissionAmount,
      createdBy: actingUser._id,
      activeForDuplicateCheck: true,
    });

    await recordAudit({
      entityType: 'AgentCommission',
      entityId: commission._id,
      action: 'CREATE',
      user: actingUser,
      toValue: { goodsValue, commissionPercent, commissionAmount, itemCount: group.length, groupCommission: true },
    });
    results.push({ commission, created: true });
  }

  // `commission`/`created` mirror the single-agent return shape exactly,
  // so every existing caller that only reads those two fields (the
  // automatic invoice-creation hooks, which discard the return value
  // entirely, and the manual createCommission endpoint below) keeps
  // working unmodified. `commissions` is the real, complete result for
  // any new multi-agent-aware caller.
  return {
    commission: results[0]?.commission || null,
    created: results.some((r) => r.created),
    commissions: results.map((r) => r.commission),
  };
}

// Manual/backfill endpoint - the automatic path is the invoiceController
// hook (see invoiceController.createInvoiceFromProposal), which calls
// calculateCommission directly. This HTTP endpoint still exists for
// re-checking or backfilling a sale invoiced before this hook existed.
const createCommission = asyncHandler(async (req, res) => {
  const proposal = await SaleProposal.findById(req.body.saleProposal).populate('item');
  if (!proposal) throw ApiError.badRequest('Invalid sale proposal');
  if (proposal.status !== 'Converted') {
    throw ApiError.conflict(`Commission can only be calculated once the sale is invoiced (current status: '${proposal.status}')`);
  }

  // Phase 3: a Combined Invoice (Phase 2) never sets the singular
  // `saleProposal` field - only the plural `saleProposals` array - so
  // this must match either, or a Combined Invoice's proposal would
  // incorrectly look like it has no invoice at all.
  const invoice = await Invoice.findOne({ $or: [{ saleProposal: proposal._id }, { saleProposals: proposal._id }], type: 'Invoice' });
  if (!invoice) throw ApiError.conflict('No invoice has been generated for this sale yet.');

  const { commission, created, commissions } = await calculateCommission(proposal, invoice, req.user);
  if (!commission) {
    throw ApiError.badRequest('No item on this sale has a Sales Agent assigned - there is no commission to calculate.');
  }
  // A multi-item Owner-consolidated proposal (Phase 3) may split across
  // several agents - return the full set when there's more than one;
  // every legacy single-agent proposal still returns the single record
  // exactly as before.
  const data = commissions && commissions.length > 1 ? commissions : commission;
  res.status(created ? 201 : 200).json({
    success: true,
    data,
    ...(created ? {} : { message: 'Commission already calculated for this sale' }),
  });
});

const markPaid = asyncHandler(async (req, res) => {
  const commission = await AgentCommission.findById(req.params.id);
  if (!commission) throw ApiError.notFound('Commission record not found');
  if (commission.status === 'Paid') throw ApiError.conflict('This commission has already been paid');

  commission.status = 'Paid';
  commission.paidAt = new Date();
  commission.paidBy = req.user._id;
  commission.paymentReference = req.body.paymentReference;
  await commission.save();

  await recordAudit({ entityType: 'AgentCommission', entityId: commission._id, action: 'MARK_PAID', user: req.user });
  res.json({ success: true, data: commission });
});

// Reverses an agent commission. The original record is preserved, never
// deleted or rewritten. A Pending commission reverses the same simple way
// as before Phase 12a.2 (no transaction needed - nothing else changes).
// A Paid commission (Phase 12a.2) now also reverses, but ONLY together
// with creating an AgentCommissionRecovery case in the exact same
// transaction (mirrors paymentController.voidPayment's session pattern) -
// a commission is never left Reversed without its recovery case existing,
// and the recovery case is never created without the commission actually
// flipping. Reversing a commission is still never, by itself, treated as
// proof the money was recovered - that is exactly what the separate
// recovery ledger (with its own append-only receipts) tracks.
const reverseCommission = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to reverse a commission.');

  const commission = await AgentCommission.findById(req.params.id);
  if (!commission) throw ApiError.notFound('Commission record not found');
  if (commission.status === 'Reversed') throw ApiError.conflict('This commission has already been reversed.');

  if (commission.status === 'Paid') {
    const recoveryAmountDue = req.body.recoveryAmountDue;
    if (!(recoveryAmountDue > 0)) {
      throw ApiError.badRequest('A positive recoveryAmountDue is required to reverse a Paid commission.');
    }
    if (recoveryAmountDue > commission.commissionAmount) {
      throw ApiError.badRequest(`recoveryAmountDue cannot exceed the original commission amount (${commission.commissionAmount}).`);
    }

    const session = await mongoose.startSession();
    let recovery;
    let fresh;
    try {
      await session.withTransaction(async () => {
        fresh = await AgentCommission.findById(commission._id).session(session);
        if (fresh.status === 'Reversed') throw ApiError.conflict('This commission has already been reversed.');

        recovery = await createRecoveryCaseInSession(fresh, recoveryAmountDue, reason, req.user, session);

        fresh.status = 'Reversed';
        fresh.reversalReason = reason;
        fresh.reversedBy = req.user._id;
        fresh.reversedAt = new Date();
        // Phase 12a.5: explicitly unset (not merely set false) so the
        // partial unique index's equality filter excludes this record,
        // in the same transaction as the status flip - if the transaction
        // aborts for any reason, this unset is rolled back along with it.
        fresh.activeForDuplicateCheck = undefined;
        await fresh.save({ session });
      });
    } finally {
      await session.endSession();
    }

    // Uses the already-mutated `fresh` in-memory document rather than a
    // fresh findById() - avoids a redundant round-trip, and (now that
    // AgentCommission.activeForDuplicateCheck has no schema default - see
    // the model) is equally correct either way.
    const updated = fresh;
    await recordAudit({
      entityType: 'AgentCommission',
      entityId: commission._id,
      action: 'REVERSE',
      user: req.user,
      fromValue: { status: 'Paid' },
      toValue: { status: 'Reversed', reason, recoveryCaseId: recovery._id, recoveryAmountDue },
      remarks: reason,
    });
    return res.json({ success: true, data: updated, recovery });
  }

  // Pending reversal - unchanged behavior from Phase 12a, with one Phase
  // 12a.5 addition: unset the sentinel field so this reversal also never
  // blocks a corrected replacement commission for the same proposal.
  commission.status = 'Reversed';
  commission.reversalReason = reason;
  commission.reversedBy = req.user._id;
  commission.reversedAt = new Date();
  commission.activeForDuplicateCheck = undefined;
  await commission.save();

  await recordAudit({
    entityType: 'AgentCommission',
    entityId: commission._id,
    action: 'REVERSE',
    user: req.user,
    fromValue: { status: 'Pending' },
    toValue: { status: 'Reversed', reason },
    remarks: reason,
  });
  res.json({ success: true, data: commission });
});

module.exports = { listCommissions, createCommission, markPaid, reverseCommission, calculateCommission };
