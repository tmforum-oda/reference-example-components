'use strict';

const {sendDoc} = require('../utils/mongoUtils');

// Example client listeners. They accept the event and do nothing with it: they need no token, so
// they must not store the event or pass it on.
function listenToEvent(req, res) {
  sendDoc(res, 201, {});
}

exports.listenToCatalogBatchEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToCatalogCreateEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToCatalogDeleteEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToCategoryCreateEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToCategoryDeleteEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductOfferingAttributeValueChangeEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductOfferingCreateEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductOfferingDeleteEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductOfferingPriceAttributeValueChangeEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductOfferingPriceCreateEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductOfferingPriceDeleteEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductOfferingPriceStateChangeEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductOfferingStateChangeEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductSpecificationCreateEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductSpecificationDeleteEvent = function(req, res, next) { listenToEvent(req, res); };
