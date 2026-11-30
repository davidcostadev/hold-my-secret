import { handlers } from '../lib/upstash.mjs';

export default handlers.create;

export const config = { path: '/api/send' };
