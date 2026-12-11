import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv } from 'vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '..', 'VITE_API_');
  const apiTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:8000';

  return {
    // Load environment variables from repository root
    envDir: '..',

    plugins: [react(), tailwindcss()],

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
