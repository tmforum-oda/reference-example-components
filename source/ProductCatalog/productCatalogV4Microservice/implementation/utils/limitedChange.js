'use strict';

const authorization = require('./authorization');

/**
 * A change to a stored resource by a caller who is limited to some organizations. The TMF620 v4 and
 * v5 APIs have the same copy of this file.
 *
 * The change is worked out on the resource as the caller sees it, without the references that are
 * hidden from them. This applies it to the resource as it is stored, and checks what it changes.
 * @param {Object} stored - the resource in the database
 * @param {Object} shown - the same, without the hidden references
 * @param {Object} changed - what the caller made of "shown"
 * @returns {Object} what to store
 */
async function limitedChange(req, db, type, stored, shown, changed) {
  if (!authorization.isLimited(req)) return changed;

  const payload = {}, removed = [];
  for (const key of new Set([...Object.keys(shown), ...Object.keys(changed)])) {
    if (key.startsWith('_') || JSON.stringify(shown[key]) === JSON.stringify(changed[key])) continue;
    payload[key] = changed[key];
    if (payload[key] === undefined || payload[key] === null) {
      removed.push(key);
      // Removing a list must not remove the references in it that the caller was not shown
      payload[key] = Array.isArray(stored[key]) ? [] : null;
    }
  }
  const result = Object.assign({}, stored, await authorization.checkPayload(req, db, type, payload, stored));
  for (const key of removed) {
    if (result[key] === null || result[key].length === 0) delete result[key];
  }
  delete result._id;
  if (changed._schema !== undefined) result._schema = changed._schema;
  return result;
}

module.exports = { limitedChange };
