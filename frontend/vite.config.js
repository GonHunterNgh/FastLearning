import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const chunkFileNames = (chunkInfo) => {
  if (chunkInfo.name && chunkInfo.name.includes('kokoro')) {
    return 'assets/audio-worker-[hash].js';
  }
  return 'assets/[name]-[hash].js';
};

export default defineConfig({
  base: './',
  plugins: [react()],
  worker: {
    format: 'es',
    rolldownOptions: {
      output: {
        chunkFileNames,
      },
    },
  },
  define: {
    __BUILD_ID__: JSON.stringify(Date.now().toString(36)),
    __APP_VERSION__: JSON.stringify(process.env.npm_package_version || '1.0.0'),
  },
  server: {
    host: true,
    port: 5173,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
    proxy: {
      '/api': {
        target: 'http://localhost:8000',
        changeOrigin: true,
      },
    },
  },
  preview: {
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin-allow-popups',
      'Cross-Origin-Embedder-Policy': 'credentialless',
    },
  },
  build: {
    sourcemap: false,
    minify: 'oxc',
    rolldownOptions: {
      output: {
        minify: {
          compress: {
            dropDebugger: true,
          },
        },
        codeSplitting: {
          groups: [
            { name: 'vendor-icons', test: /node_modules.*lucide-react/, priority: 50 },
            { name: 'vendor-canvas', test: /node_modules.*canvas-confetti/, priority: 40 },
            {
              name: 'vendor-react',
              test: (id) =>
                id.includes('node_modules') &&
                (id.includes('/react/') ||
                  id.includes('/react-dom/') ||
                  id.includes('/scheduler/') ||
                  id.endsWith('/react/index.js') ||
                  id.includes('react')),
              priority: 30,
            },
            { name: 'vendor-audio', test: /node_modules.*(kokoro|transformers)/, priority: 20 },
            { name: 'vendor', test: /node_modules/, priority: 10 },
            { name: 'data-vocab', test: /commonVocab/, priority: 10 },
          ],
        },
        chunkFileNames,
      },
    },
  },
});
