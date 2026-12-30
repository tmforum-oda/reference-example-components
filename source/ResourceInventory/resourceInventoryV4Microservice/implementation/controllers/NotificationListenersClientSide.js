'use strict';

var url = require('url');

var NotificationListenersClientSide = require('../service/NotificationListenersClientSideService');

module.exports.listenToResourceCreateEvent = function listenToResourceCreateEvent (req, res, next) {
  NotificationListenersClientSide.listenToResourceCreateEvent(req, res, next);
};

module.exports.listenToResourceAttributeValueChangeEvent = function listenToResourceAttributeValueChangeEvent (req, res, next) {
  NotificationListenersClientSide.listenToResourceAttributeValueChangeEvent(req, res, next);
};

module.exports.listenToResourceStateChangeEvent = function listenToResourceStateChangeEvent (req, res, next) {
  NotificationListenersClientSide.listenToResourceStateChangeEvent(req, res, next);
};

module.exports.listenToResourceDeleteEvent = function listenToResourceDeleteEvent (req, res, next) {
  NotificationListenersClientSide.listenToResourceDeleteEvent(req, res, next);
};

module.exports.listenToPhysicalResourceCreateEvent = function listenToPhysicalResourceCreateEvent (req, res, next) {
  NotificationListenersClientSide.listenToPhysicalResourceCreateEvent(req, res, next);
};

module.exports.listenToPhysicalResourceAttributeValueChangeEvent = function listenToPhysicalResourceAttributeValueChangeEvent (req, res, next) {
  NotificationListenersClientSide.listenToPhysicalResourceAttributeValueChangeEvent(req, res, next);
};

module.exports.listenToPhysicalResourceStateChangeEvent = function listenToPhysicalResourceStateChangeEvent (req, res, next) {
  NotificationListenersClientSide.listenToPhysicalResourceStateChangeEvent(req, res, next);
};

module.exports.listenToPhysicalResourceDeleteEvent = function listenToPhysicalResourceDeleteEvent (req, res, next) {
  NotificationListenersClientSide.listenToPhysicalResourceDeleteEvent(req, res, next);
};
