// One-time link API (spec 005, R3). The handlers take their dependencies as
// arguments so tests can run them against an in-memory store.
//
// Never log request bodies, ids or IPs from here (spec 005, D14).

import { randomBytes, createHash } from 'node:crypto';

export const TTLS = new Set([3600, 86400, 604800]);
export const MAX_BODY_BYTES = 64 * 1024;
const ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
// Base64 of "age-encryption.org", the start of every binary age file.
const AGE_PREFIX = 'YWdlLWVuY3J5cHRpb24ub3Jn';
const KEY_PREFIX = 's:';
const MAX_ID_ATTEMPTS = 3;

const json = (status, body) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });

const isJsonRequest = (req) =>
  (req.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase() === 'application/json';

// Rate limiting keys on a salted hash so raw IPs never reach the store.
const clientKey = (req, context, salt) => {
  const ip = context?.ip ?? req.headers.get('x-nf-client-connection-ip') ?? 'unknown';
  return createHash('sha256').update(`${salt}:${ip}`).digest('base64url');
};

const newId = () => randomBytes(16).toString('base64url');

/**
 * @param {object} deps
 * @param {{ set: Function, getdel: Function }} deps.store  Upstash Redis client (or a fake).
 * @param {{ limit: Function }} deps.createLimiter
 * @param {{ limit: Function }} deps.openLimiter
 * @param {string} deps.salt
 */
export const createHandlers = ({ store, createLimiter, openLimiter, salt }) => {
  const create = async (req, context) => {
    if (req.method !== 'POST') return json(405, { error: 'method' });
    if (!isJsonRequest(req)) return json(415, { error: 'content-type' });

    const declared = Number(req.headers.get('content-length'));
    if (declared > MAX_BODY_BYTES) return json(413, { error: 'too-large' });
    const raw = await req.text();
    if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json(413, { error: 'too-large' });

    const { success } = await createLimiter.limit(clientKey(req, context, salt));
    if (!success) return json(429, { error: 'rate-limit' });

    let body;
    try {
      body = JSON.parse(raw);
    } catch {
      return json(400, { error: 'invalid' });
    }
    const ct = body?.ct;
    const ttl = body?.ttl;
    const validCt = typeof ct === 'string' && BASE64_PATTERN.test(ct) && ct.startsWith(AGE_PREFIX);
    if (!validCt || !TTLS.has(ttl)) return json(400, { error: 'invalid' });

    for (let attempt = 0; attempt < MAX_ID_ATTEMPTS; attempt++) {
      const id = newId();
      // NX: never overwrite an existing link if two ids ever collide.
      const stored = await store.set(`${KEY_PREFIX}${id}`, ct, { ex: ttl, nx: true });
      if (stored) return json(201, { id });
    }
    return json(503, { error: 'retry' });
  };

  const open = async (req, context) => {
    if (req.method !== 'POST') return json(405, { error: 'method' });
    if (!isJsonRequest(req)) return json(415, { error: 'content-type' });

    // Used, expired and never-existing links all look the same (spec 005, D9).
    const id = context?.params?.id;
    if (typeof id !== 'string' || !ID_PATTERN.test(id)) return json(404, { error: 'gone' });

    const { success } = await openLimiter.limit(clientKey(req, context, salt));
    if (!success) return json(429, { error: 'rate-limit' });

    // GETDEL is atomic: of two concurrent opens, exactly one gets the value.
    const ct = await store.getdel(`${KEY_PREFIX}${id}`);
    return typeof ct === 'string' ? json(200, { ct }) : json(404, { error: 'gone' });
  };

  return { create, open };
};
