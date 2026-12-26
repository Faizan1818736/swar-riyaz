import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import basicSsl from '@vitejs/plugin-basic-ssl'
import { defineConfig, type Plugin } from 'vite'

/**
 * Strips Vite's `?import` query from `/ort/*.mjs` requests in dev mode so
 * onnxruntime-web's dynamic WASM sidecar imports load cleanly.
 */
function stripOrtImportQueryPlugin(): Plugin {
  return {
    name: 'strip-ort-import-query',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url && /^\/ort\/[^?]+\.mjs\?import(?:&|$)/.test(req.url)) {
          req.url = req.url.replace(/([?&])import(?:&|$)/, (_m, sep: string) =>
            sep === '?' ? '?' : ''
          ).replace(/\?$/, '');
        }
        next();
      });
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss(), basicSsl(), stripOrtImportQueryPlugin()],
  worker: {
    format: 'es',
  },
  optimizeDeps: {
    exclude: ['onnxruntime-web'],
  },
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
})
