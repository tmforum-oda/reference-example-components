'use strict';

const {sendDoc} = require('../utils/mongoUtils');

// Example client listeners. They accept the event and do nothing with it: they need no token, so
// they must not store the event or pass it on.
function listenToEvent(req, res) {
  sendDoc(res, 201, {});
}

exports.listenToPromotionAttributeValueChangeEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToPromotionCreateEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToPromotionDeleteEvent = function(req, res, next) { listenToEvent(req, res); };
exports.listenToPromotionStateChangeEvent = function(req, res, next) { listenToEvent(req, res); };
