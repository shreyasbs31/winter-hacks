import react from '@vitejs/plugin-react';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Connect, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

function serveFixtureTiles(): Plugin {
  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const match = /^\/tiles\/v1\/(index|[0-9bcdefghjkmnpqrstuvwxyz]{5})\.json(?:\?|$)/.exec(
      req.url ?? '',
    );
    if (!match) return next();
    const file = new URL(`../../data/tiles/v1/${match[1]}.json`, import.meta.url);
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
  };
  return {
    name: 'kohra-fixture-tiles',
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
});
