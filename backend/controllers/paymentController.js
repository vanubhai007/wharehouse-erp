const crypto = require('crypto');
const mongoose = require('mongoose');
const Payment = require('../models/Payment');
const Invoice = require('../models/Invoice');
const Buyer = require('../models/Buyer');
const BuyerAdvanceLedgerEntry = require('../models/BuyerAdvanceLedgerEntry');
const Settings = require('../models/Settings');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { mapUploadedFiles } = require('../utils/fileMapper');
const { sanitizeFileRefs } = require('../utils/fileRefs');
const { generateReceiptPdf } = require('../services/pdfService');

// Mirrors Expense.dedupeKey's exact composition, adapted to Payment's fields.
function buildDedupeKey({ invoice, direction, date, amount, referenceNumber }) {
  const day = new Date(date || Date.now()).toISOString().slice(0, 10);
  return crypto
    .createHash('md5')
    .update(`${invoice || ''}|${direction}|${day}|${amount}|${referenceNumber || ''}`)
    .digest('hex');
}

// Current advance balance for one buyer, scoped to exactly one origin
// invoice - an advance can never be read or applied across invoices.
async function getAdvanceBalance(buyerId, originInvoiceId, session) {
  const rows = await BuyerAdvanceLedgerEntry.aggregate([
    { $match: { buyer: buyerId, originInvoice: originInvoiceId } },
    { $group: { _id: '$type', total: { $sum: '$amount' } } },
  ]).session(session);
  const credits = rows.find((r) => r._id === 'Credit')?.total || 0;
  const debits = rows.find((r) => r._id === 'Debit')?.total || 0;
  return Math.round((credits - debits) * 100) / 100;
}

const listPayments = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.invoice) filter.invoice = req.query.invoice;
  if (req.query.item) filter.item = req.query.item;
  if (req.query.direction) filter.direction = req.query.direction;
  const payments = await Payment.find(filter).populate('invoice', 'invoiceNumber grandTotal').sort({ date: -1 });
  res.json({ success: true, data: payments });
});

