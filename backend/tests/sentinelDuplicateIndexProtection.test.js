// Phase 12a.5. Verifies the ACTUAL MongoDB-level partial unique index
// exists and enforces uniqueness - never merely that an application-level
// findOne() check passes. Works directly against the Mongoose models (no
// HTTP layer, no referenced documents need to actually exist - Mongoose
// ref fields don't enforce existence, only valid ObjectId shape), against
// the project's standard isolated in-memory harness.
const mongoose = require('mongoose');
const { startTestDb, stopTestDb } = require('./testUtils');

let Settlement;
let AgentCommission;

beforeAll(async () => {
  await startTestDb();
  Settlement = require('../models/Settlement');
  AgentCommission = require('../models/AgentCommission');
  // Ensure the index-build Mongoose kicks off on model compile has actually
  // finished (and did not silently fail) before any test relies on it.
  await Settlement.ensureIndexes();
  await AgentCommission.ensureIndexes();
}, 60000);

afterAll(async () => {
  await stopTestDb();
});

function fakeRefs(extra = {}) {
  return {
    saleProposal: new mongoose.Types.ObjectId(),
    item: new mongoose.Types.ObjectId(),
    ...extra,
  };
}

// Explicitly verify the actual index exists, with the exact expected
// definition - not inferred from behavior alone.
test('the real partial unique index exists on both collections with the expected definition', async () => {
  const settlementIndexes = await Settlement.collection.getIndexes({ full: true });
  const settlementIdx = settlementIndexes.find((i) => i.name === 'saleProposal_1');
  expect(settlementIdx).toBeTruthy();
  expect(settlementIdx.unique).toBe(true);
  expect(settlementIdx.partialFilterExpression).toEqual({ activeForDuplicateCheck: true });

  // Phase 1B: generalized from the old single-field `saleProposal_1` index
  // to a compound `(saleProposal, agent)` index, so a second Sales Agent
  // can receive commission under the same Owner SaleProposal (Decision
  // 1.5) - see models/AgentCommission.js's own comment on this exact
  // change for the full justification.
  const commissionIndexes = await AgentCommission.collection.getIndexes({ full: true });
  const commissionIdx = commissionIndexes.find((i) => i.name === 'saleProposal_1_agent_1');
  expect(commissionIdx).toBeTruthy();
  expect(commissionIdx.unique).toBe(true);
  expect(commissionIdx.partialFilterExpression).toEqual({ activeForDuplicateCheck: true });
  expect(commissionIndexes.some((i) => i.name === 'saleProposal_1')).toBe(false); // the old single-field index is gone, not merely superseded
});

// Item 6: two active records for the same saleProposal are rejected by the
// actual index - created directly via the model, bypassing any controller
// findOne() check entirely.
test('Settlement: two active (activeForDuplicateCheck:true) documents for the same saleProposal are rejected by the real index', async () => {
  const sp = new mongoose.Types.ObjectId();
  await Settlement.create({ ...fakeRefs({ saleProposal: sp }), owner: new mongoose.Types.ObjectId(), salePrice: 1000, totalItemCost: 500, commissionType: 'percent', commissionRate: 10, commissionAmount: 100, ownerPayable: 900, createdBy: new mongoose.Types.ObjectId(), activeForDuplicateCheck: true });

  await expect(
    Settlement.create({ ...fakeRefs({ saleProposal: sp }), owner: new mongoose.Types.ObjectId(), salePrice: 1000, totalItemCost: 500, commissionType: 'percent', commissionRate: 10, commissionAmount: 100, ownerPayable: 900, createdBy: new mongoose.Types.ObjectId(), activeForDuplicateCheck: true })
  ).rejects.toMatchObject({ code: 11000 });
});

// Phase 1B: the index is now (saleProposal, agent) - so this must use the
// SAME agent for both documents to correctly exercise "same proposal, same
// agent" duplication. The old version of this test (pre-Phase 1B) used a
// fresh random agent per call, which would no longer collide at all under
// the new compound index - fixed here, not merely left passing by accident.
test('AgentCommission: two active documents for the SAME (saleProposal, agent) pair are rejected by the real index', async () => {
  const sp = new mongoose.Types.ObjectId();
  const agent = new mongoose.Types.ObjectId();
  await AgentCommission.create({ ...fakeRefs({ saleProposal: sp }), agent, invoice: new mongoose.Types.ObjectId(), goodsValue: 1000, commissionPercent: 10, commissionAmount: 100, createdBy: new mongoose.Types.ObjectId(), activeForDuplicateCheck: true });

  await expect(
    AgentCommission.create({ ...fakeRefs({ saleProposal: sp }), agent, invoice: new mongoose.Types.ObjectId(), goodsValue: 1000, commissionPercent: 10, commissionAmount: 100, createdBy: new mongoose.Types.ObjectId(), activeForDuplicateCheck: true })
  ).rejects.toMatchObject({ code: 11000 });
});

