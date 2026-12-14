import { getStore } from '@netlify/blobs';
import type { Config } from '@netlify/functions';
import { handleTransfers, type Transfer } from '../../server/transfers-core.ts';

export default async (req: Request) => {
  // Strong consistency: an accept must see a revert written a moment before, and the other way round.
  const store = getStore({ name: 'coin-transfers', consistency: 'strong' });
  return handleTransfers(req, {
    async read(key) {
      const res = await store.getWithMetadata(key, { type: 'json' });
      return { value: (res?.data as Transfer | undefined) ?? null, etag: res?.etag ?? null };
    },
    async write(key, value, etag) {
      const { modified } = await store.setJSON(key, value, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
      return modified;
    },
  });
};

export const config: Config = {
  path: '/api/transfers',
  method: ['POST'],
  // Netlify's built-in limiter, per client IP: slows down guessing secrets.
  rateLimit: { windowSize: 60, windowLimit: 30, aggregateBy: ['ip', 'domain'] },
};
