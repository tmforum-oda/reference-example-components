import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';
import { AuthError } from './auth.js';
import { tlsFor } from './dependencies.js';
import { addressOf, reasonIn, sentWith } from './log.js';
import { callDuration, refusedCalls } from './metrics.js';
import { outgoing, traced } from './tracing.js';

const COLLECTION_METHODS = ['GET', 'POST'];
const ITEM_METHODS = ['GET', 'PATCH', 'DELETE'];

const FORWARDED_REQUEST_HEADERS = ['authorization', 'content-type', 'content-length', 'accept', 'traceparent', 'tracestate'];
const FORWARDED_RESPONSE_HEADERS = ['content-type', 'content-length', 'www-authenticate', 'x-total-count', 'x-result-count'];

const MAX_BODY = 5 * 1024 * 1024;
const MAX_LOGGED_ANSWER = 4096;

const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
};

const SECURITY_HEADERS = {
  'Content-Security-Policy':
    "default-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
};

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...SECURITY_HEADERS, ...headers });
  res.end(JSON.stringify(body));
}

function sendError(res, status, reason, message, headers) {
  sendJson(res, status, { code: String(status), reason, message }, headers);
}

/** Refuses a request that the person's roles do not allow, and returns their session. */
async function authorize(auth, req, route, target) {
  const session = await auth.session(req);
  if (!session) throw new AuthError(401, 'Not signed in', 'You are not signed in.');
  const refuse = (text, message) => {
    session.log.add({ to: route.component, method: req.method, url: addressOf(target), result: 'Not sent', noPermission: true, text });
    refusedCalls.inc({ by: 'interface', api: route.api });
    throw new AuthError(403, 'Access denied', message);
  };
  if (!auth.mayUse(session)) {
    refuse('The interface stopped this call, because you do not have the role to use the interface.', 'Your account may not use this interface.');
  }
  if (route.type) {
    const allowed = (await auth.accessToApi(session, route.api))[route.type];
    if (!allowed?.includes(req.method)) {
      refuse(`The interface stopped this call before it reached ${route.componentTitle}, because your role does not allow it.`, 'Your role does not allow this.');
    }
  }
  return session;
}

/**
 * Maps /api/<api>/<resource>[/<id>] to an upstream path, or says why it cannot. Only the resources and
 * operations in ui.config.json are reachable. Everything else that an API has, such as /hub, stays private.
 */
