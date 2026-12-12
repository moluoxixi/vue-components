import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  browserJavaScriptEntrypointAllowlist,
  browserJavaScriptEntrypointExclusions,
  checkCliHelp,
  createBrowserBuildArgs,
  createBrowserConsumerBatches,
  createBrowserReplContractStubSource,
  createBrowserSmokeSource,
  createBrowserViteConfigSource,
  createNodeSmokeSource,
  createPackedConsumerManifest,
  createPnpmInvocation,
  createTypeSmokeSource,
  getBrowserConsumerSpecifiers,
  getNodeRuntimeSpecifiers,
  getPackedBrowserApplications,
  getPnpmCommandName,
  getPublicSpecifier,
  getStylesheetEntrypoints,
  getTypedJavaScriptEntrypoints,
  nodeJavaScriptRuntimeEntrypointAllowlist,
} from '../published-package-verifier.mjs'
import { checkRegistryLock, getRegistryTargets, registryEnvironment } from '../registry-package-verifier.mjs'

describe('published package verifier helpers', () => {
  it('maps root and subpath exports to public specifiers', () => {
    expect(getPublicSpecifier('@scope/example', '.')).toBe('@scope/example')
    expect(getPublicSpecifier('@scope/example', './feature')).toBe('@scope/example/feature')
  })

  it('discovers typed JavaScript exports only', () => {
    expect(getTypedJavaScriptEntrypoints({
      exports: {
        '.': { import: './dist/index.js', types: './dist/index.d.ts' },
        './missing-import': { types: './dist/missing.d.ts' },
        './missing-types': { import: './dist/missing.js' },
        './styles': { import: './dist/styles.css', types: './dist/styles.d.ts' },
      },
    })).toEqual(['.'])
    expect(getTypedJavaScriptEntrypoints({})).toEqual([])
    expect(getTypedJavaScriptEntrypoints({ exports: './dist/index.js' })).toEqual([])
  })

  it('discovers object and string stylesheet exports without wildcard imports', () => {
    expect(getStylesheetEntrypoints({
      exports: {
        './repl.css': './src/repl/styles.css',
        './styles': { import: './dist/styles.css' },
        './themes/*': './dist/themes/*.css',
        './feature': { import: './dist/feature.js' },
      },
    })).toEqual(['./repl.css', './styles'])
    expect(getStylesheetEntrypoints({ exports: null })).toEqual([])
  })

  it('selects explicit browser-capable JavaScript and stylesheet entries', () => {
    const manifests = [
      {
        name: '@scope/components',
        exports: {
          '.': { import: './dist/index.js', types: './dist/index.d.ts' },
          './Table': { import: './dist/Table.js', types: './dist/Table.d.ts' },
          './styles': { import: './dist/styles.css' },
        },
      },
    ]

    expect(getBrowserConsumerSpecifiers(
      manifests,
      { '@scope/components': ['.', './Table'] },
      { '@scope/components': ['./styles'] },
    )).toEqual({
      javaScript: ['@scope/components', '@scope/components/Table'],
      stylesheets: ['@scope/components/styles'],
    })
  })

  it('keeps component browser entries explicit', () => {
    expect(browserJavaScriptEntrypointAllowlist['@moluoxixi/ai-doc-assistant'])
      .toEqual(['./api-contract'])
    expect(browserJavaScriptEntrypointExclusions['@moluoxixi/ai-doc-assistant'])
      .toEqual(['.', './documentation', './mcp'])
    expect(browserJavaScriptEntrypointAllowlist['@moluoxixi/config-form-antd-vue'])
      .toEqual(['.'])
    expect(browserJavaScriptEntrypointAllowlist['@moluoxixi/config-form-element'])
      .toEqual(['.'])
    expect(browserJavaScriptEntrypointAllowlist['@moluoxixi/i18n-tool'])
      .toEqual(['./protocol'])
    expect(browserJavaScriptEntrypointExclusions['@moluoxixi/i18n-tool'])
      .toEqual(['.', './config', './core', './server'])
    expect(browserJavaScriptEntrypointAllowlist['@moluoxixi/open-in-editor']).toEqual(['./preferences'])
    expect(browserJavaScriptEntrypointExclusions['@moluoxixi/open-in-editor']).toEqual(['.'])
    expect(browserJavaScriptEntrypointAllowlist['@moluoxixi/components']).toEqual([
      '.',
      './auto-loaders',
      './playground-manifest',
      './ConfigTable',
      './CopyText',
      './DateRangePicker',
      './EnterNextContainer',
      './HeadlessCopyText',
      './HeadlessTable',
      './PopoverTableSelect',
      './RequestCascader',
      './RequestSelectV2',
      './RequestTreeSelect',
    ])
    expect(browserJavaScriptEntrypointExclusions['@moluoxixi/vitepress-theme-element-plus'])
      .toEqual(['.', './markdown', './node', './repository/node'])
    expect(getNodeRuntimeSpecifiers([
      {
        name: '@moluoxixi/ai-doc-assistant',
        exports: {
          '.': {
            import: './dist/index.js',
            types: './dist/index.d.ts',
          },
          './documentation': {
            import: './dist/documentation.js',
            types: './dist/src/shared/documentation/index.d.ts',
          },
          './mcp': {
            import: './dist/mcp.js',
            types: './dist/src/mcp/index.d.ts',
          },
        },
      },
      {
        name: '@moluoxixi/config-form-local',
        exports: {
          '.': { import: './dist/index.js', types: './dist/index.d.ts' },
          './mcp': { import: './dist/mcp.js', types: './dist/src/mcp/index.d.ts' },
        },
      },
      {
        name: '@moluoxixi/config-form-studio',
        exports: {
          '.': { import: './dist/index.js', types: './dist/index.d.ts' },
          './client': { import: './dist/client.js', types: './dist/src/client/index.d.ts' },
        },
      },
      {
        name: '@moluoxixi/i18n-tool',
        exports: {
          './config': { import: './dist/config.js', types: './dist/config.d.ts' },
          './core': { import: './dist/core.js', types: './dist/core.d.ts' },
          './server': { import: './dist/server.js', types: './dist/server.d.ts' },
        },
      },
      {
        name: '@moluoxixi/open-in-editor',
        exports: {
          '.': { import: './dist/index.js', types: './dist/index.d.ts' },
          './preferences': { import: './dist/preferences.js', types: './dist/preferences.d.ts' },
        },
      },
      {
        name: '@moluoxixi/vitepress-theme-element-plus',
        exports: {
          './node': {
            import: './dist/node.js',
            types: './dist/node.d.ts',
          },
          './repository/node': {
            import: './dist/repository-node.js',
            types: './dist/src/node/repository/index.d.ts',
          },
        },
      },
    ])).toEqual([
      '@moluoxixi/ai-doc-assistant',
      '@moluoxixi/ai-doc-assistant/documentation',
      '@moluoxixi/ai-doc-assistant/mcp',
      '@moluoxixi/config-form-local',
      '@moluoxixi/config-form-local/mcp',
      '@moluoxixi/config-form-studio',
      '@moluoxixi/config-form-studio/client',
      '@moluoxixi/i18n-tool/config',
      '@moluoxixi/i18n-tool/core',
      '@moluoxixi/i18n-tool/server',
      '@moluoxixi/open-in-editor',
      '@moluoxixi/vitepress-theme-element-plus/node',
      '@moluoxixi/vitepress-theme-element-plus/repository/node',
    ])
  })

  it('classifies the published documentation entry as Node-only and includes it in runtime smoke imports', () => {
    const manifest = JSON.parse(readFileSync(new URL('../../packages/ai-doc-assistant/package.json', import.meta.url), 'utf8'))
    expect(getBrowserConsumerSpecifiers(
      [manifest],
      { [manifest.name]: browserJavaScriptEntrypointAllowlist[manifest.name] },
      {},
    )).toEqual({ javaScript: ['@moluoxixi/ai-doc-assistant/api-contract'], stylesheets: [] })
    const entries = getNodeRuntimeSpecifiers([manifest], { [manifest.name]: nodeJavaScriptRuntimeEntrypointAllowlist[manifest.name] })
    expect(entries).toContain('@moluoxixi/ai-doc-assistant/documentation')
    expect(createNodeSmokeSource(entries, [])).toMatch(/import \* as \w+ from "@moluoxixi\/ai-doc-assistant\/documentation";/)
  })

  it('fails when the browser allowlist drifts from public exports', () => {
    expect(() => getBrowserConsumerSpecifiers(
      [{ name: '@scope/components', exports: {} }],
      { '@scope/components': ['./missing'] },
      {},
    )).toThrow('Browser smoke JavaScript entry @scope/components/missing is not exported.')
  })

  it('fails when a browser package export has not been classified', () => {
    expect(() => getBrowserConsumerSpecifiers(
      [{
        name: '@scope/components',
        exports: {
          '.': { import: './dist/index.js', types: './dist/index.d.ts' },
          './new-entry': { import: './dist/new-entry.js', types: './dist/new-entry.d.ts' },
        },
      }],
      { '@scope/components': ['.'] },
      {},
    )).toThrow('Browser smoke JavaScript entries for @scope/components are not classified: ./new-entry.')
  })

  it('generates Node, type, and browser smoke sources from discovered specifiers', () => {
    const nodeSource = createNodeSmokeSource(['@scope/root'], ['@scope/root/feature'])
    const typeSource = createTypeSmokeSource(['@scope/root', '@scope/root/feature'])
    const browserSource = createBrowserSmokeSource(
      ['@moluoxixi/components/HeadlessTable'],
      ['@moluoxixi/components/styles'],
    )

    expect(nodeSource).toContain(`from "@scope/root"`)
    expect(nodeSource).toContain(`import.meta.resolve("@scope/root/feature")`)
    expect(typeSource).toBe('import "@scope/root";\nimport "@scope/root/feature";')
    expect(browserSource).toContain(`from "@moluoxixi/components/HeadlessTable"`)
    expect(browserSource).toContain(`import "@moluoxixi/components/styles"`)
    expect(browserSource).toContain(`.join('\\n')`)
    expect(browserSource).toContain('__PACKED_BROWSER_SMOKE__')
    expect(browserSource).toContain('copyTextStyles')
    expect(browserSource).toContain('richTextStyles')
    expect(browserSource).toContain('replStyles')
  })

  it('uses the platform executable name when pnpm is resolved from PATH', () => {
    expect(getPnpmCommandName('win32')).toBe('pnpm.cmd')
    expect(getPnpmCommandName('linux')).toBe('pnpm')
  })

  it('executes pnpm through Node and rejects the unsafe Windows command shim fallback', () => {
    expect(createPnpmInvocation('win32', 'C:/node/node.exe', 'C:/node/pnpm.mjs')).toEqual({
      argsPrefix: ['C:/node/pnpm.mjs'],
      command: 'C:/node/node.exe',
    })
    expect(() => createPnpmInvocation('win32', 'C:/node/node.exe', undefined))
      .toThrow(/pnpm JavaScript CLI/u)
    expect(createPnpmInvocation('linux', '/usr/bin/node', undefined)).toEqual({
      argsPrefix: [],
      command: 'pnpm',
    })
  })

  it('declares the browser bundler in the isolated packed consumer', () => {
    expect(createPackedConsumerManifest({
      browserBundlerVersion: '^6.2.0',
      packageManager: 'pnpm@10.29.3',
      packedDependencies: { '@scope/example': 'file:/tmp/example.tgz' },
    })).toEqual({
      dependencies: { '@scope/example': 'file:/tmp/example.tgz' },
      devDependencies: { vite: '^6.2.0' },
      packageManager: 'pnpm@10.29.3',
      private: true,
      type: 'module',
    })
    expect(createBrowserBuildArgs('/tmp/consumer', '/tmp/consumer/browser')).toEqual([
      '--dir',
      '/tmp/consumer',
      'exec',
      'vite',
      'build',
      '/tmp/consumer/browser',
    ])
  })

  it('batches browser entries without losing order or stylesheet coverage', () => {
    const javaScript = Array.from({ length: 9 }, (_, index) => `@scope/example/${index}`)
    const stylesheets = ['@scope/example/styles', '@scope/theme/styles']
    const batches = createBrowserConsumerBatches({ javaScript, stylesheets }, 4)

    expect(batches.map(batch => batch.javaScript.length)).toEqual([4, 4, 1])
    expect(batches.flatMap(batch => batch.javaScript)).toEqual(javaScript)
    expect(batches.every(batch => (
      batch.stylesheets !== stylesheets
      && batch.stylesheets.join() === stylesheets.join()
    ))).toBe(true)
    expect(createBrowserConsumerBatches({
      javaScript: javaScript.slice(0, 2),
      stylesheets,
    }).map(batch => batch.javaScript.length)).toEqual([2])
  })

  it('isolates heavyweight browser entries without dropping adjacent entries', () => {
    const isolated = '@scope/example/heavy'
    const batches = createBrowserConsumerBatches({
      javaScript: ['a', 'b', isolated, 'c', 'd', 'e'],
      stylesheets: ['styles'],
    }, 4, [isolated])

    expect(batches.map(batch => batch.javaScript)).toEqual([
      ['a', 'b'],
      [isolated],
      ['c', 'd', 'e'],
    ])
    expect(batches.flatMap(batch => batch.javaScript)).toEqual(['a', 'b', isolated, 'c', 'd', 'e'])
  })

  it('supports stylesheet-only batches and rejects invalid batch sizes', () => {
    expect(createBrowserConsumerBatches({
      javaScript: [],
      stylesheets: ['@scope/example/styles'],
    })).toEqual([{
      javaScript: [],
      stylesheets: ['@scope/example/styles'],
    }])
    expect(createBrowserConsumerBatches({ javaScript: [], stylesheets: [] })).toEqual([])
    expect(() => createBrowserConsumerBatches({
      javaScript: ['@scope/example'],
      stylesheets: [],
    }, 0)).toThrow('Browser consumer batch size must be a positive integer.')
  })

  it('uses the official CodeMirror editor only for the packed REPL smoke batch', () => {
    expect(createBrowserViteConfigSource([
      '@moluoxixi/vitepress-theme-element-plus/repl',
    ])).toContain(`find: '@vue/repl/monaco-editor'`)
    expect(createBrowserViteConfigSource([
      '@moluoxixi/vitepress-theme-element-plus/repl',
    ])).toContain(`replacement: '@vue/repl/codemirror-editor'`)
    expect(createBrowserViteConfigSource([
      '@moluoxixi/vitepress-theme-element-plus/repl',
    ])).toContain(`find: /^@vue\\/repl$/`)
    expect(createBrowserReplContractStubSource()).toContain('export const Repl')
    expect(createBrowserReplContractStubSource()).toContain('export function useStore')
    const componentConfig = createBrowserViteConfigSource(['@moluoxixi/components'])
    expect(componentConfig).toContain('manualChunks: getConsumerChunkName')
    expect(componentConfig).not.toContain('replContractStub')
  })

  it('classifies i18n-tool protocol and Node-only entries', () => {
    const manifest = {
      name: '@moluoxixi/i18n-tool',
      exports: {
        '.': { import: './dist/index.js', types: './dist/index.d.ts' },
        './config': { import: './dist/config.js', types: './dist/config.d.ts' },
        './core': { import: './dist/core.js', types: './dist/core.d.ts' },
        './protocol': { import: './dist/protocol.js', types: './dist/protocol.d.ts' },
        './server': { import: './dist/server.js', types: './dist/server.d.ts' },
      },
    }

    expect(getBrowserConsumerSpecifiers([manifest], {
      '@moluoxixi/i18n-tool': ['./protocol'],
    }, {})).toEqual({
      javaScript: ['@moluoxixi/i18n-tool/protocol'],
      stylesheets: [],
    })
    expect(getNodeRuntimeSpecifiers([manifest], {
      '@moluoxixi/i18n-tool': ['./config', './core', './server'],
    })).toEqual([
      '@moluoxixi/i18n-tool/config',
      '@moluoxixi/i18n-tool/core',
      '@moluoxixi/i18n-tool/server',
    ])
  })

  it('classifies packed browser apps and their server-only fragments', () => {
    const applications = getPackedBrowserApplications([
      { name: '@moluoxixi/i18n-tool' },
    ], {
      '@moluoxixi/i18n-tool': {
        directory: 'dist/ui',
        mountPath: '/',
        readySelector: '.app-shell',
      },
    }, {
      '@moluoxixi/i18n-tool': ['absolutePath', 'apiKeyEnv'],
    })

    expect(applications).toEqual([{
      packageName: '@moluoxixi/i18n-tool',
      directory: 'dist/ui',
      mountPath: '/',
      readySelector: '.app-shell',
      forbiddenFragments: ['absolutePath', 'apiKeyEnv'],
    }])
  })
})

