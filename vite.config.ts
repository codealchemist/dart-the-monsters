import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import type { Connect } from 'vite';
import { handleScores, memoryHallStore } from './server/scores-core.ts';
import { handleSignal, memoryStore } from './server/signal-core.ts';
import { listSkins, MAX_REQUEST_BYTES, saveSkin } from './server/skin-lab-core.ts';

/** Adapts a fetch-style handler (Request → Response) to a Connect middleware. */
function toMiddleware(handler: (req: Request) => Promise<Response>): Connect.NextHandleFunction {
  return async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const method = req.method ?? 'GET';
    const body = method === 'GET' || method === 'HEAD' || !chunks.length ? undefined : Buffer.concat(chunks).toString('utf8');
    const headers = new Headers();
    for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
    const response = await handler(new Request(`http://localhost${req.originalUrl ?? req.url}`, { method, headers, body }));
    res.statusCode = response.status;
    response.headers.forEach((v, k) => res.setHeader(k, v));
    res.end(await response.text());
  };
}

/**
 * Serves /api/signal and /api/scores from memory during `vite dev` and
 * `vite preview`, so everything works on a LAN without Netlify. Under
 * `netlify dev` the real functions (backed by Netlify Blobs) handle them.
 */
function localApi(): Plugin {
  const signals = memoryStore();
  const hall = memoryHallStore();
  const mount = (server: { middlewares: Connect.Server }) => {
    if (process.env.NETLIFY_DEV) return;
    server.middlewares.use('/api/signal', toMiddleware((req) => handleSignal(req, signals)));
    server.middlewares.use('/api/scores', toMiddleware((req) => handleScores(req, hall)));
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
      server.middlewares.use('/__skin-lab/skins', async (req, res) => {
        const send = (status: number, body: unknown) => {
          res.statusCode = status;
          res.setHeader('Content-Type', 'application/json');
          res.setHeader('Cache-Control', 'no-store');
          res.end(JSON.stringify(body));
        };
        const host = req.headers.host ?? '';
        const origin = req.headers.origin;
        if (!LOOPBACK.has(req.socket.remoteAddress ?? '') || !LOCAL_HOST.test(host) || (origin && origin !== `http://${host}`))
          return send(403, { error: 'The Skin Lab only saves from this computer: open it at http://localhost.' });
        if (req.method === 'GET') return send(200, listSkins(dirs));
        if (req.method !== 'POST') return send(405, { error: 'method not allowed' });
        if (req.headers['x-skin-lab'] !== '1' || !req.headers['content-type']?.startsWith('application/json'))
          return send(400, { error: 'bad request' });
        const chunks: Buffer[] = [];
        let size = 0;
        for await (const c of req) {
          size += (c as Buffer).length;
          if (size > MAX_REQUEST_BYTES) return send(413, { error: 'images too big' });
          chunks.push(c as Buffer);
        }
        let payload: unknown;
        try {
          payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        } catch {
          return send(400, { error: 'invalid JSON' });
        }
        try {
          const r = saveSkin(dirs, payload);
          send(r.status, r.body);
        } catch (e) {
          server.config.logger.error(`[skin-lab] ${(e as Error).message}`);
          send(500, { error: 'could not write the files' });
        }
      });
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
const NOT_PRECACHED = new Set(['og-image.png', 'sw.js', '_headers', '_redirects']);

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
