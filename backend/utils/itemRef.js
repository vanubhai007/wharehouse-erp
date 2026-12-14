const Item = require('../models/Item');
const ApiError = require('./ApiError');

// Resolves an optional Item reference for Sales/Buyer Inquiry create/update
// (Item Photo Management Phase D - Optional Item Picker). The request body's
// `item` field is already format-checked by express-validator's isMongoId()
// before this ever runs; this adds the existence check a format check alone
// cannot do, so a well-formed but nonexistent/deleted Item id is rejected
// rather than silently stored as a dangling reference.
//
// Returns:
//   undefined - field was not present in the request at all (leave untouched)
//   null       - field was present but empty/falsy (explicit clear)
//   ObjectId   - field named a real, existing Item (ok to store)
// Throws ApiError.badRequest for a well-formed id that does not exist.
async function resolveOptionalItemRef(value) {
  if (value === undefined) return undefined;
  if (!value) return null;
  const item = await Item.findById(value);
  if (!item) throw ApiError.badRequest('Selected item could not be found.');
  return item._id;
}

module.exports = { resolveOptionalItemRef };
