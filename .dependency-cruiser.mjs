/** @type {import('dependency-cruiser').IConfiguration} */
export default {
  forbidden: [
    {
      name: 'no-runtime-cycles',
      severity: 'error',
      from: {},
      to: { circular: true, viaOnly: { dependencyTypesNot: ['type-only'] } },
    },
    {
      name: 'no-undeclared-dependencies',
      severity: 'error',
      from: {},
      to: { dependencyTypes: ['npm-no-pkg'] },
    },
    {
      name: 'no-unresolved-imports',
      severity: 'error',
      from: {},
      to: {
        couldNotResolve: true,
        pathNot: [
          // The router plugin exposes this subpath only under the types condition.
          '^unplugin-vue-router/types$',
          // Vite synthesizes these modules when loading the documentation site.
          '^virtual:moluoxixi-(repository-metadata-snapshot|element-plus-docs-consumer-styles)$',
          // Only these package exports require dist files on a clean checkout.
          '^@moluoxixi/(ai-chat/style\\.css|components/styles|rich-text-editor/styles|utils/node)$',
        ],
      },
    },
  ],
  options: {
    doNotFollow: { path: '(^|/)node_modules/' },
    exclude: {
      path: [
        '^(packages|playgrounds|docs)/.*/(dist|coverage|out|\\.turbo|\\.cache|\\.generated|\\.vitepress/cache)(/|$)',
        '(^|/)(__tests__|__mocks__|__e2e__|tests?|test-results|fixtures|e2e|bench|playwright-report|scripts)(/|$)',
        '^packages/vitepress-theme-element-plus/src/upstream/',
        '\\.(test|spec|config|d)\\.[cm]?[jt]sx?$',
      ],
    },
    // Preserve explicit type-only edges in TypeScript and Vue scripts.
    parser: 'tsc',
    tsConfig: { fileName: 'packages/ConfigForm/designer/tsconfig.app.json' },
    enhancedResolveOptions: {
      exportsFields: ['exports'],
      conditionNames: ['source', 'import', 'node', 'default'],
      mainFields: ['module', 'main'],
    },
  },
}