export function resolveApiPath(apis, pathname, method) {
  const [api, resource, rawId, ...rest] = pathname.replace(/^\/api\//, '').split('/');
  if (!Object.hasOwn(apis, api) || rest.length) return { status: 404 };
  const { component, componentTitle, docs, resources } = apis[api];
  const route = { api, component, componentTitle };

  if (['api-docs', 'api-docs-copy'].includes(resource) && rawId === undefined) {
    if (method !== 'GET') return { status: 405, allow: ['GET'] };
    if (resource === 'api-docs-copy') return { ...route, stored: true };
    return docs ? { ...route, path: docs } : { status: 404 };
  }
  if (!Object.hasOwn(resources, resource)) return { status: 404 };
  const { type, operations } = resources[resource];
  const usable = (methods) => methods.filter((each) => each === 'GET' || operations.includes(each));

  if (rawId === undefined) {
    const allow = usable(COLLECTION_METHODS);
    return allow.includes(method) ? { ...route, type, path: `/${resource}` } : { status: 405, allow };
  }
  let id;
  try { id = decodeURIComponent(rawId); } catch { return { status: 400 }; }
  if (!id || id === '.' || id === '..' || /[/\\]/.test(id)) return { status: 400 };
  const allow = usable(ITEM_METHODS);
  return allow.includes(method) ? { ...route, type, path: `/${resource}/${encodeURIComponent(id)}` } : { status: 405, allow };
}

async function readBody(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new AuthError(413, 'Too large', 'The request is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Records a call to the component, and what became of the token that went with it. */
function logCall({ auth, session, route, method, target, started, accessToken, token, left, status, answer, failure }) {
  if (!session) return;
  let text = sentWith(token, left);
  const noPermission = status === 403 || auth.hasNoRole(status, accessToken, left, route.component);
  const reason = reasonIn(answer).replace(/\.$/, '') || `status ${status}`;
  if (failure) text = `${failure} ${text}`;
  else if (noPermission) text = `You don’t have permission to do this in ${route.componentTitle}: ${reason}. ${text}`;
  else if (status >= 400) text = `${route.componentTitle} ${status < 500 ? 'rejected the call' : 'failed'}: ${reason}. ${text}`;
  else if (route.type && auth.accepted(session, left)) {
    text += ` ${route.componentTitle} accepted it anyway, so it is not checking tokens. The interface renews them early again.`;
  }
  session.log.add({ to: route.component, method, url: addressOf(target), status, result: failure && 'No answer', started, ...(noPermission ? { noPermission } : { rejected: Boolean(failure) || status >= 400 }), text });
}

/** Forwards a request to the component. A person's request is sent again if only its token had expired. */
function proxy(req, res, { target, tls, timeoutMs, auth, session, route, body }) {
  const headers = {};
  for (const name of FORWARDED_REQUEST_HEADERS) {
    if (req.headers[name] !== undefined) headers[name] = req.headers[name];
  }
  let upstream;
  res.on('close', () => { if (!res.writableFinished) upstream.destroy(); });

  function send(mayRetry) {
    const sent = { auth, session, route, method: req.method, target, started: Date.now() };
    const call = outgoing(req.method, `${route.api} ${route.type || 'api-docs'}`, target.hostname);
    const observe = (status) => {
      call.end(status);
      callDuration.observe({ api: route.api, method: req.method, status }, (Date.now() - sent.started) / 1000);
      if (status === 401 || status === 403) refusedCalls.inc({ by: 'component', api: route.api });
    };
    // Without tracing, a trace that the caller started is passed on as it is.
    Object.assign(headers, call.headers);
    const accessToken = session?.accessToken;
    if (session) {
      Object.assign(sent, { accessToken, token: session.token, left: session.accessExpires - Date.now() });
      headers.authorization = `Bearer ${accessToken}`;
      if (body.length) headers['content-length'] = body.length;
    }

    async function answer(reply) {
      observe(reply.statusCode);
      if (reply.statusCode === 401 && session && mayRetry) {
        const text = Buffer.concat(await reply.toArray());
        logCall({ ...sent, status: 401, answer: text });
        if (auth.hasNoRole(401, accessToken, sent.left, route.component)) return sendError(res, 403, 'Access denied', `You have no role in ${route.componentTitle}.`);
        if (await auth.renewAfter(session, accessToken)) return send(false);
        if (session.ended) return sendError(res, 401, 'Not signed in', 'Your sign-in has ended.');
        res.writeHead(401, headersOf(reply));
        return res.end(text);
      }
      const parts = [];
      let size = 0;
      if (reply.statusCode >= 400) {
        reply.on('data', (chunk) => { if (size < MAX_LOGGED_ANSWER) { parts.push(chunk); size += chunk.length; } });
      }
      reply.on('end', () => logCall({ ...sent, status: reply.statusCode, answer: Buffer.concat(parts) }));
      res.writeHead(reply.statusCode, headersOf(reply));
      reply.on('error', () => res.destroy());
      return reply.pipe(res);
    }

    // One connection per request: the services restart often enough in a sandbox that a
    // pooled connection can be stale.
    upstream = (target.protocol === 'https:' ? https : http).request(
      target, { method: req.method, headers, agent: false, ...tls }, (reply) => {
        answer(reply).catch((error) => {
          if (res.headersSent) return res.destroy();
          if (error instanceof AuthError) return sendError(res, error.status, error.reason, error.message);
          return sendError(res, 502, 'Connection lost', `${route.componentTitle} closed the connection before it answered.`);
        });
      });
    upstream.setTimeout(timeoutMs, () => upstream.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })));
    upstream.on('error', (err) => {
      console.error(`${req.method} ${target.pathname} failed: ${err.code || err.message}`);
      const [status, reason, message] = {
        ETIMEDOUT: [504, 'Gateway timeout', `${route.componentTitle} did not answer in time.`],
        ECONNRESET: [502, 'Connection lost', `${route.componentTitle} closed the connection before it answered.`],
      }[err.code] || [502, 'Component unreachable', `${route.componentTitle} could not be reached.`];
      if (!upstream.res) observe(0);
      logCall({ ...sent, failure: res.destroyed ? 'The browser cancelled the call.' : message });
      if (res.headersSent) return res.destroy();
      return sendError(res, status, reason, message);
    });
    if (session) upstream.end(body);
    else req.pipe(upstream);
  }
  send(Boolean(session));
}

function headersOf(reply) {
  const out = { 'Cache-Control': 'no-store', ...SECURITY_HEADERS };
  for (const name of FORWARDED_RESPONSE_HEADERS) {
    if (reply.headers[name] !== undefined) out[name] = reply.headers[name];
  }
  return out;
}

function serveStatic(res, staticDir, pathname, head) {
  let relative;
  try { relative = decodeURIComponent(pathname); } catch { return sendError(res, 400, 'Bad request', 'Malformed path.'); }
  const file = path.join(staticDir, relative === '/' ? 'index.html' : relative);
  if (relative.includes('\0') || !file.startsWith(staticDir + path.sep)) {
    return sendError(res, 404, 'Not found', 'No such page.');
  }
  fs.readFile(file, (err, data) => {
    if (err) return sendError(res, 404, 'Not found', 'No such page.');
    res.writeHead(200, {
      'Content-Type': CONTENT_TYPES[path.extname(file)] || 'application/octet-stream',
      'Content-Length': data.length,
      // Vite puts a content hash in the name of every file under assets/.
      'Cache-Control': relative.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...SECURITY_HEADERS,
    });
    res.end(head ? undefined : data);
  });
}

