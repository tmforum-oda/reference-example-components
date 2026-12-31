// Finds the APIs of the components. As an ODA Component, the interface declares them as dependent APIs.
// The Canvas records the address of each one in its information service (TMF638 Service Inventory) once
// access to it is approved, and removes it when the approval is withdrawn.
const POLL_MS = 10 * 1000;
const TIMEOUT_MS = 3000;
const LOCAL_HOSTS = ['localhost', '127.0.0.1'];

const characteristic = (service, name) => service.serviceCharacteristic?.find((c) => c.name === name)?.value;

/**
 * How to check the certificate of an address. The gateway of a Canvas on localhost has a certificate that
 * is not made for its address in the cluster, so only that one is not checked.
 */
export const tlsFor = (url, localGatewayUrl) => (
  localGatewayUrl && new URL(url).origin === new URL(localGatewayUrl).origin ? { rejectUnauthorized: false } : {});

/** The component that serves an API: the Canvas publishes each one under /<component name>/. */
const componentIn = (url) => new URL(url).pathname.split('/')[1];

/**
 * A connection holds one part for each component that the interface works with:
 *   parts[key] = { component: its name, upstreams: { api: base URL }, problem: why it cannot be used, or null }
 * One component can be missing while the others work.
 */
const newConnection = (parts, localGatewayUrl) => ({
  parts,
  localGatewayUrl,
  get problem() { return Object.values(this.parts).every((part) => part.problem) ? Object.values(this.parts)[0].problem : null; },
});

/**
 * A connection to addresses that are known from the start, for use without a Canvas.
 * @param {object} addresses - { [component key]: { component, apis: { [api key]: base URL } } }
 */
export function fixedConnection(model, addresses) {
  return newConnection(Object.fromEntries(model.components.map(({ key, apis }) => {
    const { component, apis: urls = {} } = addresses[key] || {};
    const missing = apis.filter((api) => !urls[api]);
    return [key, missing.length
      ? { component: null, upstreams: {}, problem: `UPSTREAMS has no address for ${missing.join(', ')} of ${key}.` }
      : { component: component || key, upstreams: urls, problem: null }];
  })));
}

/**
 * A connection that follows what the Canvas has resolved.
 *
 * @param {object} model - from model.js
 * @param {string} infoUrl - the base URL of the Canvas information service
 * @param {string} componentName - the interface's own component name
 * @param {string} [localGatewayUrl] - where a pod reaches the Canvas gateway, for a Canvas on localhost
 */
export function createDiscovery({ model, infoUrl, componentName, localGatewayUrl }) {
  const waiting = { component: null, upstreams: {}, problem: 'The dependent APIs have not been read from the Canvas yet.' };
  const connection = newConnection(Object.fromEntries(model.components.map(({ key }) => [key, waiting])), localGatewayUrl);

  function reachable(address) {
    const { hostname, pathname } = new URL(address);
    return localGatewayUrl && LOCAL_HOSTS.includes(hostname) ? new URL(localGatewayUrl).origin + pathname : address;
  }

  function connect(own, apis) {
    const upstreams = {};
    const missing = [];
    for (const key of apis) {
      const { dependencyName } = model.apis[key];
      const found = own.find((entry) => characteristic(entry, 'dependencyName') === dependencyName);
      if (found) upstreams[key] = reachable(characteristic(found, 'url'));
      else missing.push(dependencyName);
    }
    if (missing.length) return { component: null, upstreams: {}, problem: `The Canvas has not resolved these dependent APIs: ${missing.join(', ')}.` };
    // Permissions from one installation of a component must never decide what people may do in another.
    const names = [...new Set(Object.values(upstreams).map(componentIn))];
    if (names.length > 1) {
      return { component: null, upstreams: {}, problem: `These dependent APIs have to come from one component, and belong to several: ${names.join(', ')}.` };
    }
    return { component: names[0], upstreams, problem: null };
  }

  async function refresh() {
    let own;
    try {
      const response = await fetch(`${infoUrl.replace(/\/+$/, '')}/service`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(`status ${response.status}`);
      own = (await response.json()).filter((service) => characteristic(service, 'componentName') === componentName
        && (service.state ?? 'active') === 'active' && characteristic(service, 'url'));
    } catch (error) {
      console.error(`The Canvas information service could not be read: ${error.message}`);
    }
    for (const { key, apis } of model.components) {
      const before = connection.parts[key];
      // The Canvas is not needed to keep using addresses that it already gave.
      if (!own && before.component) continue;
      const next = own ? connect(own, apis) : { ...waiting, problem: 'The Canvas information service could not be read.' };
      connection.parts[key] = next;
      if (JSON.stringify(next) === JSON.stringify(before)) continue;
      console.log(next.problem ? `${key}: not connected. ${next.problem}` : `${key}: connected to ${next.component}`);
      for (const [name, url] of Object.entries(next.upstreams)) console.log(`  /api/${name} -> ${url}`);
    }
  }

  return {
    connection,
    refresh,
    /** Keeps the connection up to date. */
    async start() {
      await refresh();
      const again = () => setTimeout(async () => { await refresh(); again(); }, POLL_MS).unref();
      again();
    },
  };
}
