import { SpanKind, SpanStatusCode, context, propagation, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { OTLPTraceExporter } from '@opentelemetry/exporter-trace-otlp-proto';
import { B3InjectEncoding, B3Propagator } from '@opentelemetry/propagator-b3';
import { resourceFromAttributes } from '@opentelemetry/resources';
import { BatchSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace';

// Until startTracing() is called, everything here does nothing. Spans never hold tokens, query strings,
// ids or anything else that says who a person is or what they looked at.
const tracer = trace.getTracer('servicecatalogui');

/** @param {object} [options.processor] - where spans go, in place of the collector at the URL */
export function startTracing({ serviceName, url, processor = new BatchSpanProcessor({ exporter: new OTLPTraceExporter({ url }) }) }) {
  const provider = new TracerProvider({ resource: resourceFromAttributes({ 'service.name': serviceName }), spanProcessors: [processor] });
  context.setGlobalContextManager(new AsyncLocalStorageContextManager());
  // Istio and the reference components use B3 headers.
  propagation.setGlobalPropagator(new B3Propagator({ injectEncoding: B3InjectEncoding.MULTI_HEADER }));
  trace.setGlobalTracerProvider(provider);
  return provider;
}

function finish(span, status, failed) {
  if (status) span.setAttribute('http.response.status_code', status);
  if (failed) span.setStatus({ code: SpanStatusCode.ERROR });
  span.end();
}

/** Runs a handler in a span that lasts until its response is finished. It starts a new trace. */
export function traced(req, res, name, handler) {
  // The gateway's own sampling decision is not used, because it usually drops nearly every trace.
  return tracer.startActiveSpan(`${req.method} ${name}`, {
    root: true, kind: SpanKind.SERVER, attributes: { 'http.request.method': req.method, 'http.route': name },
  }, (span) => {
    res.once('close', () => finish(span, res.headersSent ? res.statusCode : 0, !res.writableFinished || res.statusCode >= 500));
    return handler();
  });
}

/**
 * Starts a span for a call to another service.
 * @returns the headers that continue the trace there, and a function to call once with the status, or 0 without an answer
 */
export function outgoing(method, name, host) {
  const span = tracer.startSpan(`${method} ${name}`, {
    kind: SpanKind.CLIENT, attributes: { 'http.request.method': method, 'server.address': host },
  });
  const headers = {};
  propagation.inject(trace.setSpan(context.active(), span), headers);
  let done = false;
  return {
    headers,
    end(status) {
      if (done) return;
      done = true;
      finish(span, status, !status || status >= 400);
    },
  };
}
