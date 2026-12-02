import path from 'path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
const { version } = JSON.parse(
  readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'),
) as { version: string }

// https://vite.dev/config/
// Power Apps code apps are served from a sub-path and run locally on port 3000
// (matching `localAppUrl` in power.config.json), so `base` and `server` are set
// explicitly for `pac code run` / `pac code push`.
export default defineConfig({
  base: './',
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  server: {
    host: '::',
    port: 3000,
  },
  build: {
    // Power Apps code apps do not reliably serve separate binary asset files
    // from `dist/assets/` after `pac code push`. Inlining assets as base64
    // data URIs embeds them in the JS/CSS bundle so images always render in
    // the published app (logo, hero background, etc.). 4 MB covers our assets.
    assetsInlineLimit: 4 * 1024 * 1024,
    rollupOptions: {
      output: {
        // Rolldown's grouping API; the older `manualChunks` object form is not
        // accepted by Vite 8's types. Splits rarely-changing vendors out of the
        // entry chunk so a code change does not invalidate all of them.
        advancedChunks: {
          groups: [
            { name: 'react-vendor', test: /node_modules[\\/](react|react-dom|react-router)/ },
            { name: 'charts', test: /node_modules[\\/]recharts/ },
            { name: 'query', test: /node_modules[\\/]@tanstack/ },
            { name: 'motion', test: /node_modules[\\/]motion/ },
          ],
        },
      },
    },
  },
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
})
