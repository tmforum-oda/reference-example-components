// Finds the component's APIs. As an ODA Component, the interface declares them as dependent APIs. The
// Canvas records the address of each one in its information service (TMF638 Service Inventory) once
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

/** A connection to a component whose addresses are known from the start, for use without a Canvas. */
export const fixedConnection = (component, upstreams) => ({ component, upstreams, problem: null });

/**
 * A connection that follows what the Canvas has resolved.
 *
 * @param {string} infoUrl - the base URL of the Canvas information service
 * @param {string} componentName - the interface's own component name
 * @param {object} names - the name of the dependent API for each service, as in the Component resource
 * @param {string} [localGatewayUrl] - where a pod reaches the Canvas gateway, for a Canvas on localhost
 */
export function createDiscovery({ infoUrl, componentName, names, localGatewayUrl }) {
  const connection = { component: null, upstreams: {}, localGatewayUrl, problem: 'The dependent APIs have not been read from the Canvas yet.' };

  function reachable(address) {
    const { hostname, pathname } = new URL(address);
    return localGatewayUrl && LOCAL_HOSTS.includes(hostname) ? new URL(localGatewayUrl).origin + pathname : address;
  }

  function connect(services) {
    const own = services.filter((service) => characteristic(service, 'componentName') === componentName
      && (service.state ?? 'active') === 'active' && characteristic(service, 'url'));
    const upstreams = {};
    const missing = [];
    for (const [service, name] of Object.entries(names)) {
      const found = own.find((entry) => characteristic(entry, 'dependencyName') === name);
      if (found) upstreams[service] = reachable(characteristic(found, 'url'));
      else missing.push(name);
    }
    if (missing.length) return { problem: `The Canvas has not resolved these dependent APIs: ${missing.join(', ')}.` };
    // Permissions from one component must never decide what people may do in another.
    const components = [...new Set(Object.values(upstreams).map(componentIn))];
    if (components.length > 1) {
      return { problem: `The dependent APIs belong to different components: ${components.join(', ')}.` };
    }
    return { component: components[0], upstreams, problem: null };
  }

  async function refresh() {
    let next;
    try {
      const response = await fetch(`${infoUrl.replace(/\/+$/, '')}/service`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!response.ok) throw new Error(`status ${response.status}`);
      next = connect(await response.json());
    } catch (error) {
      // The Canvas is not needed to keep using addresses that it already gave.
      if (connection.component) return console.error(`The Canvas information service could not be read: ${error.message}`);
      next = { problem: `The Canvas information service could not be read: ${error.message}.` };
    }
    const before = JSON.stringify(connection);
    Object.assign(connection, { component: null, upstreams: {} }, next);
    if (JSON.stringify(connection) !== before) {
      console.log(connection.problem ? `Not connected. ${connection.problem}` : `Connected to ${connection.component}`);
      for (const [name, url] of Object.entries(connection.upstreams)) console.log(`  /api/${name} -> ${url}`);
    }
    return undefined;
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
