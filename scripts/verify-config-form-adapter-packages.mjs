import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'

const rootDir = fileURLToPath(new URL('..', import.meta.url))
const publicContractPackages = [
  {
    directory: 'core',
    exports: [
      'ConfigFormModuleRegistryError',
      'createConfigFormModuleRegistry',
      'defineConfigFormModule',
    ],
    name: '@moluoxixi/config-form-core',
    types: [
      'ConfigFormNamedModule',
      'ConfigFormNamedModuleMap',
      'ConfigFormNamedModuleRegistry',
      'ConfigFormNamedRegistryEntry',
    ],
    typeUsages: [
      'ConfigFormNamedModule<unknown>',
      'ConfigFormNamedModuleMap<unknown>',
      'ConfigFormNamedModuleRegistry<unknown>',
      'ConfigFormNamedRegistryEntry<unknown>',
    ],
  },
  {
    directory: 'model',
    exports: [
      'SURFACE_GRAPH_VERSION',
      'PROJECT_DOCUMENT_VERSION',
      'assertProjectDocument',
      'parseProjectDocument',
    ],
    name: '@moluoxixi/config-form-model',
    types: [
      'ComponentContract',
      'ProjectSurface',
      'SurfaceGraph',
      'SurfaceNode',
      'ProjectCommand',
      'ProjectDocument',
      'ProjectSnapshot',
      'ProjectTransaction',
    ],
  },
  {
    directory: 'compiler',
    exports: [
      'CANONICAL_PROJECT_IR_VERSION',
      'CONFIG_FORM_COMPILER_VERSION',
      'compileCanonicalProject',
    ],
    name: '@moluoxixi/config-form-compiler',
    types: [
      'CanonicalNodeIR',
      'CanonicalSurfaceIR',
      'CanonicalProjectIR',
      'SurfaceCompilation',
      'CompileCanonicalProjectResult',
    ],
  },
  {
    directory: 'headless',
    exports: [
      'useForm',
      'createConfigFormComponentMaterialRegistry',
      'createConfigFormComponentRegistry',
      'defineConfigFormComponentMaterial',
    ],
    name: '@moluoxixi/config-form-headless',
    types: [
      'UseFormOptions',
      'UseFormReturn',
      'FormFieldBinding',
      'FormFieldOptions',
      'FormSubmitValues',
      'ConfigFormComponentMaterial',
      'ConfigFormComponentMaterialMap',
      'ConfigFormComponentMaterialRegistry',
      'ConfigFormComponentRegistry',
    ],
  },
  {
    directory: 'designer',
    exports: [
      'createDesignerMaterialModuleRegistry',
      'defineDesignerFieldMaterial',
      'defineDesignerMaterialModule',
    ],
    name: '@moluoxixi/config-form-designer',
    types: [
      'DesignerFieldMaterialOptions',
      'DesignerFieldMaterialPropertyDefinition',
      'DesignerFieldMaterialValueDefinition',
      'DesignerMaterialModule',
      'DesignerMaterialModuleMap',
      'DesignerMaterialModuleRegistry',
    ],
  },
]
const adapters = [
  {
    directory: 'designer-antd-vue',
    exports: [
      'ANTD_VUE_DESIGNER_MATERIALS',
      'ANTD_VUE_DESIGNER_MATERIAL_REGISTRY',
      'ANTD_VUE_DESIGNER_ZH_CN',
      'antdVueDesignerRegistryLayer',
      'createAntdVueDesignerRegistry',
      'normalizeAntdVueOptions',
    ],
    name: '@moluoxixi/config-form-designer-antd-vue',
    types: [
      'AntdVueDesignerRegistryOptions',
      'AntdVueDesignerOption',
    ],
  },
  {
    directory: 'designer-element-plus',
    exports: [
      'ELEMENT_PLUS_DESIGNER_MATERIALS',
      'ELEMENT_PLUS_DESIGNER_MATERIAL_REGISTRY',
      'ELEMENT_PLUS_DESIGNER_PROPERTY_CONTROLS',
      'ELEMENT_PLUS_DESIGNER_ZH_CN',
      'createElementPlusDesignerRegistry',
      'elementPlusDesignerRegistryLayer',
      'elementPlusOptionKey',
      'normalizeElementPlusOptions',
    ],
    name: '@moluoxixi/config-form-designer-element-plus',
    types: [
      'ElementPlusDesignerRegistryOptions',
      'ElementPlusDesignerOption',
    ],
  },
  {
    defaultExport: true,
    directory: 'antd',
    exports: [
      'ANTD_CONFIG_FORM_COMPONENTS',
      'ANTD_CONFIG_FORM_MATERIAL_REGISTRY',
      'AntdConfigForm',
      'default',
    ],
    name: '@moluoxixi/config-form-antd-vue',
    types: [
      'AntdConfigFormExpose',
      'AntdConfigFormNode',
      'AntdConfigFormProps',
    ],
  },
  {
    defaultExport: true,
    directory: 'element',
    exports: [
      'ELEMENT_CONFIG_FORM_COMPONENTS',
      'ELEMENT_CONFIG_FORM_MATERIAL_REGISTRY',
      'ElementConfigForm',
      'default',
    ],
    name: '@moluoxixi/config-form-element',
    types: [
      'ElementConfigFormExpose',
      'ElementConfigFormNode',
      'ElementConfigFormProps',
    ],
  },
  {
    directory: 'plugin-antd-vue',
    exports: ['ANTD_VUE_FIELD_BINDINGS', 'ANTD_VUE_READONLY_ADAPTERS', 'createAntdVuePlugin'],
    name: '@moluoxixi/config-form-plugin-antd-vue',
    types: ['AntdVueFieldBinding', 'AntdVuePluginOptions'],
  },
  {
    directory: 'plugin-element-plus',
    exports: ['ELEMENT_PLUS_READONLY_ADAPTERS', 'createElementPlusPlugin'],
    name: '@moluoxixi/config-form-plugin-element-plus',
    types: ['ElementPlusPluginOptions'],
  },
  {
    directory: 'plugin-reka-ui',
    exports: [
      'REKA_UI_FIELD_BINDINGS',
      'REKA_UI_READONLY_ADAPTERS',
      'RekaCheckbox',
      'RekaCombobox',
      'RekaNumberField',
      'RekaPinInput',
      'RekaRadioGroup',
      'RekaSelect',
      'RekaSlider',
      'RekaSwitch',
      'RekaTagsInput',
      'createRekaUiPlugin',
    ],
    external: 'reka-ui',
    name: '@moluoxixi/config-form-plugin-reka-ui',
    types: ['RekaUiFieldBinding', 'RekaUiOption', 'RekaUiPluginOptions'],
  },
]

