const mongoose = require('mongoose');
const Buyer = require('../models/Buyer');
const BuyerAdvanceLedgerEntry = require('../models/BuyerAdvanceLedgerEntry');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');

async function getAdvanceBalance(buyerId, originInvoiceId, session) {
  const rows = await BuyerAdvanceLedgerEntry.aggregate([
    { $match: { buyer: buyerId, originInvoice: originInvoiceId } },
    { $group: { _id: '$type', total: { $sum: '$amount' } } },
  ]).session(session || null);
  const credits = rows.find((r) => r._id === 'Credit')?.total || 0;
  const debits = rows.find((r) => r._id === 'Debit')?.total || 0;
  return Math.round((credits - debits) * 100) / 100;
}

// Full ledger history for one buyer, plus the current cached total balance.
// Optional ?invoice=... narrows to one origin invoice - every entry is
// already permanently tied to exactly one invoice, this is just a filter.
const listForBuyer = asyncHandler(async (req, res) => {
  const buyer = await Buyer.findById(req.params.buyerId);
  if (!buyer) throw ApiError.notFound('Buyer not found');

  const filter = { buyer: buyer._id };
  if (req.query.invoice) filter.originInvoice = req.query.invoice;

  const entries = await BuyerAdvanceLedgerEntry.find(filter)
    .populate('originInvoice', 'invoiceNumber grandTotal')
    .populate('sourcePayment', 'amount date mode')
    .sort({ createdAt: -1 });

  res.json({ success: true, data: { advanceBalance: buyer.advanceBalance, entries } });
});

// Refunds (pays back out) some or all of the advance recorded against one
// specific origin invoice. Can never exceed that invoice's own current
// balance, and can never be redirected toward a different invoice - there is
// no field accepted here other than the invoice the advance already belongs to.
const refund = asyncHandler(async (req, res) => {
  const buyer = await Buyer.findById(req.params.buyerId);
  if (!buyer) throw ApiError.notFound('Buyer not found');

  const { originInvoice, amount, notes } = req.body;
  if (!originInvoice) throw ApiError.badRequest('originInvoice is required');
  if (!(amount > 0)) throw ApiError.badRequest('amount must be greater than 0');
  // Final Change Phase, Change 3: a directly user-entered Rupee amount.
  // advanceBalance is built purely from whole-rupee Payment amounts and
  // whole-rupee refunds (no percentage-based math in the chain), so this
  // never creates an unreachable fractional remainder the way a GST-based
  // invoice balance could.
  if (!Number.isInteger(Number(amount))) throw ApiError.badRequest('amount must be a whole Rupee amount (no decimal places).');

  const originInvoiceId = new mongoose.Types.ObjectId(originInvoice);
  const session = await mongoose.startSession();
  let entry;
  try {
    await session.withTransaction(async () => {
      const currentBalance = await getAdvanceBalance(buyer._id, originInvoiceId, session);
      if (amount > currentBalance) {
        throw ApiError.badRequest(
          `Refund amount exceeds the available advance balance for this invoice (available: ${currentBalance})`
        );
      }

      const newBalance = Math.round((currentBalance - amount) * 100) / 100;
      const created = await BuyerAdvanceLedgerEntry.create(
        [
          {
            buyer: buyer._id,
            originInvoice: originInvoiceId,
            type: 'Debit',
            reason: 'Refund',
            amount,
            balanceAfter: newBalance,
            notes,
            recordedBy: req.user._id,
          },
        ],
        { session }
      );
      entry = created[0];

      buyer.advanceBalance = Math.round((buyer.advanceBalance - amount) * 100) / 100;
      await buyer.save({ session });
    });
  } finally {
    await session.endSession();
  }

  await recordAudit({
    entityType: 'BuyerAdvanceLedgerEntry',
    entityId: entry._id,
    action: 'REFUND',
    user: req.user,
    toValue: { amount, originInvoice },
  });
  res.status(201).json({ success: true, data: entry });
});

module.exports = { listForBuyer, refund };
