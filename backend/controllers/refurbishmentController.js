const Refurbishment = require('../models/Refurbishment');
const Item = require('../models/Item');
const Expense = require('../models/Expense');
const asyncHandler = require('../utils/asyncHandler');
const ApiError = require('../utils/ApiError');
const { recordAudit } = require('../utils/audit');
const { mapUploadedFiles } = require('../utils/fileMapper');
const { sanitizeFileRefs } = require('../utils/fileRefs');

const listJobs = asyncHandler(async (req, res) => {
  const filter = {};
  if (req.query.item) filter.item = req.query.item;
  if (req.query.status) filter.status = req.query.status;
  const jobs = await Refurbishment.find(filter).populate('item', 'itemId name status').sort({ createdAt: -1 });
  res.json({ success: true, data: jobs });
});

const createJob = asyncHandler(async (req, res) => {
  const item = await Item.findById(req.body.item);
  if (!item) throw ApiError.badRequest('Invalid item');

  sanitizeFileRefs(req.body, { beforePhotos: 'refurbishment', afterPhotos: 'refurbishment' }, null, req.user);
  // Phase V (T-02 fix): explicit field list, never a raw req.body spread -
  // status/repairCost/approvedBy/approvedAt/completionDate/conditionAfter
  // are deliberately never assignable at creation. A job always starts
  // 'Assigned' (the model's own default) and can only reach Completed/
  // Approved through the dedicated startJob/completeJob/approveJob
  // endpoints, which is also where repairCost is legitimately set (via
  // updateJob) - never here. beforePhotos/afterPhotos ARE included below -
  // unlike the protected fields above, they are pre-existing, legitimately
  // creatable fields (see fileRefs.test.js's "7. POST /api/refurbishments"
  // coverage) whose content is already fully validated/rejected by
  // sanitizeFileRefs just above, so including them here never reopens the
  // mass-assignment gap this fix closes.
  const job = await Refurbishment.create({
    item: req.body.item,
    workDescription: req.body.workDescription,
    assignedTo: req.body.assignedTo,
    startDate: req.body.startDate,
    notes: req.body.notes,
    beforePhotos: req.body.beforePhotos,
    afterPhotos: req.body.afterPhotos,
    createdBy: req.user._id,
  });

  if (item.status === 'In Warehouse') {
    item.status = 'Under Refurbishment';
    item.statusHistory.push({ from: 'In Warehouse', to: 'Under Refurbishment', changedBy: req.user._id, changedByName: req.user.name, remarks: `Refurbishment job started: ${job.workDescription}` });
    await item.save();
  }

  await recordAudit({ entityType: 'Refurbishment', entityId: job._id, action: 'CREATE', user: req.user, toValue: { item: item.itemId } });
  res.status(201).json({ success: true, data: job });
});

const updateJob = asyncHandler(async (req, res) => {
  const job = await Refurbishment.findById(req.params.id);
  if (!job) throw ApiError.notFound('Refurbishment job not found');
  // Photo lists saved from the detail modal: validated before anything is
  // changed; each list is only replaced when it is present in the request.
  sanitizeFileRefs(req.body, { beforePhotos: 'refurbishment', afterPhotos: 'refurbishment' }, job, req.user);
  const { workDescription, assignedTo, repairCost, startDate, notes, beforePhotos, afterPhotos } = req.body;
  if (workDescription !== undefined) job.workDescription = workDescription;
  if (assignedTo !== undefined) job.assignedTo = assignedTo;
  // Final Change Phase, Change 3: a directly user-entered Rupee amount.
  // This route has no express-validator chain at all (pre-existing, not
  // introduced here), so the check is made inline, same as this
  // controller's own sanitizeFileRefs call above.
  if (repairCost !== undefined) {
    if (!(repairCost >= 0) || !Number.isInteger(Number(repairCost))) {
      throw ApiError.badRequest('Repair cost must be a non-negative whole Rupee amount (no decimal places).');
    }
    job.repairCost = repairCost;
  }
  if (startDate !== undefined) job.startDate = startDate;
  if (notes !== undefined) job.notes = notes;
  if (beforePhotos !== undefined) job.beforePhotos = beforePhotos;
  if (afterPhotos !== undefined) job.afterPhotos = afterPhotos;
  await job.save();
  res.json({ success: true, data: job });
});

// Moves a job from Assigned to In Progress. Purely informational for staff
// tracking - completeJob already accepts either Assigned or In Progress as
// a valid prior state, so this step was always optional, not mandatory;
// this just makes "work has actually started" a real, recordable transition.
const startJob = asyncHandler(async (req, res) => {
  const job = await Refurbishment.findById(req.params.id);
  if (!job) throw ApiError.notFound('Refurbishment job not found');
  if (job.status !== 'Assigned') {
    throw ApiError.conflict(`Only an 'Assigned' job can be started (current status: '${job.status}')`);
  }
  job.status = 'In Progress';
  await job.save();
  await recordAudit({ entityType: 'Refurbishment', entityId: job._id, action: 'START', user: req.user });
  res.json({ success: true, data: job });
});

// Marks the job complete, logs the repair cost as a Refurbishment expense
// against the item (so it flows into the cost sheet), and updates the
// item's condition. Moving the item back to "Available for Sale" still
// requires an explicit status-change call so staff can inspect it first.
const completeJob = asyncHandler(async (req, res) => {
  const job = await Refurbishment.findById(req.params.id);
  if (!job) throw ApiError.notFound('Refurbishment job not found');
  if (job.status === 'Completed' || job.status === 'Approved') {
    throw ApiError.conflict('This refurbishment job is already marked complete');
  }

  job.status = 'Completed';
  job.completionDate = req.body.completionDate || new Date();
  if (req.body.conditionAfter) job.conditionAfter = req.body.conditionAfter;
  await job.save();

  if (job.repairCost > 0) {
    await Expense.create({
      item: job.item,
      category: 'Refurbishment',
      amount: job.repairCost,
      date: job.completionDate,
      vendor: job.assignedTo,
      notes: `Refurbishment job: ${job.workDescription}`,
      dedupeKey: `refurb:${job._id}`,
      createdBy: req.user._id,
    });
  }

  if (job.conditionAfter) {
    await Item.findByIdAndUpdate(job.item, { condition: job.conditionAfter });
  }

  await recordAudit({ entityType: 'Refurbishment', entityId: job._id, action: 'COMPLETE', user: req.user });
  res.json({ success: true, data: job });
});

const approveJob = asyncHandler(async (req, res) => {
  const job = await Refurbishment.findById(req.params.id);
  if (!job) throw ApiError.notFound('Refurbishment job not found');
  if (job.status !== 'Completed') throw ApiError.badRequest('Only a completed job can be approved');
  job.status = 'Approved';
  job.approvedBy = req.user._id;
  job.approvedAt = new Date();
  await job.save();
  await recordAudit({ entityType: 'Refurbishment', entityId: job._id, action: 'APPROVE', user: req.user });
  res.json({ success: true, data: job });
});

const addPhotos = asyncHandler(async (req, res) => {
  const job = await Refurbishment.findById(req.params.id);
  if (!job) throw ApiError.notFound('Refurbishment job not found');
  if (!req.files || req.files.length === 0) throw ApiError.badRequest('No files uploaded');
  const target = req.body.target === 'after' ? 'afterPhotos' : 'beforePhotos';
  job[target].push(...mapUploadedFiles(req.files, req.user._id, target));
  await job.save();
  res.status(201).json({ success: true, data: job });
});

module.exports = { listJobs, createJob, updateJob, startJob, completeJob, approveJob, addPhotos };
