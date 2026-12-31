// The calls that this server made to the identity provider and the components for one person, shown in the
// interface's log panel. Tokens, codes, passwords and request bodies are never recorded.
const MAX_ENTRIES = 300;

/** A length of time in words, such as "4 min 12 s". */
export function span(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const parts = minutes < 60 ? [[minutes, 'min'], [seconds % 60, 's']] : [[Math.floor(minutes / 60), 'h'], [minutes % 60, 'min']];
  return parts.filter(([value]) => value).map(([value, unit]) => `${value} ${unit}`).join(' ');
}

/** Which token went with a call, and how long it had left. */
export function sentWith(token, left) {
  return `Sent with token ${token}, ${left > 0 ? `valid for another ${span(left)}` : `which expired ${span(-left)} ago`}.`;
}

/** The component's own explanation of an error, from the start of its answer. */
export function reasonIn(text) {
  try {
    const { message, reason } = JSON.parse(text);
    return String(message || reason || '').slice(0, 300);
  } catch { return ''; }
}

/** The address of a call as the log shows it: without a query, a user name or a password. */
export function addressOf(url) {
  const { origin, pathname } = new URL(url);
  return origin + pathname;
}

export function createLog() {
  let entries = [];
  let lastId = 0;
  return {
    /** How many access tokens the person has had, which gives each one a number to show. */
    tokens: 0,

    /**
     * @param {object} entry
     * @param {string} entry.to - 'identityProvider', or the key of a component
     * @param {string} entry.url - where the call went, from addressOf
     * @param {number} [entry.status] - the HTTP status
     * @param {string} [entry.result] - shown instead, when there is no status
     * @param {number} [entry.started] - when the call was made, if it is over now
     * @param {boolean} [entry.rejected]
     * @param {string} entry.text - what happened, in words
     */
    add({ started, ...entry }) {
      const now = Date.now();
      lastId += 1;
      entries.push({ id: lastId, time: started ?? now, ...(started && { ms: now - started }), ...entry });
      if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
    },
    after: (id) => entries.filter((entry) => entry.id > id),
  };
}
