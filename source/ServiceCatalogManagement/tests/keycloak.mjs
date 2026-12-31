// What the scripts in this folder need to set up users and roles in Keycloak.

export async function call(method, url, { token, body, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const send = () => fetch(url, { method, headers, body: form ? new URLSearchParams(form) : body && JSON.stringify(body) });
  // Connections to localhost sometimes break. What changes nothing, or only gets a token, can be sent again
  const response = await (method === 'GET' || form ? send().catch(send).catch(send) : send());
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* some answers have no JSON */ }
  return { status: response.status, headers: response.headers, body: json, text };
}

export async function must(statuses, method, url, options) {
  const result = await call(method, url, options);
  if (![].concat(statuses).includes(result.status)) {
    throw new Error(`${method} ${url} answered ${result.status}: ${result.text.slice(0, 300)}`);
  }
  return result.body;
}

/** Signs in to Keycloak's master realm, and gives a function that calls the admin API of a realm. */
export async function administer({ url, realm, username, password }) {
  const login = () => must(200, 'POST', `${url}/realms/master/protocol/openid-connect/token`, { form: {
    grant_type: 'password', client_id: 'admin-cli', username, password
  } });
  let token = (await login()).access_token; // lives for a minute, so it is renewed after a 401
  return async (method, path, body, statuses = [200, 201, 204]) => {
    const base = `${url}/admin/realms/${realm}`;
    if ((await call('GET', base, { token })).status === 401) token = (await login()).access_token;
    return must(statuses, method, base + path, { token, body });
  };
}

export async function only(kc, path, what) {
  const [found] = await kc('GET', path);
  if (!found) throw new Error(`Keycloak has no ${what}`);
  return found;
}

/** The Canvas creates a role when it hears about its permission set. This creates it if it is missing. */
export async function clientRole(kc, client, name) {
  const url = `/clients/${client.id}/roles`;
  await kc('POST', url, { name }, [201, 409]);
  return kc('GET', `${url}/${encodeURIComponent(name)}`);
}
