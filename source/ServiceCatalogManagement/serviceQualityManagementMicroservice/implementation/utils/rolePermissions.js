'use strict';

const axios = require('axios');

const {TError, TErrorEnum} = require('./errorUtils');

/**
 * Looks up what a role may do in the component's TMF672 permission specification sets.
 * This is the only file that knows how a permission is written down.
 *
 * "function" is the class name of a resource and "action" is Read or ReadWrite. Permissions on
 * catalog content and service levels also need a characteristic that lists the ids of the
 * organizations whose catalogs the role covers, or "*" for every catalog.
 */
const ORGANIZATION_LIMIT = 'organizationId';
const ALL_ORGANIZATIONS = '*';

const LIMITED_BY_ORGANIZATION = ['ServiceCatalog', 'ServiceCategory', 'ServiceCandidate', 'ServiceSpecification',
  'ServiceLevelSpecification', 'ServiceLevelObjective'];
const CACHE_MS = 10000;
const TIMEOUT_MS = 3000;

/** What a set of roles allows, combined. Organizations are "*" or an array of ids. */
class Grants {
  constructor(permissions) {
    this.permissions = permissions;
  }

  /** The organizations that the action covers, or null if it is not allowed at all. */
  organizations(resource, action) {
    const matching = this.permissions.filter(p => p.resource === resource && (action === 'Read' || p.write));
    if (matching.length === 0) return null;
    if (matching.some(p => p.organizations === ALL_ORGANIZATIONS)) return ALL_ORGANIZATIONS;
    return [...new Set([].concat(...matching.map(p => p.organizations)))];
  }

  /** Whether anything at all can be changed. */
  canWrite() {
    return this.permissions.some(p => p.write);
  }

  isEmpty() {
    return this.permissions.length === 0;
  }
}

/** One stored permission in the form that Grants uses, or null if it grants nothing. */
function parsePermission(permission) {
  const resource = permission.function;
  const action = String(permission.action || '').toLowerCase();
  if (!resource || !['read', 'readwrite'].includes(action)) return null;

  // A limit that this component cannot apply must not be read as "no limit"
  const limits = permission.specificationCharacteristic || [];
  if (limits.some(limit => limit.name !== ORGANIZATION_LIMIT)) return null;

  const values = [].concat(...limits.map(limit => limit.characteristicValueSpecification || []))
    .map(value => value.value).filter(value => typeof value === 'string' && value !== '');
  const all = values.includes(ALL_ORGANIZATIONS);

  if (LIMITED_BY_ORGANIZATION.includes(resource)) {
    if (values.length === 0) return null;
  } else if (limits.length > 0 && !all) {
    return null; // jobs belong to no organization, so they cannot be limited to one
  }
  const organizations = all || !LIMITED_BY_ORGANIZATION.includes(resource) ? ALL_ORGANIZATIONS : values;
  return { resource, write: action === 'readwrite', organizations };
}

/** What the sets allow the roles. A set without an involvementRole is for the role with its name. */
function grantsFrom(sets, roles) {
  const permissions = [].concat(...sets
    .filter(set => roles.includes(set.involvementRole || set.name))
    .map(set => set.permissionSpecification || []));
  return new Grants(permissions.map(parsePermission).filter(Boolean));
}

const unavailable = () => new TError(TErrorEnum.SERVICE_UNAVAILABLE, 'The permissions of the role could not be read');

/**
 * Reads the permission sets from the TMF672 API with the caller's own token, because that API lets
 * everyone read the sets of their own roles. For a listener, who is not there when an event is sent,
 * it takes the listener's roles and the component's own token (componentClient.js).
 * @param {string} url - the permissionSpecificationSet collection of the TMF672 API
 * @returns a function that gives the Grants of a caller, from the roles and an Authorization
 * header that may read their sets
 */
function createRoleLookup(url) {
  // By role names. Only finished lookups are kept, so a token that expires fails nobody else's, and an
  // answer is never reused after it expires, so that a permission that was taken away does not come back.
  const cache = new Map();

  return async function grantsFor(roles, authorization) {
    if (roles.length === 0) return new Grants([]);
    const key = JSON.stringify([...roles].sort());
    const now = Date.now();
    const known = cache.get(key);
    if (known && now < known.expires) return known.grants;

    let sets;
    try {
      const response = await axios.get(url, { timeout: TIMEOUT_MS, headers: { Authorization: authorization } });
      if (!Array.isArray(response.data)) throw new Error('the answer is not a list');
      sets = response.data;
    } catch (error) {
      // Never log the error itself, which holds the token
      console.log('rolePermissions: could not read ' + url + ': ' + error.message);
      // The token was valid a moment ago, so it has expired since
      if (error.response && error.response.status === 401) {
        throw new TError(TErrorEnum.INVALID_CREDENTIALS, 'The access token is not valid');
      }
      throw unavailable();
    }
    const grants = grantsFrom(sets, roles);
    cache.forEach((entry, name) => { if (now >= entry.expires) cache.delete(name); });
    cache.set(key, { grants, expires: now + CACHE_MS });
    return grants;
  };
}

module.exports = { createRoleLookup, Grants, parsePermission, ALL_ORGANIZATIONS };
