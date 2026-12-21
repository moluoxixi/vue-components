import type { KnipConfig } from 'knip'

// Read Vite configs as source without executing imports from unbuilt workspace packages.
const playground = {
  vite: { config: [] },
  entry: ['vite.config.ts', 'src/main.ts'],
}

// LanguageModel in the public API reaches @ai-sdk/provider's json-schema declarations.
const aiSdkTypes = { ignoreDependencies: ['@types/json-schema'] }

export default {
  workspaces: {
    '.': {
      // pnpm --filter <workspace> dev invokes a package script.
      ignoreBinaries: ['dev'],
      ignoreDependencies: [
        // scripts/verify-published-packages.mjs runs these via runPnpm().
        '@arethetypeswrong/cli',
        'publint',
        // Keep the Vue compiler and renderer aligned with the workspace overrides.
        '@vue/compiler-dom',
        '@vue/server-renderer',
      ],
    },
    'playgrounds/ai-chat-component-example': playground,
    'playgrounds/components-playground': playground,
    'docs/vitepress': {
      // The Vitest config imports the built VitePress theme.
      vitest: { config: [] },
      entry: ['vitest.config.ts', '.vitepress/**/*.test.ts', 'scripts/__tests__/**/*.test.ts'],
    },
    'packages/ConfigForm/workbench': {
      entry: ['src/main.ts', 'e2e/**/*.spec.ts', 'bench/storage/*.ts'],
      // bench-storage.mjs intentionally resolves the esbuild shipped with Vite.
      ignoreDependencies: ['esbuild'],
    },
    'packages/ai-doc-assistant': {
      // The extractor reads the components package by path. Fixture projects are input data.
      ignoreDependencies: ['@moluoxixi/components'],
      ignoreIssues: { '__tests__/fixtures/**': ['unlisted'] },
    },
    'packages/ConfigForm/local': aiSdkTypes,
    'packages/i18n-tool': aiSdkTypes,
    'packages/ConfigForm/source': {
      // generated-consumer.ts links these packages into temporary generated projects.
      ignoreDependencies: [
        '@moluoxixi/config-form',
        '@moluoxixi/config-form-element',
        '@moluoxixi/config-form-headless',
        'ant-design-vue',
        'element-plus',
        'vue-router',
      ],
    },
    // UI peers are provided by the host and externalized by the plugin builds.
    'packages/ConfigForm/plugin-antd-vue': { ignoreDependencies: ['ant-design-vue'] },
    'packages/ConfigForm/plugin-element-plus': { ignoreDependencies: ['element-plus'] },
    'packages/vite-config': {
      entry: ['test/fixtures/real-*/src/main.{ts,tsx}'],
      paths: { '@/*': ['test/fixtures/real-app/src/*'] },
      // Optional peers loaded by name or supplied by the addon test matrix.
      ignoreDependencies: ['autoprefixer', 'vite-ssg', 'vite-ssg-sitemap'],
    },
  },
} satisfies KnipConfig
