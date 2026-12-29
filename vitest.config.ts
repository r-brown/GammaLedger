import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

const src = (path: string) => fileURLToPath(new URL(`./src/${path}`, import.meta.url))

export default defineConfig({
  define: { __APP_VERSION__: JSON.stringify('test') },
  resolve: {
    alias: {
      '@core': src('core'),
      '@trades': src('trades'),
      '@calculations': src('calculations'),
      '@ui': src('ui'),
      '@utils': src('utils'),
      '@types-gl': src('types')
    }
  },
  test: {
    // The random-data tests need more than the default 5 s on a busy machine.
    testTimeout: 30_000,
    include: ['tests/unit/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'src/{calculations,community,imports,database,core,utils}/**/*.ts',
        'src/trades/{dividends,dividend-paste,dividend-rows,leg-events,risk,legs,leg-summary,lifecycle,enrich,assignment,positions,wheel}.ts'
      ],
      exclude: ['src/core/sample-data.ts'],
      thresholds: { lines: 90, branches: 90, perFile: true },
      reporter: ['text', 'html']
    }
  }
})
