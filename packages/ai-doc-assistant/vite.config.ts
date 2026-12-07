import type { UserConfig } from 'vite'
import { resolve } from 'node:path'
import dts from 'unplugin-dts/vite'
import { defineConfig } from 'vite'

const config = {
  plugins: [
    dts({
      exclude: ['**/*.test.ts', '**/*.spec.ts', '__tests__/**'],
      compilerOptions: { composite: false, incremental: false, tsBuildInfoFile: undefined },
      tsconfigPath: resolve(import.meta.dirname, 'tsconfig.app.json'),
    }),
  ],
  test: {
    environment: 'node',
    include: ['__tests__/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.ts'],
      thresholds: {
        statements: 80,
        branches: 80,
        functions: 80,
        lines: 80,
      },
    },
  },
  build: {
    lib: {
      entry: {
        'index': resolve(import.meta.dirname, 'index.ts'),
        'api-contract': resolve(import.meta.dirname, 'src/api-contract.ts'),
        'documentation': resolve(import.meta.dirname, 'src/shared/documentation/index.ts'),
        'cli': resolve(import.meta.dirname, 'cli.ts'),
        'mcp': resolve(import.meta.dirname, 'src/mcp/index.ts'),
      },
      formats: ['es'],
      fileName: (_, entryName) => `${entryName}.js`,
    },
    rollupOptions: {
      external: [/^node:/, /^@modelcontextprotocol\//, /^@vue\//, /^vue-component-meta(?:\/|$)/, 'markdown-it', 'markdown-it-container', 'typescript', 'zod'],
    },
  },
} satisfies UserConfig & { test: Record<string, unknown> }

export default defineConfig(config)
