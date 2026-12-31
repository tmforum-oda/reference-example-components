'use strict';

const util = require('util')
const assert = require('assert');

const queryToMongo = require('query-to-mongo');
const querystring = require('querystring');

const MongoClient = require('mongodb').MongoClient;

const {getResponseType, getPayloadType, getTypeDefinition} = require('./swaggerUtils');

var mongodb = null;

/* connection helper for running MongoDb from url */
function connectHelper(callback) {
  const database = process.env.MONGODB_DATABASE;
  const credentials_uri = `mongodb://${process.env.MONGODB_HOST}:${process.env.MONGODB_PORT}/${database}`
  let options = {
    useNewUrlParser: true,
    useUnifiedTopology: true
  };
  MongoClient.connect(credentials_uri, options, function (err, db) {
    if (err) {
      mongodb = null;
      callback(err,null);
    } else {
      mongodb = db.db(database);
      callback(null,mongodb);
    }
  });
}

/* connection helper for running MongoDb in CloudFoundary */
function connectHelperCF(callback) {

  // Now lets get cfenv and ask it to parse the environment variable
  var cfenv = require('cfenv');

  // load local VCAP configuration  and service credentials
  var vcapLocal;
  try {
      vcapLocal = require('./vcap-local.json');
      console.log("Loaded local VCAP");
  } catch (e) {
      // console.log(e)
  }

  const appEnvOpts = vcapLocal ? {
      vcap: vcapLocal
  } : {}

  const appEnv = cfenv.getAppEnv(appEnvOpts);

  // Within the application environment (appenv) there's a services object
  let services = appEnv.services;

  // The services object is a map named by service so we extract the one for MongoDB
  let mongodb_services = services["compose-for-mongodb"];

  // This check ensures there is a services for MongoDB databases
  assert(!util.isUndefined(mongodb_services), "App must be bound to compose-for-mongodb service");

  // We now take the first bound MongoDB service and extract it's credentials object
  let credentials = mongodb_services[0].credentials;

  // We always want to make a validated TLS/SSL connection
  let options = {
      ssl: true,
      sslValidate: true,
      useNewUrlParser: true
  };

  // If there is a certificate available, use that, otherwise assume Lets Encrypt certifications.
  if (credentials.hasOwnProperty("ca_certificate_base64")) {
      let ca = [new Buffer(credentials.ca_certificate_base64, 'base64')];
      options.sslCA = ca;
  }

  // This is the MongoDB connection. From the application environment, we got the
  // credentials and the credentials contain a URI for the database. Here, we
  // connect to that URI, and also pass a number of SSL settings to the
  // call. Among those SSL settings is the SSL CA, into which we pass the array
  // wrapped and now decoded ca_certificate_base64,
  MongoClient.connect(credentials.uri, options, function (err, db) {
      if (err) {
        mongodb = null;
        callback(err,null);
      } else {
        mongodb = db.db(process.env.MONGODB_DATABASE);
        callback(null,mongodb);
      }
    }
  );
};



function getMongoQuery(req) {
  var res;
  if(req instanceof Object) {
    res = queryToMongo(req._parsedUrl.query);
  } else {
    res = queryToMongo(querystring.parse(req));
  }

  if(res!==undefined && res.options!==undefined && res.options.fields!==undefined) {
    res.options.fields.href = true;
    res.options.fields.id = true;
  }

  //
  // test for date-time in query and allow partial equality matching, e.g. ="2018-08-21"
  //
  try {
    // list (GET) requests have no body, so derive the type from the response, not the payload
    const requestType = getResponseType(req);
    const properties = Object.keys(res.criteria);

    var typeDefinition = getTypeDefinition(requestType);
    if(typeDefinition.properties!==undefined) {
      typeDefinition = typeDefinition.properties;
    }

    // query-to-mongo converts ISO date strings into Date objects, but date-time
    // attributes are stored as strings, so match against the raw query value
    const rawQuery = (req instanceof Object) ? querystring.parse(req._parsedUrl.query || '') : querystring.parse(req);

    properties.forEach(prop => {
      var paramDef = typeDefinition[prop];
      if(paramDef!==undefined && paramDef.type === "string" && paramDef.format === "date-time") {
        let propVal = res.criteria[prop];
        if(propVal instanceof Date) {
          propVal = (typeof rawQuery[prop] === 'string') ? rawQuery[prop] : propVal.toISOString();
        }
        // equality test if not the value is an object
        if(!(propVal instanceof Object)) {
          if(!isNaN(Date.parse(propVal))) {
            res.criteria[prop] = {$regex: '^' + propVal + '.*' };
          }
        } else {
          // range operators ($gt, $gte, $lt, $lte, $ne): compare as ISO 8601 strings,
          // which order the same way as the instants they stand for (issue #87)
          Object.keys(propVal).forEach(op => {
            if(propVal[op] instanceof Date) propVal[op] = propVal[op].toISOString();
          });
        }
      }
    });
  }
  catch(err) {
    // ignore for now
  }

  res.options.projection = res.options.fields;
  delete res.options.fields;

  return(res);

};

function quotedString(s) {
  return s;
};

function connectDb(callback) {
  if(mongodb) {
      mongodb.stats(function(err, stats) {
        if(stats != null) {
          callback(null,mongodb);
        } else {
          connectHelper(callback);
        }
      });
  } else {
    connectHelper(callback);
  }
};

function connect() {
  return new Promise(function(resolve,reject) {
      connectDb(function(err,db) {
        if(err!=null || db==null) {
          reject(err);
        } else {
          resolve(db);
        };
      });
    });
};

function sendDoc(res, code, doc) {
  // delete internal mongo _id from all documents
  if(Array.isArray(doc)) {
    // remove _id from all documents
    doc.forEach(x => {
      delete x._id;
    });
  } else {
    delete doc._id;
  }

  if(!Array.isArray(doc) && doc.href) {
    res.setHeader('Location', doc.href);
  }

  res.statusCode = code;
  res.setHeader('Content-Type', 'application/json');
  res.end(JSON.stringify(doc));
}


// Attributes that start with an underscore are for the database only
function withoutInternalAttributes(doc) {
  return Object.keys(doc).filter(key => !key.startsWith('_'))
    .reduce((clean, key) => Object.assign(clean, { [key]: doc[key] }), {});
}

module.exports = { connect, connectDb, getMongoQuery, sendDoc, withoutInternalAttributes };

