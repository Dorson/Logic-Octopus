import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    // Build output must work when hosted below /<repository>/ on GitHub Pages.
    base: './',
    plugins: [],
    // Never inject API secrets into browser bundles. Static Pages has no secret store.
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    build: {
      chunkSizeWarningLimit: 1500,
      rollupOptions: {
        output: {
          manualChunks: {
            'vendor-network': ['peerjs'],
          },
        },
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modifyâfile watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      headers: {
        "Cross-Origin-Opener-Policy": "same-origin",
        "Cross-Origin-Embedder-Policy": "require-corp"
      },
    },
  };
});
