import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import {
  defineConfig,
  type Connect,
  type Plugin,
  type ProxyOptions,
  type ViteDevServer,
} from 'vite';
import localStage from '../../stages/local.json';
import devStage from '../../stages/dev.json';
import demoStage from '../../stages/demo.json';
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

function incidentApiDomain(): string | null {
  const raw: unknown = stageFile().incidentApiDomain;
  return typeof raw === 'string' && raw.length > 0 ? raw : null;
}

function apiProxy(): Record<string, ProxyOptions> | undefined {
  const domain = incidentApiDomain();
  if (domain === null) return undefined;
  return {
    '/api': {
      target: `https://${domain}`,
      changeOrigin: true,
    },
  };
}

export default defineConfig({
  base: '/console/',
  plugins: [react(), serveFixtureTiles()],
  server: {
    port: 5174,
    allowedHosts: ['.trycloudflare.com'],
    fs: { allow: [fileURLToPath(new URL('../../', import.meta.url))] },
    proxy: {
      '/mqtt': {
        target: 'ws://localhost:9001',
        ws: true,
        changeOrigin: true,
      },
      ...apiProxy(),
    },
  },
  preview: {
    port: 4174,
  },
});
