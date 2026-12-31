'use strict';

const {sendDoc} = require('../utils/mongoUtils');

// Example client listeners. They accept the event and do nothing with it: they need no token, so
// they must not store the event or pass it on.
function listenToEvent(req, res) {
  sendDoc(res, 201, {});
}

exports.listenToProductAttributeValueChangeEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductBatchEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductCreateEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductDeleteEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToProductStateChangeEvent = function(req, res, next) { listenToEvent(req, res); };
