import { insertEntry, validateSubmission, type HallEntry } from '../shared/hall-of-fame.ts';

/**
 * Hall of fame handler, independent of where it runs. The whole board is one
 * small JSON blob; writes are conditional on its ETag so two players finishing
 * at the same moment can't overwrite each other's scores.
 */
export interface HallStore {
  read(): Promise<{ list: HallEntry[]; etag: string | null }>;
  /** Writes only if the blob is unchanged since `etag` was read (null: only if it doesn't exist yet). */
  write(list: HallEntry[], etag: string | null): Promise<boolean>;
}

const MAX_BODY = 2 * 1024;
const RETRIES = 5;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });

/** Never trust what's stored either: drop anything malformed. */
function sanitize(list: unknown): HallEntry[] {
  if (!Array.isArray(list)) return [];
  return list.filter(
    (e): e is HallEntry =>
      !!e &&
      typeof e === 'object' &&
      typeof (e as HallEntry).name === 'string' &&
      Number.isInteger((e as HallEntry).score) &&
      Number.isInteger((e as HallEntry).wave) &&
      typeof (e as HallEntry).at === 'number',
  );
}

export async function handleScores(req: Request, store: HallStore, now = Date.now()): Promise<Response> {
  if (req.method === 'GET') {
    const { list } = await store.read();
    return json(200, { entries: sanitize(list) });
  }

  if (req.method !== 'POST') return json(405, { error: 'Method not allowed.' });

  const type = req.headers.get('content-type') ?? '';
  if (!type.includes('application/json')) return json(415, { error: 'Send JSON.' });
  const text = await req.text();
  if (text.length > MAX_BODY) return json(413, { error: 'Request too large.' });
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    return json(400, { error: 'Invalid JSON.' });
  }
  const result = validateSubmission(body);
  if (!result.ok) return json(422, { error: result.error });

  const entry: HallEntry = { ...result.entry, at: now };
  for (let attempt = 0; attempt < RETRIES; attempt++) {
    const { list, etag } = await store.read();
    const { list: next, rank, best } = insertEntry(sanitize(list), entry);
    if (rank === null) return json(200, { rank: null, best, entries: next });
    if (await store.write(next, etag)) return json(201, { rank, entries: next });
  }
  return json(503, { error: 'The hall of fame is busy. Try again.' });
}

/** In-memory store for local development and tests. */
export function memoryHallStore(): HallStore {
  let data: HallEntry[] | null = null;
  let version = 0;
  return {
    read: async () => ({ list: data ? structuredClone(data) : [], etag: data ? String(version) : null }),
    write: async (list, etag) => {
      if ((data === null) !== (etag === null) || (etag !== null && etag !== String(version))) return false;
      data = structuredClone(list);
      version++;
      return true;
    },
  };
}
