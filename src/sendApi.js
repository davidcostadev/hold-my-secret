// Client for the one-time link API (spec 005, R3). Only ciphertext goes out;
// the link key stays in the URL fragment and never reaches the server.

export const LINK_ERR_RATE_LIMIT = 'rate-limit';
export const LINK_ERR_TOO_LARGE = 'too-large';
export const LINK_ERR_GONE = 'gone';
export const LINK_ERR_FAILED = 'failed';

const STATUS_ERRORS = {
  404: LINK_ERR_GONE,
  413: LINK_ERR_TOO_LARGE,
  429: LINK_ERR_RATE_LIMIT,
};

const post = async (path, body) => {
  let res;
  try {
    res = await fetch(path, {
      method: 'POST',
      // JSON forces a CORS preflight, which the API never answers (spec 005, D12).
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
  } catch {
    throw LINK_ERR_FAILED;
  }
  if (!res.ok) throw STATUS_ERRORS[res.status] ?? LINK_ERR_FAILED;
  try {
    return await res.json();
  } catch {
    throw LINK_ERR_FAILED;
  }
};

/** @returns {Promise<string>} the link id. */
export const storeLink = async (ct, ttl) => {
  const { id } = await post('/api/send', { ct, ttl });
  if (typeof id !== 'string') throw LINK_ERR_FAILED;
  return id;
};

/** Fetches and deletes the ciphertext. @returns {Promise<string>} */
export const consumeLink = async (id) => {
  const { ct } = await post(`/api/send/${encodeURIComponent(id)}/open`);
  if (typeof ct !== 'string') throw LINK_ERR_FAILED;
  return ct;
};
