import type { Diagnostic } from '../schemas/manifest'
import type { ProjectSystem, SourceText } from './project-files'
import { basename, dirname, join, relative } from 'node:path'
import ts from 'typescript'
import { configs, readObject, slash, within } from './project-files'

interface PackageRecord {
  directory: string
  file: SourceText
  data: Record<string, unknown>
  name: string | null
}

interface Configuration {
  path: string | null
  directory: string
  options: ts.CompilerOptions
  files: Set<string>
}

const fallback: ts.CompilerOptions = {
  target: ts.ScriptTarget.ESNext,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.Preserve,
  strict: true,
  allowJs: true,
  skipLibCheck: true,
}
const vueExtension = [{ extension: 'vue', isMixedContent: true, scriptKind: ts.ScriptKind.Deferred }]

export function record(input: unknown): Record<string, unknown> | undefined {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : undefined
}

export function readProject(root: string, files: Map<string, SourceText>, host: ProjectSystem, diagnostics: Diagnostic[]) {
  const packages = new Map<string, PackageRecord>()
  const configurations = new Map<string, Configuration>()
  for (const [path, source] of files) {
    if (basename(path) === 'package.json') {
      const data = readObject(source, diagnostics)
      packages.set(dirname(path), { directory: dirname(path), file: source, data, name: (typeof data.name === 'string' && data.name) || null })
    }
    if (!configs.test(basename(path)))
      continue
    const seen = new Set<string>()
    const report = (diagnostic: ts.Diagnostic) => {
      if (diagnostic.code === 18003)
        return
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')
      if (seen.has(message))
        return
      seen.add(message)
      diagnostics.push({ code: `TSCONFIG_${diagnostic.code}`, severity: 'warning', message, source: source.range(0, 0) })
    }
    const config = ts.readConfigFile(path, host.sys.readFile)
    if (config.error) {
      report(config.error)
      continue
    }
    const parsed = ts.parseJsonConfigFileContent(config.config, host.sys, dirname(path), {}, path, undefined, vueExtension)
    parsed.errors.forEach(report)
    const options: ts.CompilerOptions = { ...fallback, ...parsed.options, allowJs: true }
    if ([ts.ModuleResolutionKind.Bundler, ts.ModuleResolutionKind.NodeNext, ts.ModuleResolutionKind.Node16].includes(options.moduleResolution!))
      options.customConditions = [...new Set(['source', ...options.customConditions ?? []])]
    const rawVue = record(config.config.vueCompilerOptions)
    if (rawVue && (rawVue.plugins || rawVue.globalTypesPath || rawVue.macros)) {
      diagnostics.push({
        code: 'VUE_CONFIG_FEATURE_UNSUPPORTED',
        severity: 'warning',
        message: 'Vue compiler plugins, custom globals and macros are outside the standard Vue analysis adapter.',
        source: source.range(0, 0),
      })
    }
    configurations.set(path, { path, directory: dirname(path), options, files: new Set(parsed.fileNames) })
  }

  const defaultConfiguration: Configuration = { path: null, directory: root, options: { ...fallback, customConditions: ['source'] }, files: new Set() }

  function configuration(path: string): Configuration {
    let nearest: Configuration | undefined
    for (let dir = dirname(path); within(root, dir); dir = dirname(dir)) {
      const candidates = [
        ...['tsconfig.app.json', 'tsconfig.json', 'jsconfig.json'].map(name => configurations.get(join(dir, name))),
        ...Array.from(configurations.values()).filter(config => config.directory === dir),
      ].filter(config => config !== undefined)
      const match = candidates.find(config => config.files.has(path))
      if (match)
        return match
      nearest ??= candidates.find(config => config.files.size > 0)
      if (dir === root)
        break
    }
    return nearest ?? defaultConfiguration
  }

  function packageFor(path: string) {
    for (let dir = dirname(path); within(root, dir); dir = dirname(dir)) {
      const pkg = packages.get(dir)
      if (pkg)
        return pkg
      if (dir === root)
        break
    }
  }

  const vueDependencies = Array.from(packages.values()).flatMap((pkg) => {
    for (const key of ['dependencies', 'peerDependencies', 'devDependencies']) {
      const vue = record(pkg.data[key])?.vue
      if (typeof vue === 'string')
        return [{ pkg, vue }]
    }
    return []
  })
  const sfc = Array.from(files.entries()).find(([path]) => path.endsWith('.vue'))
  const vueImport = !vueDependencies.length && !sfc && Array.from(files.values()).find(source =>
    ts.preProcessFile(source.text, true, true).importedFiles.some(item => item.fileName === 'vue'),
  )
  const react = Array.from(packages.values()).find(pkg => ['dependencies', 'devDependencies', 'peerDependencies']
    .some(key => typeof record(pkg.data[key])?.react === 'string'))
  const framework = {
    name: vueDependencies.length || sfc || vueImport ? 'vue' as const : react ? 'react' as const : 'unknown' as const,
    versionRange: (vueDependencies.find(({ pkg }) => pkg.directory === root) ?? vueDependencies[0])?.vue ?? null,
    evidence: [
      ...vueDependencies.map(({ pkg }) => pkg.file.range(0, pkg.file.text.length)),
      ...sfc ? [sfc[1].range(0, 0)] : [],
      ...vueImport ? [vueImport.range(0, 0)] : [],
    ],
  }
  return {
    root,
    files,
    host,
    outputDirectories: Array.from(configurations.values()).flatMap(({ options }) =>
      [options.outDir, options.declarationDir].filter(path => path && path !== root && within(root, path)) as string[],
    ),
    packages,
    configuration,
    packageFor,
    framework,
    project: {
      root,
      name: packages.get(root)?.name ?? basename(root),
      files: files.size,
      configurations: Array.from(configurations.values(), ({ path, options }) => ({
        path: slash(relative(root, path!)),
        baseUrl: options.baseUrl ? slash(relative(root, options.baseUrl)) || '.' : null,
        aliases: options.paths ?? {},
      })),
    },
  }
}

export type Project = ReturnType<typeof readProject>