// Phase 1B, Decision 1.5: the whole point of generalizing the index - two
// DIFFERENT agents must now be able to each hold an active commission for
// the same Owner SaleProposal (one Owner's items split across two agents).
test('AgentCommission: two active documents for the SAME saleProposal but DIFFERENT agents both succeed (Decision 1.5)', async () => {
  const sp = new mongoose.Types.ObjectId();
  const first = await AgentCommission.create({ ...fakeRefs({ saleProposal: sp }), agent: new mongoose.Types.ObjectId(), invoice: new mongoose.Types.ObjectId(), goodsValue: 600, commissionPercent: 10, commissionAmount: 60, createdBy: new mongoose.Types.ObjectId(), activeForDuplicateCheck: true });
  const second = await AgentCommission.create({ ...fakeRefs({ saleProposal: sp }), agent: new mongoose.Types.ObjectId(), invoice: new mongoose.Types.ObjectId(), goodsValue: 400, commissionPercent: 10, commissionAmount: 40, createdBy: new mongoose.Types.ObjectId(), activeForDuplicateCheck: true });

  expect(first._id).toBeTruthy();
  expect(second._id).toBeTruthy();
  const count = await AgentCommission.countDocuments({ saleProposal: sp, activeForDuplicateCheck: true });
  expect(count).toBe(2);
});

// A Reversed-equivalent document (sentinel field absent) never blocks a
// replacement, and multiple such documents can coexist for one saleProposal.
// No schema default exists (Phase 12a.5), so simply omitting the field at
// create-time already correctly simulates a reversed record - no need to
// create-then-unset for this particular test.
test('Settlement: documents with the sentinel field absent never block each other or a replacement, for the same saleProposal', async () => {
  const sp = new mongoose.Types.ObjectId();
  const base = { ...fakeRefs({ saleProposal: sp }), owner: new mongoose.Types.ObjectId(), salePrice: 1000, totalItemCost: 500, commissionType: 'percent', commissionRate: 10, commissionAmount: 100, ownerPayable: 900, createdBy: new mongoose.Types.ObjectId() };

  await Settlement.create({ ...base, status: 'Reversed' }); // no activeForDuplicateCheck at all
  await Settlement.create({ ...base, status: 'Reversed' }); // a second Reversed one for the same proposal - must also succeed
  const active = await Settlement.create({ ...base, status: 'Pending', activeForDuplicateCheck: true }); // the actual replacement
  expect(active.activeForDuplicateCheck).toBe(true);

  const count = await Settlement.countDocuments({ saleProposal: sp });
  expect(count).toBe(3);
});

// Item 7: concurrent duplicate creation - two near-simultaneous writes
// (both initiated before either resolves) for the same saleProposal must
// still result in exactly one success, enforced by MongoDB itself, not by
// any sequential/JS-level check.
test('concurrent creation of two active Settlements for the same saleProposal: exactly one succeeds, enforced by the database', async () => {
  const sp = new mongoose.Types.ObjectId();
  const makeDoc = () => ({ ...fakeRefs({ saleProposal: sp }), owner: new mongoose.Types.ObjectId(), salePrice: 1000, totalItemCost: 500, commissionType: 'percent', commissionRate: 10, commissionAmount: 100, ownerPayable: 900, createdBy: new mongoose.Types.ObjectId(), activeForDuplicateCheck: true });

  const results = await Promise.allSettled([Settlement.create(makeDoc()), Settlement.create(makeDoc())]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect(rejected[0].reason.code).toBe(11000);

  const count = await Settlement.countDocuments({ saleProposal: sp });
  expect(count).toBe(1);
});

test('concurrent creation of two active AgentCommissions for the same (saleProposal, agent) pair: exactly one succeeds, enforced by the database', async () => {
  const sp = new mongoose.Types.ObjectId();
  const agent = new mongoose.Types.ObjectId();
  const makeDoc = () => ({ ...fakeRefs({ saleProposal: sp }), agent, invoice: new mongoose.Types.ObjectId(), goodsValue: 1000, commissionPercent: 10, commissionAmount: 100, createdBy: new mongoose.Types.ObjectId(), activeForDuplicateCheck: true });

  const results = await Promise.allSettled([AgentCommission.create(makeDoc()), AgentCommission.create(makeDoc())]);
  const fulfilled = results.filter((r) => r.status === 'fulfilled');
  const rejected = results.filter((r) => r.status === 'rejected');
  expect(fulfilled).toHaveLength(1);
  expect(rejected).toHaveLength(1);
  expect(rejected[0].reason.code).toBe(11000);

  const count = await AgentCommission.countDocuments({ saleProposal: sp });
  expect(count).toBe(1);
});

// Regression lock for the Phase 12a.5 re-hydration bug: a `default:true`
// schema option would make Mongoose re-apply `true` every time an
// already-reversed (sentinel-unset) document is read back, forever - not
// just immediately after the unset. Confirms this stays fixed on a SECOND,
// independent, later read (not the same read used elsewhere in this file).
test('an already-reversed Settlement correctly reports the sentinel field as absent on a later, independent read', async () => {
  const sp = new mongoose.Types.ObjectId();
  const doc = await Settlement.create({ ...fakeRefs({ saleProposal: sp }), owner: new mongoose.Types.ObjectId(), salePrice: 1000, totalItemCost: 500, commissionType: 'percent', commissionRate: 10, commissionAmount: 100, ownerPayable: 900, createdBy: new mongoose.Types.ObjectId(), activeForDuplicateCheck: true });
  doc.activeForDuplicateCheck = undefined;
  doc.status = 'Reversed';
  await doc.save();

  const readLater = await Settlement.findById(doc._id);
  expect(readLater.activeForDuplicateCheck).toBeUndefined();

  const readViaList = await Settlement.find({ _id: doc._id });
  expect(readViaList[0].activeForDuplicateCheck).toBeUndefined();
});
