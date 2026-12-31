import { defineConfig } from 'vite';
import { offlineManifest } from './tools/offline/plugin.ts';
import solidPlugin from 'vite-plugin-solid';
import { resolve } from 'path';
import { readFileSync } from 'fs';
import viteCompression from 'vite-plugin-compression';

// (buildTimePlugin removed — logo is static HTML)

const pkg = JSON.parse(readFileSync(resolve(__dirname, 'package.json'), 'utf-8'));

// The all-machines pack is UTF-8 text so it can use HTTP compression too.
const compressible = /\.(js|mjs|json|css|html|txt)$/i;

/// <reference types="vitest/config" />

export default defineConfig(({ mode }) => ({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [
    solidPlugin(),
    ...(mode === 'production' ? [
      offlineManifest(),
      viteCompression({ filter: compressible, algorithm: 'gzip', threshold: 1024 }),
      viteCompression({ filter: compressible, algorithm: 'brotliCompress', threshold: 1024, ext: '.br' }),
    ] : []),
  ],
  resolve: {
    alias: {
      '@': resolve(__dirname, 'src'),
    },
  },
  server: {
    // With HMR off, changes require a manual refresh. Machines that support
    // saveRefreshState take a synchronous snapshot on beforeunload.
    hmr: false,
    headers: {
      // Required for SharedArrayBuffer (AudioWorklet ring buffer)
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    pool: 'threads',
    environment: 'node',
    // Vite leaks file handles on shutdown (~3 per source file imported, no
    // stack traces — internal to Vite's transform pipeline, not our code).
    // forceExit kills the process after teardownTimeout; 500 ms is long
    // enough for clean shutdowns to win, short enough that the leaked-handle
    // case doesn't stall the run by 10 s.
    forceExit: true,
    teardownTimeout: 500,
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html'],
      include: ['src/**/*.ts'],
      exclude: ['src/**/*.d.ts', 'src/display/renderer.ts'],
    },
  },
  build: {
    target: 'es2020',
    rollupOptions: {
      output: {
        // Keep frequently shared board helpers together. Pulling in their
        // dependencies here would also split the eager Spectrum entry.
        onlyExplicitManualChunks: true,
        manualChunks(id) {
          if (/\/src\/machines\/shared\/(native-state|state-io|single-rom-service|analog-stick|console-probe|wd-disk-probe|motor-cassette)\.ts$/.test(id)
            || /\/src\/debug\/(memory-mapped-trace|chips\/format)\.ts$/.test(id)
            || /\/src\/media\/tape\/(tape-block-state|wav-writer)\.ts$/.test(id)) return 'machine-services';
        },
      },
    },
    assetsInlineLimit: 4096,
    sourcemap: false,
  },
}));
