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
    include: ['tests/unit/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: [
        'src/calculations/**/*.ts',
        'src/trades/{risk,legs,assignment,positions,wheel}.ts'
      ],
      thresholds: { lines: 90, branches: 90, perFile: true },
      reporter: ['text', 'html']
    }
  }
})
