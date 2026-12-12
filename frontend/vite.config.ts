import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '..', 'VITE_API_');
  const apiTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:8000';

  return {
    // Load environment variables from repository root
    envDir: '..',

    plugins: [
      react(),
      tailwindcss(),
      {
        name: 'map-sdk-build',
        apply: 'build',
        transform(code, id) {
          // The SDK has two misplaced purity hints before return statements.
          if (!id.endsWith('/@tomtom-org/maps-sdk/map/dist/map.es.js')) return;
          return code.replace(/\/\* @__PURE__ \*\/(?=\s*return\b)/g, '');
        },
        generateBundle(_, bundle) {
          // Keep Vite's 500 kB budget for all chunks except the standalone renderer and worker.
          for (const file of Object.values(bundle)) {
            if (file.type !== 'chunk' || file.code.length <= 500000) continue;
            if (
              file.facadeModuleId?.match(
                /\/maplibre-gl\/dist\/maplibre-gl(-worker)?\.mjs$/,
              )
            )
              continue;
            this.warn(file.fileName + ' exceeds 500 kB after minification.');
          }
        },
      },
    ],

    optimizeDeps: {
      exclude: ['@tomtom-org/maps-sdk'],
      include: ['@turf/turf', 'culori/fn', 'lodash-es', 'zod'],
    },

    server: {
      port: 5173,
      proxy: {
        '/api': { target: apiTarget, changeOrigin: true, ws: true },
        '/docs': { target: apiTarget, changeOrigin: true },
        '/openapi.json': { target: apiTarget, changeOrigin: true },
      },
    },

    build: {
      // MapLibre ships as a single prebuilt ES module loaded on demand.
      chunkSizeWarningLimit: 1150,
      rollupOptions: {
        output: {
          manualChunks: {
            recharts: ['recharts'],
            motion: ['motion/react'],
          },
        },
      },
    },
  };
});
