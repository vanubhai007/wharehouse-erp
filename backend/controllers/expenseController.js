const crypto = require('crypto');
const mongoose = require('mongoose');
const Expense = require('../models/Expense');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { mapUploadedFiles } = require('../utils/fileMapper');
const { sanitizeFileRefs } = require('../utils/fileRefs');

function buildDedupeKey({ item, category, date, amount, vendor }) {
  const day = new Date(date || Date.now()).toISOString().slice(0, 10);
  return crypto.createHash('md5').update(`${item}|${category}|${day}|${amount}|${vendor || ''}`).digest('hex');
}

const listExpenses = asyncHandler(async (req, res) => {
  // See customerController.listCustomers for why {$ne: true} is used
  // instead of a literal `false` match.
  const filter = { isArchived: { $ne: true } };
  if (req.query.includeArchived === 'true') delete filter.isArchived;
  if (req.query.item) filter.item = req.query.item;
  if (req.query.category) filter.category = req.query.category;
  if (req.query.paymentStatus) filter.paymentStatus = req.query.paymentStatus;
  if (req.query.from || req.query.to) {
    filter.date = {};
    if (req.query.from) filter.date.$gte = new Date(req.query.from);
    if (req.query.to) filter.date.$lte = new Date(req.query.to);
  }
  const expenses = await Expense.find(filter).populate('item', 'itemId name').sort({ date: -1 });
  res.json({ success: true, data: expenses });
});

const createExpense = asyncHandler(async (req, res) => {
  sanitizeFileRefs(req.body, { receipts: 'expenses' }, null, req.user);
  const dedupeKey = buildDedupeKey(req.body);
  if (!req.body.force) {
    const existing = await Expense.findOne({ dedupeKey });
    if (existing) {
      throw ApiError.conflict(
        'A very similar expense (same item, category, date, amount and vendor) already exists. Resubmit with force=true to add it anyway.'
      );
    }
  }
  const expense = await Expense.create({ ...req.body, dedupeKey, createdBy: req.user._id });
  await recordAudit({ entityType: 'Expense', entityId: expense._id, action: 'CREATE', user: req.user, toValue: expense.toObject() });
  res.status(201).json({ success: true, data: expense });
});

const updateExpense = asyncHandler(async (req, res) => {
  const expense = await Expense.findById(req.params.id);
  if (!expense) throw ApiError.notFound('Expense not found');
  const { amount, category, date, vendor, paymentStatus, notes } = req.body;
  // Final Change Phase, Change 3: a directly user-entered Rupee amount.
  // This route has no express-validator chain at all (pre-existing, not
  // introduced here), so the check is made inline.
  if (amount !== undefined) {
    if (!(amount > 0) || !Number.isInteger(Number(amount))) {
      throw ApiError.badRequest('Amount must be a whole Rupee amount greater than 0 (no decimal places).');
    }
    expense.amount = amount;
  }
  if (category !== undefined) expense.category = category;
  if (date !== undefined) expense.date = date;
  if (vendor !== undefined) expense.vendor = vendor;
  if (paymentStatus !== undefined) expense.paymentStatus = paymentStatus;
  if (notes !== undefined) expense.notes = notes;
  expense.dedupeKey = buildDedupeKey(expense);
  await expense.save();
  await recordAudit({ entityType: 'Expense', entityId: expense._id, action: 'UPDATE', user: req.user });
  res.json({ success: true, data: expense });
});

// Phase D-1A: replaces the old hard-delete endpoint. Grep-confirmed no
// frontend page calls the old DELETE route, so this is a clean behavior
// swap with no compatibility shim required. The isSystemGenerated guard
// carries over unchanged - an auto-generated rental charge can be archived
// manually by no one, exactly as it could not be deleted manually before.
const archiveExpense = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to archive this expense.');

  const session = await mongoose.startSession();
  let archived;
  try {
    await session.withTransaction(async () => {
      const expense = await Expense.findById(req.params.id).session(session);
      if (!expense) throw ApiError.notFound('Expense not found');
      if (expense.isSystemGenerated) throw ApiError.badRequest('System-generated rental charges cannot be archived manually');
      if (expense.isArchived) throw ApiError.conflict('This expense is already archived.');

      expense.isArchived = true;
      expense.archivedAt = new Date();
      expense.archivedBy = req.user._id;
      expense.archiveReason = reason;
      await expense.save({ session });

      await recordAudit({
        entityType: 'Expense',
        entityId: expense._id,
        action: 'ARCHIVE',
        user: req.user,
        remarks: reason,
        session,
      });
      archived = expense;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: archived });
});

const restoreExpense = asyncHandler(async (req, res) => {
  const reason = req.body.reason?.trim();
  if (!reason) throw ApiError.badRequest('A reason is required to restore this expense.');

  const session = await mongoose.startSession();
  let restored;
  try {
    await session.withTransaction(async () => {
      const expense = await Expense.findById(req.params.id).session(session);
      if (!expense) throw ApiError.notFound('Expense not found');
      if (!expense.isArchived) throw ApiError.conflict('This expense is not archived.');

      expense.isArchived = false;
      expense.restoredAt = new Date();
      expense.restoredBy = req.user._id;
      expense.restoreReason = reason;
      await expense.save({ session });

      await recordAudit({
        entityType: 'Expense',
        entityId: expense._id,
        action: 'RESTORE',
        user: req.user,
        remarks: reason,
        session,
      });
      restored = expense;
    });
  } finally {
    await session.endSession();
  }
  res.json({ success: true, data: restored });
});

const addReceipts = asyncHandler(async (req, res) => {
  const expense = await Expense.findById(req.params.id);
  if (!expense) throw ApiError.notFound('Expense not found');
  if (!req.files || req.files.length === 0) throw ApiError.badRequest('No files uploaded');
  expense.receipts.push(...mapUploadedFiles(req.files, req.user._id, 'Receipt'));
  await expense.save();
  res.status(201).json({ success: true, data: expense });
});

module.exports = { listExpenses, createExpense, updateExpense, archiveExpense, restoreExpense, addReceipts };