export function createHandler({ model, connection, staticDir, apiDocsDir = '', basePath = '', timeoutMs = 15000, auth }) {
  const base = basePath.replace(/^\/*|\/*$/g, '');
  const prefix = base ? `/${base}` : '';

  function requireConnection() {
    if (!connection.problem) return;
    throw new AuthError(503, 'Not connected', `This interface is not connected to ${model.components.map(({ title }) => title).join(' or ')}. Whoever manages the Canvas has to approve its access to their APIs.`);
  }

  /** The components, and why one of them cannot be used. The details are in the server's log. */
  const componentsOf = () => model.components.map(({ key }) => {
    const { component, problem } = connection.parts[key];
    return { key, name: component, ...(problem && { problem: 'It is not connected. Whoever manages the Canvas has to approve this interface’s access to its APIs.' }) };
  });

  async function handle(req, res) {
    const [target, search = ''] = req.url.split('?');
    let pathname = target;
    if (pathname === '/healthz') return sendJson(res, 200, { status: 'ok' });

    if (prefix) {
      if (pathname === prefix) {
        res.writeHead(308, { Location: `${prefix}/` });
        return res.end();
      }
      if (!pathname.startsWith(`${prefix}/`)) return sendError(res, 404, 'Not found', 'No such page.');
      pathname = pathname.slice(prefix.length);
    }

    if (pathname.startsWith('/api/')) {
      const route = resolveApiPath(model.apis, pathname, req.method);
      if (route.status === 405) return sendError(res, 405, 'Method not allowed', 'Not supported here.', { Allow: route.allow.join(', ') });
      if (route.status) return sendError(res, route.status, 'Not found', 'No such resource.');
      // Browsers only send JSON cross-site after a CORS preflight, which this server never
      // approves. Refusing other types keeps another site from posting a form through here.
      if (['POST', 'PATCH'].includes(req.method) && !/^application\/json\b/i.test(req.headers['content-type'] || '')) {
        return sendError(res, 415, 'Unsupported media type', 'Send application/json.');
      }
      if (route.stored) {
        if (auth && !await auth.session(req)) throw new AuthError(401, 'Not signed in', 'You are not signed in.');
        return serveStored(res, `${route.api}.json`);
      }
      const { problem, upstreams } = connection.parts[route.component];
      if (problem) throw new AuthError(503, 'Not connected', `This interface is not connected to ${route.componentTitle}.`);
      const target = new URL(upstreams[route.api].replace(/\/+$/, '') + route.path);
      const call = { target, tls: tlsFor(target, connection.localGatewayUrl), timeoutMs, auth, route };
      if (auth) {
        call.session = await authorize(auth, req, route, call.target);
        call.body = await readBody(req);
      }
      return proxy(req, res, call);
    }

    if (auth && await auth.handle(req, res, pathname, new URLSearchParams(search))) return undefined;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return sendError(res, 405, 'Method not allowed', 'Not supported here.', { Allow: 'GET, HEAD' });
    }
    if (pathname === '/config.json') {
      requireConnection();
      const components = componentsOf();
      if (!auth) return sendJson(res, 200, { components });
      const session = await auth.session(req);
      let user;
      try {
        if (session) {
          const allowed = auth.mayUse(session);
          user = { name: session.name, ...(allowed ? await auth.accessOf(session) : { access: {} }), ...(!allowed && { missingRole: auth.requiredRole }) };
        }
      } catch (error) {
        if (!session.ended) throw error; // otherwise the person has to sign in again
      }
      return sendJson(res, 200, { components, signIn: `${auth.home}/auth/login`, ...(user && { user }) });
    }
    return serveStatic(res, staticDir, pathname, req.method === 'HEAD');
  }

  /** The copy of an API's description, for when the component's own cannot be read. */
  function serveStored(res, file) {
    fs.readFile(path.join(apiDocsDir, file), (error, data) => {
      if (error) return sendError(res, 404, 'Not found', 'This interface has no description of that API.');
      return sendJson(res, 200, JSON.parse(data));
    });
  }

  /** The span name of a request that is worth tracing, which pages and health checks are not. */
  function traceName(req) {
    const pathname = req.url.split('?')[0].slice(prefix.length);
    if (pathname.startsWith('/api/')) {
      const route = resolveApiPath(model.apis, pathname, req.method);
      return route.api && `/api/${route.api}/${route.type || 'api-docs'}${pathname.split('/').length > 4 ? '/{id}' : ''}`;
    }
    return ['/config.json', '/auth/login', '/auth/callback', '/auth/logout'].find((path) => path === pathname);
  }

  return (req, res) => {
    const name = traceName(req);
    const run = () => handle(req, res);
    (name ? traced(req, res, name, run) : run()).catch((error) => {
      if (!(error instanceof AuthError)) {
        console.error(error);
        if (res.headersSent) return res.destroy();
        return sendError(res, 500, 'Internal error', 'The interface could not handle the request.');
      }
      return sendError(res, error.status, error.reason, error.message);
    });
  };
}
