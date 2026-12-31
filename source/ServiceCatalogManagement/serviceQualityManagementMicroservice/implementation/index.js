'use strict';
require("dotenv").config();
require('./utils/instrumentationUtil').init();

const fs = require('fs'), path = require('path'), http = require('http');
const mongoUtils = require('./utils/mongoUtils');
const swaggerUtils = require('./utils/swaggerUtils');
const entrypointUtils = require('./utils/entrypoint');
const authorization = require('./utils/authorization');
const {TError, TErrorEnum, sendError} = require('./utils/errorUtils');

const app = require('connect')();
const swaggerTools = require('swagger-tools');
const serverPort = process.env.PORT || 8080;

try {
  fs.copyFileSync(path.join(__dirname, './index.html_replacement'),
    path.join(__dirname, './node_modules/swagger-ui-dist/index.html'));
} catch (err) { console.log('Unable to replace swagger-ui-dist/index.html'); process.exit(1); }

const options = {
  swaggerUi: path.join(__dirname, '/swagger.json'),
  controllers: path.join(__dirname, './controllers'),
  useStubs: process.env.NODE_ENV === 'development'
};

const swaggerDoc = swaggerUtils.getSwaggerDoc();

let componentName = process.env.COMPONENT_NAME;
if (!componentName) { componentName = 'r1-servicecatalogmanagement'; }

fs.readFile(path.join(__dirname, './node_modules/swagger-ui-dist/index.html'), 'utf8', function(err, data) {
  if (err) return console.log(err);
  let result = data.replace(/url: \"/g, 'url: \"/' + componentName);
  fs.writeFile(path.join(__dirname, './node_modules/swagger-ui-dist/index.html'), result, 'utf8', function(err) {
    if (err) return console.log(err);
  });
});

swaggerDoc.basePath = '/' + componentName + swaggerDoc.basePath;

swaggerTools.initializeMiddleware(swaggerDoc, function(middleware) {
  // For the startup probe, which has no token. The gateway does not expose this path.
  app.use('/healthz', health);
  app.use(middleware.swaggerMetadata());
  app.use(authorization.middleware);
  app.use(middleware.swaggerValidator({ validateResponse: false }));
  app.use(function(err, req, res, next) {
    if (err && err.failedValidation) {
      const e = new TError(TErrorEnum.INVALID_BODY, err.message);
      sendError(res, e);
    } else { next(err); }
  });
  app.use(middleware.swaggerRouter(options));
  app.use(middleware.swaggerUi({
    apiDocs: swaggerDoc.basePath + 'api-docs',
    swaggerUi: swaggerDoc.basePath + 'docs',
    swaggerUiDir: path.join(__dirname, 'node_modules', 'swagger-ui-dist')
  }));
  app.use(swaggerDoc.basePath, authorization.entrypoint);
  app.use(swaggerDoc.basePath, entrypointUtils.entrypoint);
  http.createServer(app).listen(serverPort, function() {
    console.log('Service Quality Management API listening on port %d', serverPort);
  });
});

function health(req, res) {
  mongoUtils.connect().then(() => 200, () => 503).then(status => {
    res.statusCode = status;
    res.end();
  });
}
