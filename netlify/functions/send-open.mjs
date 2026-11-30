import { handlers } from '../lib/upstash.mjs';

export default handlers.open;

export const config = { path: '/api/send/:id/open' };
