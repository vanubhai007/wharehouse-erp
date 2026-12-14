// Phase 3: AgentCommission unique-index migration script.
//
// IMPORTANT: this script is created but is NOT run by this implementation
// against any database, development or production. It is meant to be run
// manually, once, by someone with explicit authorization to do so, via:
//   node backend/scripts/migrateAgentCommissionIndex.js --confirm
// (without --confirm, it only inspects and reports - see "Safety" below)
//
// Background: Phase 1 changed AgentCommission's partial unique index from
// { saleProposal: 1 } to { saleProposal: 1, agent: 1 } (see
// models/AgentCommission.js's own comment for the full justification -
// Decision 1.5, multi-agent commission split: one Owner SaleProposal's
// items may now be attributed to different Sales Agents, each needing
// their own AgentCommission record against the same proposal).
//
// Mongoose does NOT automatically drop an index that is no longer
// declared in the schema - connecting with the new model only ever
// CREATES indexes it finds missing; an old index with a different key
// shape is simply left in place, untouched, forever, unless something
// explicitly drops it. On any database that already has the OLD
// single-field unique index physically built (any environment that was
// running before this phase - including this project's own real
// development/production databases, if either has ever connected with a
// pre-Phase-1 schema), the new compound index cannot be created until the
// old one is dropped first. A fresh database (e.g. a brand-new test
// database, or one that has never connected before this phase) never had
// the old index at all and needs no migration - this script detects that
// case and does nothing.
//
// What this script does, in order:
//   1. Connects using the existing config/db.js connectDB() - reads
//      MONGO_URI from the environment exactly as the real app does, and
//      never reads, logs, or prints the connection string itself.
//   2. Inspects the AgentCommission collection's ACTUAL current indexes
//      (not the schema file - the real, physically-built indexes).
//   3. SAFETY CHECK (always runs, even without --confirm): re-verifies
//      existing data is compatible with the new index before touching
//      anything - groups every document with activeForDuplicateCheck:true
//      by (saleProposal, agent) and confirms no group has more than one
//      document. Since the OLD index already enforced "one active
//      document per saleProposal" (a strictly narrower constraint), this
//      is expected to always pass - but it is checked and reported, never
//      assumed. If any violation is somehow found, the script aborts
//      WITHOUT touching any index, printing every offending document for
//      manual review. It never deletes, merges, or silently resolves a
//      conflict on your behalf.
//   4. Without --confirm: prints what it WOULD do (old index found or
//      not, safety check result) and exits - no index is touched. This
//      is the default, safe to run as many times as you like.
//   5. With --confirm, only if the safety check passed: drops ONLY the
//      exact old index by name (never any other index, on this or any
//      other collection), then calls AgentCommission.syncIndexes() so
//      Mongoose builds the new compound index from the current schema.
//   6. Re-reads and prints the resulting index list either way, so
//      whoever runs this can visually confirm the before/after state.
//
// Duplicate protection after migration: the new compound index enforces
// "one active (activeForDuplicateCheck:true) document per (saleProposal,
// agent) pair" - for any proposal with only one distinct agent (every
// proposal that existed before Phase 3's multi-agent code began writing
// anything), this is behaviorally identical to the old index, since there
// is only one agent value that could ever collide. It additionally allows
// a second, different agent to hold their own active record for the same
// proposal (Decision 1.5) while still blocking the SAME agent from
// getting a duplicate. This exact behavior is covered by
// tests/sentinelDuplicateIndexProtection.test.js, run against a fresh
// database where the new index already builds correctly without this
// script - this script exists only for a database that still has the
// OLD index physically built from before Phase 1.
const connectDB = require('../config/db');
const mongoose = require('mongoose');
const AgentCommission = require('../models/AgentCommission');

const OLD_INDEX_NAME = 'saleProposal_1';
const NEW_INDEX_NAME = 'saleProposal_1_agent_1';

async function run() {
  const confirm = process.argv.includes('--confirm');

  await connectDB();
  console.log(`Connected. confirm=${confirm}`);

  const indexesBefore = await AgentCommission.collection.getIndexes({ full: true });
  console.log('Current AgentCommission indexes:', indexesBefore.map((i) => ({ name: i.name, key: i.key, unique: i.unique, partialFilterExpression: i.partialFilterExpression })));

  const hasOldIndex = indexesBefore.some((i) => i.name === OLD_INDEX_NAME);
  const hasNewIndex = indexesBefore.some((i) => i.name === NEW_INDEX_NAME);

  if (!hasOldIndex && hasNewIndex) {
    console.log('Nothing to do: the old index is already gone and the new compound index already exists.');
    await mongoose.disconnect();
    return;
  }
  if (!hasOldIndex && !hasNewIndex) {
    console.log('Old index not found. Running AgentCommission.syncIndexes() to build the new compound index from the current schema.');
    if (confirm) {
      await AgentCommission.syncIndexes();
    } else {
      console.log('(dry run - pass --confirm to actually build it)');
    }
  }

  // Safety check (always runs): the new key is strictly more permissive
  // than the old one, so this is expected to always pass - verified, not
  // assumed.
  const activeDocs = await AgentCommission.find({ activeForDuplicateCheck: true }).select('saleProposal agent').lean();
  const seen = new Map(); // "saleProposal:agent" -> count
  const violations = [];
  for (const doc of activeDocs) {
    const key = `${doc.saleProposal}:${doc.agent}`;
    const count = (seen.get(key) || 0) + 1;
    seen.set(key, count);
    if (count > 1) violations.push(doc);
  }
  if (violations.length > 0) {
    console.error('SAFETY CHECK FAILED - existing data already violates the new (saleProposal, agent) uniqueness. Aborting without touching any index. Offending documents:', violations);
    await mongoose.disconnect();
    process.exitCode = 1;
    return;
  }
  console.log(`Safety check passed: ${activeDocs.length} active document(s) checked, no (saleProposal, agent) duplicates found.`);

  if (hasOldIndex) {
    if (!confirm) {
      console.log(`DRY RUN: would drop index '${OLD_INDEX_NAME}' and then build '${NEW_INDEX_NAME}'. Re-run with --confirm to actually do this.`);
    } else {
      console.log(`Dropping old index '${OLD_INDEX_NAME}'...`);
      await AgentCommission.collection.dropIndex(OLD_INDEX_NAME);
      console.log('Building new compound index via syncIndexes()...');
      await AgentCommission.syncIndexes();
    }
  }

  const indexesAfter = await AgentCommission.collection.getIndexes({ full: true });
  console.log('Resulting AgentCommission indexes:', indexesAfter.map((i) => ({ name: i.name, key: i.key, unique: i.unique, partialFilterExpression: i.partialFilterExpression })));

  await mongoose.disconnect();
}

run().catch((err) => {
  console.error('Migration script failed:', err);
  process.exitCode = 1;
});
