'use strict';

const listResource = require('../utils/listResource').listResource;
const retrieveResource = require('../utils/retrieveResource').retrieveResource;
const {createResource, patchResource, deleteResource} = require('../utils/writeResource');

exports.createServiceCandidate = function(req, res, next) {
  createResource(req, res, 'createServiceCandidate');
};

exports.listServiceCandidate = function(req, res, next) {
  listResource(req, res, next);
};

exports.retrieveServiceCandidate = function(req, res, next) {
  retrieveResource(req, res, next);
};

exports.patchServiceCandidate = function(req, res, next) {
  patchResource(req, res, 'patchServiceCandidate');
};

exports.deleteServiceCandidate = function(req, res, next) {
  deleteResource(req, res, 'deleteServiceCandidate');
};