describe('public npm consumer', () => {
  it('pins the seven release artifacts and keeps diagnostics restricted to known packages', () => {
    const targets = getRegistryTargets()
    expect(targets.map(({ name, version }) => `${name}@${version}`)).toEqual([
      '@moluoxixi/config-form-local@0.1.5',
      '@moluoxixi/config-form-prototype-runtime@0.2.6',
      '@moluoxixi/config-form-source@0.1.6',
      '@moluoxixi/config-form-studio@0.1.5',
      '@moluoxixi/i18n-tool@1.0.2',
      '@moluoxixi/ai-chat@0.1.1',
      '@moluoxixi/ai-doc-assistant@2.0.3',
    ])
    expect(targets.flatMap(target => target.entries)).toHaveLength(22)
    expect(getRegistryTargets('i18n-tool')).toEqual([targets[4]])
    expect(() => getRegistryTargets('latest')).toThrow('Unknown registry package')
  })

  it('rejects changed versions, substituted tarballs and linked or mirrored transitive dependencies', () => {
    const targets = getRegistryTargets('ai-chat')
    const [{ name, version, integrity }] = targets
    const key = `node_modules/${name}`
    const entry = { version, integrity, resolved: 'https://registry.npmjs.org/@moluoxixi/ai-chat/-/ai-chat-0.1.1.tgz' }
    expect(() => checkRegistryLock({ [key]: entry }, targets)).not.toThrow()
    for (const invalid of [{ version: '0.1.2' }, { integrity: 'sha512-incorrect' }])
      expect(() => checkRegistryLock({ [key]: { ...entry, ...invalid } }, targets)).toThrow('Wrong version or SHA-512')
    for (const resolved of ['file:../package', 'https://registry.npmjs.org.example.com/evil.tgz']) {
      expect(() => checkRegistryLock({
        [key]: entry,
        'node_modules/other': { ...entry, resolved },
      }, targets)).toThrow('Non-registry')
    }
  })

  it('does not inherit registry overrides, injected modules or tokens', () => {
    const env = registryEnvironment('/tmp/consumer', {
      NODE_PATH: '/workspace/node_modules',
      NODE_OPTIONS: '--require local.cjs',
      NPM_TOKEN: 'not-real',
      npm_config_registry: 'https://mirror.example.com/',
      npm_config_userconfig: '/other/.npmrc',
      PATH: '/bin',
    })
    expect(env.npm_config_registry).toBe('https://registry.npmjs.org/')
    expect(env.npm_config_userconfig).not.toBe('/other/.npmrc')
    expect(env.npm_config_ignore_scripts).toBe('true')
    expect(env).not.toHaveProperty('NODE_PATH')
    expect(env).not.toHaveProperty('NODE_OPTIONS')
    expect(env).not.toHaveProperty('NPM_TOKEN')
  })

  it('does not mistake an exit code of zero or a command echo for CLI usage', () => {
    expect(() => checkCliHelp('i18n-tool', '')).toThrow('without expected usage')
    expect(() => checkCliHelp('i18n-tool', '> i18n-tool --help')).toThrow('without expected usage')
    expect(() => checkCliHelp('i18n-tool', 'Usage: i18n-tool [options]')).not.toThrow()
  })

  it('checks only the styles of the selected browser consumer', () => {
    const source = createBrowserSmokeSource([], ['@moluoxixi/ai-chat/style.css'], ['.ai-chat-workspace'])
    expect(source).toContain('stylesheetText.includes(".ai-chat-workspace")')
    expect(source).not.toContain('copyTextStyles')
  })
})