// Records a payment and, if linked to an invoice, updates its running
// amountPaid/paymentStatus. An invoice is never marked Paid just because it
// was generated - only an actual recorded payment moves that status.
//
// A payment can never push an invoice's amountPaid past its grandTotal: any
// amount beyond the outstanding balance is split off and recorded as a
// Buyer Advance Ledger Credit against that same invoice (never discarded,
// never silently absorbed into the invoice). Payable (owner-side) payments
// cannot be linked to a Buyer invoice at all - Customer/owner advance
// handling is out of scope for this phase. Invoice + Payment + ledger +
// Buyer.advanceBalance updates all happen inside one transaction so they can
// never end up partially applied.
const createPayment = asyncHandler(async (req, res) => {
  sanitizeFileRefs(req.body, { proof: 'payments' }, null, req.user);

  if (req.body.direction === 'Payable' && req.body.invoice) {
    throw ApiError.badRequest(
      "Payable (owner-side) payments cannot be linked to a Buyer invoice. Owner settlements are tracked through the Settlement module - Customer/owner advance handling is not implemented in this phase."
    );
  }

  const dedupeKey = buildDedupeKey(req.body);
  const existingMatch = await Payment.findOne({ dedupeKey });
  if (existingMatch) {
    if (!req.body.force) {
      throw ApiError.conflict(
        'A very similar payment (same invoice, direction, date, amount and reference) already exists. Resubmit with force=true and a reason (notes) to add it anyway.'
      );
    }
    if (!req.body.notes?.trim()) {
      throw ApiError.badRequest('A reason (notes) is required when forcing a duplicate payment.');
    }
  }

  const session = await mongoose.startSession();
  let payment;
  let ledgerEntry = null;
  try {
    await session.withTransaction(async () => {
      // Phase U (T-01 fix): explicit field list, never a raw req.body spread -
      // status/voidReason/voidedBy/voidedAt are deliberately never assignable
      // here. A Payment is always created Active (the model's own default);
      // it can only become Void through the dedicated voidPayment endpoint,
      // which requires a reason and reverses exactly what this function
      // applies below. date/mode fall back to their existing schema defaults
      // exactly as before when omitted (an explicit `undefined` is the same
      // as not setting the key for Mongoose's own default resolution).
      const created = await Payment.create(
        [
          {
            invoice: req.body.invoice,
            item: req.body.item,
            direction: req.body.direction,
            amount: req.body.amount,
            date: req.body.date,
            mode: req.body.mode,
            referenceNumber: req.body.referenceNumber,
            proof: req.body.proof,
            notes: req.body.notes,
            dedupeKey,
            recordedBy: req.user._id,
          },
        ],
        { session }
      );
      payment = created[0];

      if (payment.invoice) {
        const invoice = await Invoice.findById(payment.invoice).session(session);
        if (!invoice) throw ApiError.badRequest('Invalid invoice reference');

        const outstanding = Math.max(Math.round((invoice.grandTotal - invoice.amountPaid) * 100) / 100, 0);
        const appliedAmount = Math.min(payment.amount, outstanding);
        const excessAmount = Math.round((payment.amount - appliedAmount) * 100) / 100;

        invoice.amountPaid = Math.round((invoice.amountPaid + appliedAmount) * 100) / 100;
        invoice.paymentStatus = invoice.amountPaid >= invoice.grandTotal ? 'Paid' : invoice.amountPaid > 0 ? 'Partially Paid' : 'Unpaid';
        await invoice.save({ session });

        if (excessAmount > 0) {
          const buyer = await Buyer.findById(invoice.buyer).session(session);
          if (!buyer) throw ApiError.badRequest('Invalid buyer on invoice');

          const priorBalance = await getAdvanceBalance(buyer._id, invoice._id, session);
          const newBalance = Math.round((priorBalance + excessAmount) * 100) / 100;

          const ledgerCreated = await BuyerAdvanceLedgerEntry.create(
            [
              {
                buyer: buyer._id,
                originInvoice: invoice._id,
                type: 'Credit',
                reason: 'Overpayment',
                amount: excessAmount,
                balanceAfter: newBalance,
                sourcePayment: payment._id,
                recordedBy: req.user._id,
              },
            ],
            { session }
          );
          ledgerEntry = ledgerCreated[0];

          buyer.advanceBalance = Math.round((buyer.advanceBalance + excessAmount) * 100) / 100;
          await buyer.save({ session });
        }
      }
    });
  } finally {
    await session.endSession();
  }

  await recordAudit({
    entityType: 'Payment',
    entityId: payment._id,
    action: existingMatch ? 'CREATE_FORCED_DUPLICATE' : 'CREATE',
    user: req.user,
    toValue: existingMatch
      ? { amount: payment.amount, direction: payment.direction, matchedExistingPaymentId: existingMatch._id, forceReason: req.body.notes }
      : { amount: payment.amount, direction: payment.direction },
  });

  // `data` stays the Payment itself, unchanged from before this fix, so every
  // existing caller/test that reads `res.body.data.<paymentField>` keeps
  // working; the new ledger entry (only present on an overpayment) is a
  // sibling field, not a breaking change to the existing response shape.
  res.status(201).json({ success: true, data: payment, advanceLedgerEntry: ledgerEntry });
});

