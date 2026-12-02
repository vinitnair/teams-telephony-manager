import path from 'path'
import { defineConfig } from 'vitest/config'

// Kept separate from vite.config.ts: vitest ships its own Vite types, which
// clash with @vitejs/plugin-react when both share one config object.
export default defineConfig({
  resolve: {
    alias: {
      '@': path.resolve(__dirname, 'src'),
    },
  },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
