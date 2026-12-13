import { defineConfig, type Plugin } from 'vite';
import { handleSignal, memoryStore } from './server/signal-core.ts';

/**
 * Serves /api/signal from memory during `vite dev`, so multiplayer can be
 * tested on a LAN without Netlify. Under `netlify dev` the real function
 * (backed by Netlify Blobs) handles the route instead.
 */
function devSignaling(): Plugin {
  const store = memoryStore();
  return {
    name: 'dev-signaling',
    apply: 'serve',
    configureServer(server) {
      if (process.env.NETLIFY_DEV) return;
      server.middlewares.use('/api/signal', async (req, res) => {
        const chunks: Buffer[] = [];
        for await (const c of req) chunks.push(c as Buffer);
        const body = chunks.length ? Buffer.concat(chunks).toString('utf8') : undefined;
        const url = `http://localhost${req.originalUrl ?? req.url}`;
        const method = req.method ?? 'GET';
        const response = await handleSignal(
          new Request(url, { method, body: method === 'GET' || method === 'HEAD' ? undefined : body }),
          store,
        );
        res.statusCode = response.status;
        response.headers.forEach((v, k) => res.setHeader(k, v));
        res.end(await response.text());
      });
    },
  };
}

export default defineConfig({
  plugins: [devSignaling()],
});
