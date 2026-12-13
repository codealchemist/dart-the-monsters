import { getStore } from '@netlify/blobs';
import type { Config } from '@netlify/functions';
import type { HallEntry } from '../../shared/hall-of-fame.ts';
import { handleScores } from '../../server/scores-core.ts';

const KEY = 'top100';

export default async (req: Request) => {
  const store = getStore({ name: 'hall-of-fame', consistency: 'strong' });
  return handleScores(req, {
    async read() {
      const res = await store.getWithMetadata(KEY, { type: 'json' });
      return { list: (res?.data as HallEntry[] | undefined) ?? [], etag: res?.etag ?? null };
    },
    async write(list, etag) {
      const { modified } = await store.setJSON(KEY, list, etag ? { onlyIfMatch: etag } : { onlyIfNew: true });
      return modified;
    },
  });
};

export const config: Config = {
  path: '/api/scores',
  method: ['GET', 'POST'],
  // Netlify's built-in limiter, per client IP, so we never store addresses ourselves.
  rateLimit: { windowSize: 60, windowLimit: 20, aggregateBy: ['ip', 'domain'] },
};
