// Wires the one-time link handlers to Upstash. Reads UPSTASH_REDIS_REST_URL,
// UPSTASH_REDIS_REST_TOKEN and RATE_LIMIT_SALT from the environment.

import { Redis } from '@upstash/redis';
import { Ratelimit } from '@upstash/ratelimit';
import { createHandlers } from './send.mjs';

// Ciphertexts are stored as plain strings: keep them away from JSON parsing.
const store = Redis.fromEnv({ automaticDeserialization: false });
// The rate limiter relies on the client's default (deserializing) behavior.
const limiterRedis = Redis.fromEnv();

const limiter = (requests, prefix) =>
  new Ratelimit({
    redis: limiterRedis,
    limiter: Ratelimit.slidingWindow(requests, '1 h'),
    prefix,
    analytics: false,
  });

const salt = process.env.RATE_LIMIT_SALT;
if (!salt) throw new Error('RATE_LIMIT_SALT is not set');

export const handlers = createHandlers({
  store,
  createLimiter: limiter(20, 'rl:create'),
  openLimiter: limiter(60, 'rl:open'),
  salt,
});