// Voids a Payment (Admin only). The original Payment record is preserved -
// never deleted or rewritten - only flagged Void with a reason. If it was
// linked to an invoice, reverses exactly the portion that was applied to
// that invoice's amountPaid (recomputing paymentStatus the same way
// createPayment derives it), and - if this exact payment produced a Buyer
// Advance Ledger overpayment Credit (found via sourcePayment, never
// assumed) - creates a matching Debit reversal entry rather than editing or
// deleting the original Credit, keeping Buyer.advanceBalance consistent.
//
// Safety rule (never silently assume a recovery happened): if any part of
// that overpayment credit has already been refunded out to the buyer since
// it was created, the current advance balance for this {buyer, invoice}
// pair will be less than the original credit amount. In that case this
// void is rejected rather than driving the ledger negative or pretending
// the already-refunded cash is still reversible automatically - it needs
// manual reconciliation.
const voidPayment = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to void a payment.');

  const payment = await Payment.findById(req.params.id);
  if (!payment) throw ApiError.notFound('Payment not found');
  if (payment.status === 'Void') throw ApiError.conflict('This payment has already been voided.');

  const session = await mongoose.startSession();
  let ledgerReversalEntry = null;
  let invoiceAfter = null;
  try {
    await session.withTransaction(async () => {
      const fresh = await Payment.findById(payment._id).session(session);
      if (fresh.status === 'Void') throw ApiError.conflict('This payment has already been voided.');

      if (fresh.invoice) {
        const invoice = await Invoice.findById(fresh.invoice).session(session);
        if (!invoice) throw ApiError.badRequest('Invalid invoice reference on this payment');

        const linkedCredit = await BuyerAdvanceLedgerEntry.findOne({ sourcePayment: fresh._id }).session(session);
        const excessAmount = linkedCredit ? linkedCredit.amount : 0;
        const appliedAmount = Math.round((fresh.amount - excessAmount) * 100) / 100;

        if (linkedCredit) {
          const currentBalance = await getAdvanceBalance(linkedCredit.buyer, linkedCredit.originInvoice, session);
          if (currentBalance < excessAmount) {
            throw ApiError.conflict(
              `Cannot void this payment automatically: ${Math.round((excessAmount - currentBalance) * 100) / 100} of the ` +
                `advance it created has already been refunded out to the buyer. Reconcile manually before voiding.`
            );
          }

          const newBalance = Math.round((currentBalance - excessAmount) * 100) / 100;
          const reversalCreated = await BuyerAdvanceLedgerEntry.create(
            [
              {
                buyer: linkedCredit.buyer,
                originInvoice: linkedCredit.originInvoice,
                type: 'Debit',
                reason: 'Reversal',
                amount: excessAmount,
                balanceAfter: newBalance,
                sourcePayment: fresh._id,
                notes: `Reversal of advance credit from voided payment ${fresh._id}`,
                recordedBy: req.user._id,
              },
            ],
            { session }
          );
          ledgerReversalEntry = reversalCreated[0];

          const buyer = await Buyer.findById(linkedCredit.buyer).session(session);
          buyer.advanceBalance = Math.round((buyer.advanceBalance - excessAmount) * 100) / 100;
          await buyer.save({ session });
        }

        invoice.amountPaid = Math.max(0, Math.round((invoice.amountPaid - appliedAmount) * 100) / 100);
        invoice.paymentStatus = invoice.amountPaid >= invoice.grandTotal ? 'Paid' : invoice.amountPaid > 0 ? 'Partially Paid' : 'Unpaid';
        await invoice.save({ session });
        invoiceAfter = { amountPaid: invoice.amountPaid, paymentStatus: invoice.paymentStatus };
      }

      fresh.status = 'Void';
      fresh.voidReason = reason;
      fresh.voidedBy = req.user._id;
      fresh.voidedAt = new Date();
      await fresh.save({ session });
    });
  } finally {
    await session.endSession();
  }

  const updated = await Payment.findById(payment._id);
  await recordAudit({
    entityType: 'Payment',
    entityId: payment._id,
    action: 'VOID',
    user: req.user,
    fromValue: { status: 'Active', amount: payment.amount },
    toValue: { status: 'Void', reason, invoiceAfter, ledgerReversalEntryId: ledgerReversalEntry?._id },
    remarks: reason,
  });

  res.json({ success: true, data: updated, invoiceAfter, ledgerReversalEntry });
});

const addProof = asyncHandler(async (req, res) => {
  const payment = await Payment.findById(req.params.id);
  if (!payment) throw ApiError.notFound('Payment not found');
  if (!req.files || req.files.length === 0) throw ApiError.badRequest('No files uploaded');
  payment.proof.push(...mapUploadedFiles(req.files, req.user._id, 'Payment proof'));
  await payment.save();
  res.status(201).json({ success: true, data: payment });
});

const downloadReceipt = asyncHandler(async (req, res) => {
  const payment = await Payment.findById(req.params.id);
  if (!payment) throw ApiError.notFound('Payment not found');
  const invoice = payment.invoice ? await Invoice.findById(payment.invoice) : null;
  const settings = await Settings.getSettings();
  generateReceiptPdf(res, payment, invoice, settings);
});

module.exports = { listPayments, createPayment, voidPayment, addProof, downloadReceipt };