function fail(message) {
  throw new Error(`[ConfigForm adapter package] ${message}`)
}

function verifyPublishedSourceFiles() {
  const configFormRoot = resolve(rootDir, 'packages', 'ConfigForm')
  for (const entry of readdirSync(configFormRoot, { withFileTypes: true })) {
    if (!entry.isDirectory())
      continue
    const packageDir = resolve(configFormRoot, entry.name)
    const manifestPath = resolve(packageDir, 'package.json')
    if (!existsSync(manifestPath))
      continue
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    if (manifest.private === true)
      continue

    const rootSource = manifest.exports?.['.']?.source
    if (rootSource !== './index.ts')
      fail(`${manifest.name} must expose ./index.ts as its package source`)
    if (!Array.isArray(manifest.files) || !manifest.files.includes('index.ts') || !manifest.files.includes('src'))
      fail(`${manifest.name} must publish index.ts and src for its source condition`)
  }
}

function verifyPublicContractPackages() {
  for (const contractPackage of publicContractPackages) {
    const packageDir = resolve(rootDir, 'packages', 'ConfigForm', contractPackage.directory)
    const manifest = JSON.parse(readFileSync(resolve(packageDir, 'package.json'), 'utf8'))
    const rootExport = manifest.exports?.['.']
    if (!rootExport?.import || !rootExport?.types)
      fail(`${contractPackage.name} must expose import and types conditions at the package root`)

    if (!existsSync(resolve(packageDir, rootExport.import)) || !existsSync(resolve(packageDir, rootExport.types)))
      fail(`${contractPackage.name} build output or declarations are missing`)

    const importCheck = `
      const loaded = await import(${JSON.stringify(contractPackage.name)})
      const missing = ${JSON.stringify(contractPackage.exports)}.filter(name => !(name in loaded))
      if (missing.length > 0) throw new Error('Missing public exports: ' + missing.join(','))
    `
    const importResult = spawnSync(process.execPath, ['--input-type=module', '--eval', importCheck], {
      cwd: packageDir,
      encoding: 'utf8',
    })
    if (importResult.status !== 0)
      fail(`${contractPackage.name} self-reference failed: ${importResult.stderr || importResult.stdout}`)

    const consumerDir = mkdtempSync(resolve(packageDir, '.config-form-registry-smoke-'))
    try {
      writeFileSync(resolve(consumerDir, 'consumer.ts'), `
        import { ${contractPackage.exports.join(', ')} } from ${JSON.stringify(contractPackage.name)}
        import type { ${contractPackage.types.join(', ')} } from ${JSON.stringify(contractPackage.name)}

        void [${contractPackage.exports.join(', ')}]
        type PublicTypes = [${(contractPackage.typeUsages ?? contractPackage.types).join(', ')}]
        const publicTypes: PublicTypes | undefined = undefined
        void publicTypes
      `)
      writeFileSync(resolve(consumerDir, 'tsconfig.json'), JSON.stringify({
        compilerOptions: {
          module: 'ESNext',
          moduleResolution: 'Bundler',
          noEmit: true,
          skipLibCheck: false,
          strict: true,
          target: 'ES2022',
        },
        files: ['./consumer.ts'],
      }, null, 2))

      const tscPath = resolve(rootDir, 'node_modules', 'typescript', 'bin', 'tsc')
      const typeResult = spawnSync(process.execPath, [tscPath, '--project', resolve(consumerDir, 'tsconfig.json')], {
        cwd: consumerDir,
        encoding: 'utf8',
      })
      if (typeResult.status !== 0)
        fail(`${contractPackage.name} TypeScript consumer failed: ${typeResult.stderr || typeResult.stdout}`)
    }
    finally {
      rmSync(consumerDir, { force: true, recursive: true })
    }
  }
}

