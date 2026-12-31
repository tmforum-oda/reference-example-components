'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, deleteResource} = require('../utils/writeResource');

exports.createProcessFlow = function(req, res, next) {
  createResource(req, res, 'createProcessFlow');
};

exports.listProcessFlow = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieveProcessFlow = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.deleteProcessFlow = function(req, res, next) {
  deleteResource(req, res, 'deleteProcessFlow');
};
