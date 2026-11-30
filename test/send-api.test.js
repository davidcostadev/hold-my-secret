import { beforeEach, describe, expect, it } from 'vitest';
import { createHandlers, MAX_BODY_BYTES } from '../netlify/lib/send.mjs';

// In-memory stand-in for the Upstash client: SET (EX, NX) and GETDEL only.
const fakeStore = () => {
  const data = new Map();
  return {
    data,
    async set(key, value, { ex, nx }) {
      if (nx && data.has(key)) return null;
      data.set(key, { value, ex });
      return 'OK';
    },
    async getdel(key) {
      const entry = data.get(key);
      data.delete(key);
      return entry ? entry.value : null;
    },
  };
};

const countingLimiter = (max) => {
  const hits = new Map();
  return {
    keys: hits,
    async limit(key) {
      hits.set(key, (hits.get(key) ?? 0) + 1);
      return { success: hits.get(key) <= max };
    },
  };
};

const CT = 'YWdlLWVuY3J5cHRpb24ub3JnL3YxCi0+IFgyNTUxOQ==';
const IP = '203.0.113.7';

const post = (path, body, headers = { 'Content-Type': 'application/json' }) =>
  new Request(`https://secret.example${path}`, {
    method: 'POST',
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });

let store, createLimiter, openLimiter, api;

beforeEach(() => {
  store = fakeStore();
  createLimiter = countingLimiter(2);
  openLimiter = countingLimiter(100);
  api = createHandlers({ store, createLimiter, openLimiter, salt: 'test-salt' });
});

const create = (body, init) => api.create(post('/api/send', body, init), { ip: IP });
const open = (id, init) => api.open(post(`/api/send/${id}/open`, undefined, init), { ip: IP, params: { id } });

describe('POST /api/send', () => {
  it('stores the ciphertext with the TTL and returns a 128-bit id', async () => {
    const res = await create({ ct: CT, ttl: 86400 });
    expect(res.status).toBe(201);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('access-control-allow-origin')).toBeNull();

    const { id } = await res.json();
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(store.data.get(`s:${id}`)).toEqual({ value: CT, ex: 86400 });
  });

  it.each([
    ['ttl not in the list', { ct: CT, ttl: 60 }],
    ['ttl as string', { ct: CT, ttl: '3600' }],
    ['missing ct', { ttl: 3600 }],
    ['ct not base64', { ct: `${CT}!`, ttl: 3600 }],
    ['ct not age', { ct: 'aGVsbG8gd29ybGQ=', ttl: 3600 }],
    ['not JSON', '{nope'],
    ['JSON null', 'null'],
  ])('rejects %s with 400', async (_, body) => {
    expect((await create(body)).status).toBe(400);
    expect(store.data.size).toBe(0);
  });

  it('rejects a body over 64 KB with 413', async () => {
    const ct = CT.padEnd(MAX_BODY_BYTES, 'A');
    expect((await create({ ct, ttl: 3600 })).status).toBe(413);
  });

  it('rejects a non-JSON content type with 415', async () => {
    expect((await create({ ct: CT, ttl: 3600 }, { 'Content-Type': 'text/plain' })).status).toBe(415);
  });

  it('rejects other methods with 405', async () => {
    const res = await api.create(new Request('https://secret.example/api/send'), { ip: IP });
    expect(res.status).toBe(405);
  });

  it('rate limits by a salted hash of the IP', async () => {
    expect((await create({ ct: CT, ttl: 3600 })).status).toBe(201);
    expect((await create({ ct: CT, ttl: 3600 })).status).toBe(201);
    expect((await create({ ct: CT, ttl: 3600 })).status).toBe(429);

    const [key] = createLimiter.keys.keys();
    expect(key).not.toContain(IP);
    expect(key).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('never overwrites an existing id', async () => {
    const realSet = store.set;
    let calls = 0;
    store.set = async (...args) => (++calls === 1 ? null : realSet(...args));
    expect((await create({ ct: CT, ttl: 3600 })).status).toBe(201);
    expect(calls).toBe(2);
  });
});

describe('POST /api/send/:id/open', () => {
  it('returns the ciphertext once, then 404', async () => {
    const { id } = await (await create({ ct: CT, ttl: 3600 })).json();

    const first = await open(id);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ct: CT });

    const second = await open(id);
    expect(second.status).toBe(404);
    expect(await second.json()).toEqual({ error: 'gone' });
  });

  it('gives exactly one success for concurrent opens', async () => {
    const { id } = await (await create({ ct: CT, ttl: 3600 })).json();
    const statuses = (await Promise.all([open(id), open(id), open(id)])).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 404, 404]);
  });

  it('answers 404 for unknown and malformed ids without touching the store', async () => {
    let touched = 0;
    const getdel = store.getdel;
    store.getdel = async (key) => (touched++, getdel(key));

    expect((await open('AAAAAAAAAAAAAAAAAAAAAA')).status).toBe(404);
    expect(touched).toBe(1);
    expect((await open('../etc/passwd')).status).toBe(404);
    expect((await open('short')).status).toBe(404);
    expect(touched).toBe(1);
  });

  it('requires a JSON content type, so other sites cannot consume links', async () => {
    const { id } = await (await create({ ct: CT, ttl: 3600 })).json();
    expect((await open(id, {})).status).toBe(415);
    expect((await open(id)).status).toBe(200);
  });
});
