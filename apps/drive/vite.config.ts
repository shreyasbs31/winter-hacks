import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Connect, type Plugin, type ViteDevServer } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import demoStage from '../../stages/demo.json';
import devStage from '../../stages/dev.json';
import localStage from '../../stages/local.json';
import sbxMuhirStage from '../../stages/sbx-muhir.json';
import sbxShreyasStage from '../../stages/sbx-shreyas.json';

interface LocalTileResult {
  readonly status: number;
  readonly body: string;
}

function isLocalTileResult(value: unknown): value is LocalTileResult {
  return (
    typeof value === 'object' &&
    value !== null &&
    'status' in value &&
    'body' in value &&
    typeof value.status === 'number' &&
    typeof value.body === 'string'
  );
}

function isTileLoader(
  value: unknown,
): value is (name: string, tilesDir: string) => Promise<unknown> {
  return typeof value === 'function';
}

async function compileLocalTile(
  server: ViteDevServer,
  serveLocal: string,
  name: string,
  tilesDir: string,
): Promise<LocalTileResult> {
  const loaded: unknown = await server.ssrLoadModule(serveLocal);
  if (typeof loaded !== 'object' || loaded === null || !('readOrCompileLocalTile' in loaded)) {
    return { status: 502, body: '' };
  }
  const load: unknown = loaded.readOrCompileLocalTile;
  if (!isTileLoader(load)) return { status: 502, body: '' };
  const result: unknown = await load(name, tilesDir);
  return isLocalTileResult(result) ? result : { status: 502, body: '' };
}

function serveExistingTile(name: string, res: Parameters<Connect.NextHandleFunction>[1]): void {
  const file = new URL(`../../data/tiles/v1/${name}.json`, import.meta.url);
  void readFile(file).then(
    (data) => {
      res.setHeader('Content-Type', 'application/json');
      res.end(data);
    },
    () => {
      res.statusCode = 404;
      res.end();
    },
  );
}

function serveFixtureTiles(): Plugin {
  const tilesDir = fileURLToPath(new URL('../../data/tiles/v1', import.meta.url));
  const serveLocal = fileURLToPath(
    new URL('../../packages/tiles-builder/src/serve-local.ts', import.meta.url),
  );
  const middlewareFor = (server: ViteDevServer | null): Connect.NextHandleFunction => {
    return (req, res, next) => {
      const match = /^\/tiles\/v1\/(index|[0-9bcdefghjkmnpqrstuvwxyz]{5})\.json(?:\?|$)/.exec(
        req.url ?? '',
      );
      if (!match) return next();
      const name = match[1];
      if (!name) return next();
      const compile = server !== null && !/[?&]compile=0(?:&|$)/.test(req.url ?? '');
      if (!compile) {
        serveExistingTile(name, res);
        return;
      }
      void compileLocalTile(server, serveLocal, name, tilesDir).then(
        (result) => {
          res.statusCode = result.status;
          if (result.status === 200) {
            res.setHeader('Content-Type', 'application/json');
            res.end(result.body);
            return;
          }
          res.end();
        },
        () => {
          res.statusCode = 502;
          res.end();
        },
      );
    };
  };
  return {
    name: 'kohra-fixture-tiles',
    configureServer(server) {
      server.middlewares.use(middlewareFor(server));
    },
    configurePreviewServer(server) {
      server.middlewares.use(middlewareFor(null));
    },
  };
}

function stageFile():
  | typeof localStage
  | typeof devStage
  | typeof demoStage
  | typeof sbxMuhirStage
  | typeof sbxShreyasStage {
  const name = process.env['VITE_KOHRA_STAGE'] ?? 'local';
  if (name === 'dev') return devStage;
  if (name === 'demo') return demoStage;
  if (name === 'sbx-muhir') return sbxMuhirStage;
  if (name === 'sbx-shreyas') return sbxShreyasStage;
  return localStage;
}

function hostname(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  return value.replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

/** TD 12.6: `/api` goes to the stage APIs. Visibility and time stay on their own host. */
function proxyStageApis(): Plugin {
  const stage = stageFile();
  const visibility = hostname(stage.visibilityApiDomain);
  const incident = hostname(stage.incidentApiDomain);
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const url = req.url ?? '';
    if (!url.startsWith('/api/')) return next();
    const path = url.split('?')[0] ?? '';
    const host =
      visibility && (path === '/api/v1/time' || path.startsWith('/api/v1/visibility'))
        ? visibility
        : incident && path.startsWith('/api/v1/')
          ? incident
          : null;
    if (!host) return next();
    const method = req.method ?? 'GET';
    void fetch(`https://${host}${url}`, {
      method,
      headers: { accept: typeof req.headers.accept === 'string' ? req.headers.accept : '*/*' },
    }).then(
      async (upstream) => {
        res.statusCode = upstream.status;
        const type = upstream.headers.get('content-type');
        if (type) res.setHeader('Content-Type', type);
        const cache = upstream.headers.get('cache-control');
        if (cache) res.setHeader('Cache-Control', cache);
        res.end(Buffer.from(await upstream.arrayBuffer()));
      },
      () => {
        res.statusCode = 502;
        res.end();
      },
    );
  };
  return {
    name: 'kohra-stage-api-proxy',
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}

export default defineConfig({
  plugins: [
    react(),
    serveFixtureTiles(),
    proxyStageApis(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'KOHRA',
        short_name: 'KOHRA',
        theme_color: '#0b0e1f',
        background_color: '#0b0e1f',
        display: 'standalone',
        icons: [
          { src: '/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icon-512.png', sizes: '512x512', type: 'image/png' },
        ],
      },
      includeAssets: ['icon-192.png', 'icon-512.png', 'wake.mp4'],
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,png,mp4,mp3,wav,json}'],
        navigateFallbackDenylist: [/^\/console/, /^\/tiles/, /^\/api/],
        runtimeCaching: [
          {
            urlPattern: /\/tiles\/v1\/(?:index|[0-9bcdefghjkmnpqrstuvwxyz]{5})\.json$/,
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'kohra-tiles',
              expiration: {
                maxEntries: 200,
                maxAgeSeconds: 7 * 24 * 60 * 60,
              },
            },
          },
        ],
      },
    }),
  ],
  server: {
    allowedHosts: ['.trycloudflare.com'],
    fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] },
    proxy: {
      '/mqtt': {
        target: 'ws://localhost:9001',
        ws: true,
        changeOrigin: true,
      },
    },
  },
  preview: {
    proxy: {
      '/mqtt': {
        target: 'ws://localhost:9001',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
