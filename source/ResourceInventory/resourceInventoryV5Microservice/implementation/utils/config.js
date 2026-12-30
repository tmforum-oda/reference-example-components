'use strict';

// service.config.json: what this v5 service serves (written by make_v5.py from the v5
// OAS and, for dual running, the compat package's compat.config.json).
//
//   api, apiName, version            TMF632, partyManagement, 5.0.0
//   specFile                         the official OAS in api/, unchanged
//   basePath                         /tmf-api/<apiName>/v5 (after /<componentName>)
//   defaultComponentName             when COMPONENT_NAME is not set (local runs)
//   compatPackage                    the compat package (dual running), or null (v5 only)
//   storageSchema                    the _schema marker of stored documents
//   resources                        { <V5Def>: { key, collection, segment, baseType? } }
//   defaultLifecycleStatus           set on create when missing, or null
//   characteristicValueBase          the v5 schema whose subtypes the service checks, or null
//   events                           the v5 event names the OAS defines

const path = require('path');

const ROOT = path.join(__dirname, '..');
const config = require(process.env.SERVICE_CONFIG || path.join(ROOT, 'service.config.json'));

const PREFIX = `${config.api}-V5`;

function basePathFor(componentName) {
  return `/${componentName}${config.basePath.replace(/\/+$/, '')}`;
}

module.exports = { config, ROOT, PREFIX, basePathFor };
