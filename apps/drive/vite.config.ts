import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'KOHRA',
        short_name: 'KOHRA',
        theme_color: '#111111',
        background_color: '#111111',
        display: 'standalone',
      },
    }),
  ],
  server: {
    allowedHosts: ['.trycloudflare.com'],
    proxy: {
      '/mqtt': {
        target: 'ws://localhost:9001',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
