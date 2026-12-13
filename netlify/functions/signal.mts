import { getStore } from '@netlify/blobs';
import type { Config } from '@netlify/functions';
import { handleSignal } from '../../server/signal-core.ts';

export default async (req: Request) => {
  // Strong consistency so the polling peer sees the other side's SDP immediately.
  const store = getStore({ name: 'dart-signals', consistency: 'strong' });
  return handleSignal(req, {
    get: (k) => store.get(k, { type: 'text' }),
    set: async (k, v) => {
      await store.set(k, v);
    },
    delete: (k) => store.delete(k),
  });
};

export const config: Config = { path: '/api/signal' };