function verifyPrototypeRuntimePackage() {
  const packageDir = resolve(rootDir, 'packages', 'ConfigForm', 'prototype-runtime')
  const manifest = JSON.parse(readFileSync(resolve(packageDir, 'package.json'), 'utf8'))
  const requiredExports = {
    '.': ['PROTOTYPE_SESSION_VERSION'],
    './session': [
      'PROTOTYPE_SESSION_VERSION',
      'initializePrototypeSession',
      'reducePrototypeSession',
      'readPrototypeSessionCommand',
    ],
    './vue': [
      'PrototypeSurfaceHost',
      'createPrototypeVueControllerRegistry',
      'createPrototypeVueHostController',
    ],
  }

  for (const [subpath, names] of Object.entries(requiredExports)) {
    const exportEntry = manifest.exports?.[subpath]
    if (!exportEntry?.import || !exportEntry?.types)
      fail(`${manifest.name} must expose import and types for ${subpath}`)
    if (!existsSync(resolve(packageDir, exportEntry.import)) || !existsSync(resolve(packageDir, exportEntry.types)))
      fail(`${manifest.name} ${subpath} build output or declarations are missing`)

    const specifier = subpath === '.' ? manifest.name : `${manifest.name}${subpath.slice(1)}`
    const importCheck = `
      const loaded = await import(${JSON.stringify(specifier)})
      const missing = ${JSON.stringify(names)}.filter(name => !(name in loaded))
      if (missing.length > 0) throw new Error('Missing public exports: ' + missing.join(','))
    `
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval', importCheck], {
      cwd: packageDir,
      encoding: 'utf8',
    })
    if (result.status !== 0)
      fail(`${manifest.name} ${subpath} self-reference failed: ${result.stderr || result.stdout}`)
  }

  const consumerDir = mkdtempSync(resolve(packageDir, '.config-form-prototype-runtime-smoke-'))
  try {
    writeFileSync(resolve(consumerDir, 'consumer.ts'), `
      import { PROTOTYPE_SESSION_VERSION } from ${JSON.stringify(manifest.name)}
      import {
        initializePrototypeSession,
        reducePrototypeSession,
        readPrototypeSessionCommand,
      } from ${JSON.stringify(`${manifest.name}/session`)}
      import {
        createPrototypeVueControllerRegistry,
        createPrototypeVueHostController,
      } from ${JSON.stringify(`${manifest.name}/vue`)}
      import type {
        PrototypeProjectContextV1,
        PrototypeSessionCommand,
        PrototypeSessionV1,
        PrototypeSurfaceContractV1,
        PrototypeTransition,
      } from ${JSON.stringify(`${manifest.name}/session`)}
      import type {
        PrototypeVueHostOptions,
        PrototypeVueHostController,
      } from ${JSON.stringify(`${manifest.name}/vue`)}

      void [
        PROTOTYPE_SESSION_VERSION,
        initializePrototypeSession,
        reducePrototypeSession,
        readPrototypeSessionCommand,
        createPrototypeVueControllerRegistry,
        createPrototypeVueHostController,
      ]
      type PublicTypes = [
        PrototypeProjectContextV1,
        PrototypeSessionCommand,
        PrototypeSessionV1,
        PrototypeSurfaceContractV1,
        PrototypeTransition,
        PrototypeVueHostOptions,
        PrototypeVueHostController,
      ]
      const publicTypes: PublicTypes | undefined = undefined
      void publicTypes
    `)
    writeFileSync(resolve(consumerDir, 'tsconfig.json'), JSON.stringify({
      compilerOptions: {
        module: 'ESNext',
        moduleResolution: 'Bundler',
        noEmit: true,
        skipLibCheck: false,
        strict: true,
        target: 'ES2022',
      },
      files: ['./consumer.ts'],
    }, null, 2))
    const tscPath = resolve(rootDir, 'node_modules', 'typescript', 'bin', 'tsc')
    const typeResult = spawnSync(process.execPath, [tscPath, '--project', resolve(consumerDir, 'tsconfig.json')], {
      cwd: consumerDir,
      encoding: 'utf8',
    })
    if (typeResult.status !== 0)
      fail(`${manifest.name} TypeScript consumer failed: ${typeResult.stderr || typeResult.stdout}`)
  }
  finally {
    rmSync(consumerDir, { force: true, recursive: true })
  }
}

