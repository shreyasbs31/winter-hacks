import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

/** Dev-only page for the S-05 browser checks. 5173 is the drive app's port (TD 12.6). */
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  server: {
    port: 5174,
    strictPort: true,
    host: '127.0.0.1',
    allowedHosts: ['.trycloudflare.com'],
  },
});
