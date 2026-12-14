const SalesAgent = require('../models/SalesAgent');
const ApiError = require('./ApiError');

// Resolves an optional Sales Agent reference for Customer assignment
// (Phase F - Customer & Sales Agent Automatic Linking). Mirrors
// resolveOptionalItemRef's contract exactly:
//   undefined - field not present in the request (leave untouched)
//   null       - field present but empty/falsy (explicit clear)
//   ObjectId   - field named a real, existing, non-archived SalesAgent
// Throws ApiError.badRequest for a well-formed id that does not exist or
// is archived - an archived agent is removed from active master data and
// must never be newly assignable, exactly like every other archived
// reference in this app.
async function resolveOptionalAgentRef(value) {
  if (value === undefined) return undefined;
  if (!value) return null;
  const agent = await SalesAgent.findById(value);
  if (!agent || agent.isArchived) throw ApiError.badRequest('Selected Sales Agent could not be found.');
  return agent._id;
}

module.exports = { resolveOptionalAgentRef };
