import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.join(__dirname, '..');
const gsmVitePortFile = path.join(projectRoot, '.gsm-vite-port');

function gsmWriteDevPort() {
  return {
    name: 'gsm-write-dev-port',
    configureServer(server) {
      try {
        fs.unlinkSync(gsmVitePortFile);
      } catch {
        /* absent */
      }

      const onListen = () => {
        const addr = server.httpServer?.address();
        const port =
          typeof addr === 'object' && addr && addr.port != null ? addr.port : null;
        if (port != null) {
          try {
            fs.writeFileSync(gsmVitePortFile, String(port));
          } catch (e) {
            console.warn('[gsm] impossible d’écrire .gsm-vite-port:', e.message);
          }
        }
      };

      server.httpServer?.once('listening', onListen);

      return () => {
        try {
          fs.unlinkSync(gsmVitePortFile);
        } catch {
          /* ignore */
        }
      };
    },
  };
}

export default defineConfig({
  plugins: [react(), gsmWriteDevPort()],
  root: __dirname,
  base: '/',
  build: {
    outDir: path.join(__dirname, 'dist'),
    emptyOutDir: true,
  },
  server: {
    host: process.env.GSM_WEB === '1' ? true : '127.0.0.1',
    allowedHosts: true,
    port: Number(process.env.GSM_VITE_PORT || 5174),
    strictPort: false,
    proxy: {
      '/api': {
        target: `http://127.0.0.1:${Number(process.env.GSM_API_PORT || 6828)}`,
        changeOrigin: true,
      },
    },
  },
});