function verifyRuntimePackage() {
  const packageDir = resolve(rootDir, 'packages', 'ConfigForm', 'runtime')
  const manifest = JSON.parse(readFileSync(resolve(packageDir, 'package.json'), 'utf8'))
  const runtimeExport = manifest.exports?.['.']

  if (Object.hasOwn(manifest.exports ?? {}, './renderer'))
    fail('@moluoxixi/config-form must not expose the removed renderer subpath')
  if (!runtimeExport?.source || !runtimeExport?.import || !runtimeExport?.types)
    fail('@moluoxixi/config-form must expose source, import, and types conditions at the package root')

  const bundlePath = resolve(packageDir, runtimeExport.import)
  const declarationsPath = resolve(packageDir, runtimeExport.types)
  if (!existsSync(bundlePath) || !existsSync(declarationsPath))
    fail('@moluoxixi/config-form build output or declarations are missing')

  const importCheck = `
    const loaded = await import('@moluoxixi/config-form')
    const expected = [
      'ConfigForm',
      'ConfigFormError',
      'ConfigFormItem',
      'ConfigFormRenderer',
      'asVueFunctionalComponent',
      'createConfigFormRendererExpose',
      'defineField',
      'defineFields',
      'initializeRendererVariables',
      'projectRendererDesignValueSchema',
      'resolveConfigFormFieldLayout',
      'resolveConfigFormLayout',
      'resolveConfigFormNodeSpan',
      'useForm',
      'withConfigFormInstall',
    ].sort()
    const actual = Object.keys(loaded).sort()
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error('Unexpected runtime exports: ' + actual.join(','))
    }
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', importCheck], {
    cwd: packageDir,
    encoding: 'utf8',
  })
  if (result.status !== 0)
    fail(`@moluoxixi/config-form package self-reference failed: ${result.stderr || result.stdout}`)

  const consumerDir = mkdtempSync(resolve(packageDir, '.config-form-runtime-smoke-'))
  try {
    writeFileSync(resolve(consumerDir, 'consumer.ts'), `
      import {
        ConfigFormItem,
        ConfigFormRenderer,
        createConfigFormRendererExpose,
        initializeRendererVariables,
        projectRendererDesignValueSchema,
        resolveConfigFormFieldLayout,
        resolveConfigFormLayout,
        resolveConfigFormNodeSpan,
        useForm,
        withConfigFormInstall,
      } from '@moluoxixi/config-form'
      import type {
        ConfigFormBreakpoint,
        ConfigFormComponentRegistration,
        ConfigFormComponentRegistry,
        ConfigFormFieldLayout,
        ConfigFormLabelPosition,
        ConfigFormResolvedLayout,
        ConfigFormRendererComponent,
        ConfigFormRendererComponentInstance,
        ConfigFormRendererComponentProps,
        ConfigFormRendererExpose,
        ConfigFormRendererProps,
        ConfigFormRuntimeEditorBridge,
        ConfigFormResponsiveLayout,
        FormFieldBinding,
        FormFieldOptions,
        FormSubmitValues,
        InstallableConfigFormComponent,
        UseFormOptions,
        UseFormReturn,
      } from '@moluoxixi/config-form'

      import { computed, shallowRef } from 'vue'

      type Values = { email: string }
      const options: UseFormOptions<Values> = { initialValues: { email: '' } }
      const form: UseFormReturn<Values> = useForm(options)
      const field: FormFieldOptions<Values, string> = { required: true }
      const binding: FormFieldBinding<string> = form.defineField('email', field)
      form.handleSubmit((values: FormSubmitValues<Values>) => void values)
      const renderer: ConfigFormRendererProps<Values> = { form }
      // @ts-expect-error only the owner accepts business fields
      const invalidView: ConfigFormRendererProps<Values> = { form, fields: [] }
      // @ts-expect-error a readonly computed cannot accept form writes
      useForm({ values: computed(() => ({ email: '' })) })
      void invalidView
      const hostForm = useForm({ values: shallowRef<Values>({ email: '' }) })
      const [email] = hostForm.defineField('email')
      email.value = 'new@example.org'
      hostForm.resetForm()
      void [binding, renderer, hostForm]
      const responsive: ConfigFormResponsiveLayout = { tablet: { columns: 12 } }
      const registration: ConfigFormComponentRegistration = { component: ConfigFormRenderer }
      const components: ConfigFormComponentRegistry = { renderer: registration }
      const breakpoint: ConfigFormBreakpoint = 'tablet'
      const labelPosition: ConfigFormLabelPosition = 'left'
      const layout: ConfigFormResolvedLayout = resolveConfigFormLayout(24, 24, responsive, breakpoint)
      const fieldLayout: ConfigFormFieldLayout = resolveConfigFormFieldLayout(labelPosition, true)
      const nodeSpan = resolveConfigFormNodeSpan(12, layout)
      void [
        ConfigFormItem,
        ConfigFormRenderer,
        components,
        createConfigFormRendererExpose,
        fieldLayout,
        initializeRendererVariables,
        layout,
        nodeSpan,
        projectRendererDesignValueSchema,
        withConfigFormInstall,
      ]
      const typedRenderer: ConfigFormRendererComponent = ConfigFormRenderer
      void typedRenderer
      type RendererTypes = [
        ConfigFormRendererComponentInstance,
        ConfigFormRendererComponentProps,
        ConfigFormRendererExpose,
        ConfigFormRendererProps,
        ConfigFormRuntimeEditorBridge,
        ConfigFormComponentRegistration,
        ConfigFormComponentRegistry,
        InstallableConfigFormComponent<never>,
      ]
      const rendererTypes: RendererTypes | undefined = undefined
      void rendererTypes
    `)
    const compilerOptions = {
      module: 'ESNext',
      moduleResolution: 'Bundler',
      noEmit: true,
      skipLibCheck: false,
      strict: true,
      target: 'ES2022',
    }
    const declarationsConfigPath = resolve(consumerDir, 'tsconfig.declarations.json')
    const sourceConfigPath = resolve(consumerDir, 'tsconfig.source.json')
    writeFileSync(declarationsConfigPath, JSON.stringify({
      compilerOptions,
      files: ['./consumer.ts'],
    }, null, 2))
    writeFileSync(sourceConfigPath, JSON.stringify({
      compilerOptions: {
        ...compilerOptions,
        customConditions: ['source'],
        types: ['vite/client'],
      },
      files: ['./consumer.ts'],
    }, null, 2))

    const tscPath = resolve(rootDir, 'node_modules', 'typescript', 'bin', 'tsc')
    const declarationsResult = spawnSync(process.execPath, [tscPath, '--project', declarationsConfigPath], {
      cwd: consumerDir,
      encoding: 'utf8',
    })
    if (declarationsResult.status !== 0) {
      fail(`@moluoxixi/config-form declaration consumer failed: ${declarationsResult.stderr || declarationsResult.stdout}`)
    }

    const vueTscPath = resolve(packageDir, 'node_modules', 'vue-tsc', 'bin', 'vue-tsc.js')
    const sourceResult = spawnSync(process.execPath, [vueTscPath, '--project', sourceConfigPath], {
      cwd: consumerDir,
      encoding: 'utf8',
    })
    if (sourceResult.status !== 0)
      fail(`@moluoxixi/config-form source consumer failed: ${sourceResult.stderr || sourceResult.stdout}`)
  }
  finally {
    rmSync(consumerDir, { force: true, recursive: true })
  }
}

verifyPublishedSourceFiles()
verifyPublicContractPackages()
verifyPrototypeRuntimePackage()
verifyRuntimePackage()

for (const adapter of adapters) {
  const packageDir = resolve(rootDir, 'packages', 'ConfigForm', adapter.directory)
  const manifestPath = resolve(packageDir, 'package.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const rootExport = manifest.exports?.['.']

  if (manifest.peerDependencies?.vue !== '^3.5.0')
    fail(`${adapter.name} must declare vue ^3.5.0 as a peer dependency`)
  if (!rootExport?.import || !rootExport?.types)
    fail(`${adapter.name} must expose import and types conditions at the package root`)

  const bundlePath = resolve(packageDir, rootExport.import)
  const declarationsPath = resolve(packageDir, rootExport.types)
  if (!existsSync(bundlePath) || !existsSync(declarationsPath))
    fail(`${adapter.name} build output or declarations are missing`)

  const bundle = readFileSync(bundlePath, 'utf8')
  if (bundle.includes('@vue/shared'))
    fail(`${adapter.name} inlines @vue/shared`)
  if (!/\bfrom\s+['"]vue['"]/.test(bundle))
    fail(`${adapter.name} does not preserve Vue as an external import`)
  if (adapter.external && (!manifest.peerDependencies?.[adapter.external]
    || ![...bundle.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].some(match => match[1] === adapter.external))) {
    fail(`${adapter.name} must keep ${adapter.external} as an external peer`)
  }

  const importCheck = `
    const loaded = await import(${JSON.stringify(adapter.name)})
    const expected = ${JSON.stringify(adapter.exports)}.sort()
    const actual = Object.keys(loaded).sort()
    if (JSON.stringify(actual) !== JSON.stringify(expected)) {
      throw new Error('Unexpected exports: ' + actual.join(','))
    }
  `
  const result = spawnSync(process.execPath, ['--input-type=module', '--eval', importCheck], {
    cwd: packageDir,
    encoding: 'utf8',
  })
  if (result.status !== 0)
    fail(`${adapter.name} package self-reference failed: ${result.stderr || result.stdout}`)

  const consumerDir = mkdtempSync(resolve(packageDir, '.config-form-package-smoke-'))
  try {
    const consumerPath = resolve(consumerDir, 'consumer.ts')
    const tsconfigPath = resolve(consumerDir, 'tsconfig.json')
    const namedExports = adapter.exports.filter(name => name !== 'default')
    const defaultImport = adapter.defaultExport
      ? `import AdapterDefault from ${JSON.stringify(adapter.name)}`
      : ''
    writeFileSync(consumerPath, `
      ${defaultImport}
      import { ${namedExports.join(', ')} } from ${JSON.stringify(adapter.name)}
      import type { ${adapter.types.join(', ')} } from ${JSON.stringify(adapter.name)}

      void [${adapter.defaultExport ? 'AdapterDefault, ' : ''}${namedExports.join(', ')}]
      type PublicTypes = [${adapter.types.join(', ')}]
      const publicTypes: PublicTypes | undefined = undefined
      void publicTypes
    `)
    writeFileSync(tsconfigPath, JSON.stringify({
      compilerOptions: {
        module: 'ESNext',
        moduleResolution: 'Bundler',
        noEmit: true,
        skipLibCheck: false,
        strict: true,
        target: 'ES2022',
      },
      files: ['./consumer.ts'],
    }, null, 2))

    const tscPath = resolve(rootDir, 'node_modules', 'typescript', 'bin', 'tsc')
    const typeResult = spawnSync(process.execPath, [tscPath, '--project', tsconfigPath], {
      cwd: consumerDir,
      encoding: 'utf8',
    })
    if (typeResult.status !== 0)
      fail(`${adapter.name} TypeScript consumer failed: ${typeResult.stderr || typeResult.stdout}`)
  }
  finally {
    rmSync(consumerDir, { force: true, recursive: true })
  }
}

console.log('PASS ConfigForm public package boundaries')
