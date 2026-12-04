import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { pwaOptions } from './pwa-manifest';

/** Local sync server (see `server/src/http.ts`, `DEFAULT_PORT`). */
const SYNC_SERVER = 'http://localhost:8787';

export default defineConfig({
  plugins: [react(), VitePWA(pwaOptions)],
  server: {
    proxy: { '/api': SYNC_SERVER },
  },
  preview: {
    proxy: { '/api': SYNC_SERVER },
  },
});
