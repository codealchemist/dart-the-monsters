import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { ServerResponse } from 'node:http';
import { join, relative, resolve, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import type { Connect } from 'vite';
import { handleScores, memoryHallStore } from './server/scores-core.ts';
import { handleSignal, memoryStore } from './server/signal-core.ts';
import { handleSkinLab, MAX_REQUEST_BYTES } from './server/skin-lab-core.ts';
import { handleTransfers, memoryTransferStore } from './server/transfers-core.ts';

/**
 * Adapts a fetch-style handler (Request → Response) to a Connect middleware.
 * Reads at most `maxBytes` of body (counted as it arrives, so a chunked request
 * without Content-Length can't get around it), and answers 500 instead of
 * leaving the request hanging if the handler throws.
 */
function toMiddleware(handler: (req: Request) => Promise<Response>, maxBytes = 64 * 1024): Connect.NextHandleFunction {
  const reply = (res: ServerResponse, status: number, error: string) => {
    res.statusCode = status;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error }));
  };
  return async (req, res) => {
    try {
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > maxBytes) {
          reply(res, 413, 'request too large');
          req.destroy();
          return;
        }
        chunks.push(c as Buffer);
      }
      const method = req.method ?? 'GET';
      const body = method === 'GET' || method === 'HEAD' || !chunks.length ? undefined : Buffer.concat(chunks).toString('utf8');
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
      const response = await handler(new Request(`http://localhost${req.originalUrl ?? req.url}`, { method, headers, body }));
      res.statusCode = response.status;
      response.headers.forEach((v, k) => res.setHeader(k, v));
      res.end(await response.text());
    } catch (e) {
      console.error(`[api] ${req.method} ${req.originalUrl ?? req.url}: ${(e as Error).message}`);
      if (!res.headersSent) reply(res, 500, 'server error');
      else res.end();
    }
  };
}

/**
 * Serves /api/signal, /api/scores and /api/transfers from memory during `vite dev` and
 * `vite preview`, so everything works on a LAN without Netlify. Under
 * `netlify dev` the real functions (backed by Netlify Blobs) handle them.
 */
function localApi(): Plugin {
  const signals = memoryStore();
  const hall = memoryHallStore();
  const transfers = memoryTransferStore();
  const mount = (server: { middlewares: Connect.Server }) => {
    if (process.env.NETLIFY_DEV) return;
    server.middlewares.use('/api/signal', toMiddleware((req) => handleSignal(req, signals)));
    server.middlewares.use('/api/scores', toMiddleware((req) => handleScores(req, hall)));
    server.middlewares.use('/api/transfers', toMiddleware((req) => handleTransfers(req, transfers)));
  };
  return { name: 'local-api', configureServer: mount, configurePreviewServer: mount };
}

const LOOPBACK = new Set(['127.0.0.1', '::1', '::ffff:127.0.0.1']);
const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;

/**
 * Lets the Skin Lab save skins straight into src/assets/skins (dev server only,
 * never in builds or on Netlify). The dev server runs with --host, so only
 * requests from this computer are accepted: loopback address, localhost Host
 * header (blocks DNS rebinding), same-origin, and a custom header that other
 * sites can't send without a CORS preflight this server never approves.
 */
function skinLabApi(): Plugin {
  return {
    name: 'skin-lab-api',
    apply: 'serve',
    configureServer(server) {
      const root = server.config.root;
      const dirs = { skins: resolve(root, 'src/assets/skins'), art: resolve(root, 'art/skins') };
      server.middlewares.use('/__skin-lab/skins', (req, res, next) => {
        const host = req.headers.host ?? '';
        const origin = req.headers.origin;
        const local = LOOPBACK.has(req.socket.remoteAddress ?? '') && LOCAL_HOST.test(host) && (!origin || origin === `http://${host}`);
        if (local && Number(req.headers['content-length'] ?? 0) <= MAX_REQUEST_BYTES) return next();
        res.statusCode = local ? 413 : 403;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: local ? 'images too big' : 'The Skin Lab only saves from this computer: open it at http://localhost.' }));
      });
      server.middlewares.use('/__skin-lab/skins', toMiddleware((req) => handleSkinLab(req, dirs), MAX_REQUEST_BYTES));
    },
  };
}

/**
 * Social crawlers need absolute URLs for og:image / og:url. Fill %SITE_URL% in
 * index.html from Netlify's build environment (production URL, or the deploy
 * preview URL in other contexts). SITE_URL overrides both. In local dev it is
 * empty, which leaves root-relative paths.
 */
export function siteUrl(env: NodeJS.ProcessEnv = process.env): string {
  const url = env.SITE_URL || (env.CONTEXT === 'production' ? env.URL : env.DEPLOY_PRIME_URL || env.URL) || '';
  return url.replace(/\/+$/, '');
}

function siteUrlPlaceholder(): Plugin {
  return {
    name: 'site-url',
    transformIndexHtml: {
      order: 'pre',
      handler(html) {
        const url = siteUrl();
        // a canonical link is only meaningful with an absolute URL
        if (!url) html = html.replace(/^\s*<link rel="canonical"[^>]*>\n/m, '');
        return html.replaceAll('%SITE_URL%', url);
      },
    },
  };
}

/** Files that are only for link previews, not for playing offline. */
const NOT_PRECACHED = new Set(['og-image.jpg', 'sw.js', '_headers', '_redirects']);

function listFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? listFiles(join(dir, e.name)) : [join(dir, e.name)],
  );
}

/**
 * Writes dist/sw.js after the build: pwa/sw.js with the list of every built file
 * to precache, and a version hashed from their contents, so each deploy gets a
 * fresh cache and old ones are deleted.
 */
function serviceWorker(): Plugin {
  let outDir = 'dist';
  let root = process.cwd();
  return {
    name: 'service-worker',
    apply: 'build',
    configResolved(config) {
      root = config.root;
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      const template = readFileSync(resolve(root, 'pwa/sw.js'), 'utf8');
      const hash = createHash('sha256').update(template);
      const urls: string[] = [];
      for (const file of listFiles(outDir).sort()) {
        const rel = relative(outDir, file).split(sep).join('/');
        if (NOT_PRECACHED.has(rel) || rel.endsWith('.map')) continue;
        hash.update(rel).update(readFileSync(file));
        urls.push(rel === 'index.html' ? '/' : `/${rel}`);
      }
      const source = template
        .replace("'__VERSION__'", JSON.stringify(hash.digest('hex').slice(0, 12)))
        .replace('__PRECACHE__', JSON.stringify(urls, null, 2));
      writeFileSync(join(outDir, 'sw.js'), source);
    },
  };
}

export default defineConfig({
  plugins: [localApi(), skinLabApi(), siteUrlPlaceholder(), serviceWorker()],
});
