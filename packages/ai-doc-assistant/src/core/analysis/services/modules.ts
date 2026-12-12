import type { Diagnostic, ExportRecord, SourceRange } from '../schemas/manifest'
import type { Project } from './project'
import type { SourceText } from './project-files'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { parse } from '@vue/compiler-sfc'
import ts from 'typescript'
import { record } from './project'
import { byName, distinctSources, scripts, within } from './project-files'

type Package = NonNullable<ReturnType<Project['packageFor']>>
export interface ScriptUnit {
  ast: ts.SourceFile
  offset: number
  source: SourceText
}

export interface ImportBinding {
  name: string
  specifier: string
  source: SourceRange
  unit: ScriptUnit
}

interface Value {
  node: ts.Node
  unit: ScriptUnit
  expression?: ts.Expression
  binding?: ImportBinding
}

interface Module {
  file: string
  units: ScriptUnit[]
  imports: Map<string, ImportBinding>
  namespaceImports: Map<string, ImportBinding>
  exports: Map<string, Value>
  stars: ImportBinding[]
  locals: Map<string, Value>
  descriptor?: ReturnType<typeof parse>['descriptor']
  errors: string[]
}

export interface Candidate {
  id: string
  file: string
  exportName: string
  localOnly?: boolean
  name: string | null
  source: SourceRange
  format: 'sfc' | 'ts' | 'tsx' | 'js' | 'jsx'
  module: Module
  exports: ExportRecord[]
  packageName: string | null
  visibility: 'internal' | 'public' | 'unknown'
}

export function nodeRange(unit: ScriptUnit, node: ts.Node) {
  return unit.source.range(unit.offset + node.getStart(unit.ast), unit.offset + node.getEnd())
}

export function walk(node: ts.Node, visit: (node: ts.Node) => void) {
  visit(node)
  node.forEachChild(child => walk(child, visit))
}

function modifier(node: ts.Node, kind: ts.SyntaxKind) {
  return ts.canHaveModifiers(node) && ts.getModifiers(node)?.some(item => item.kind === kind)
}

export function unwrap(expression: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(expression) || ts.isAsExpression(expression)
    || ts.isSatisfiesExpression(expression) || ts.isTypeAssertionExpression(expression)
    || ts.isNonNullExpression(expression)) {
    expression = expression.expression
  }
  return expression
}

export function propertyName(node: ts.PropertyName | undefined) {
  return node && (ts.isIdentifier(node) || ts.isStringLiteralLike(node) || ts.isNumericLiteral(node))
    ? node.text
    : undefined
}

export function objectProperty(node: ts.ObjectLiteralExpression, name: string) {
  return node.properties.find(item => propertyName(item.name) === name)
}

export function exampleKind(path: string) {
  if (/\.stories\.[cm]?[jt]sx?$/.test(path))
    return 'story' as const
  if (/(?:^|\/)(?:e2e|__e2e__|__tests__|tests?)(?:\/|$)|\.(?:test|spec)\.[cm]?[jt]sx?$/.test(path))
    return 'test' as const
  if (/(?:^|\/)(?:examples?|demos?|playgrounds?)(?:\/|$)|\b(?:Demo|Example)\.vue$/.test(path))
    return 'demo' as const
  return 'usage' as const
}

export function readModule(file: string, source: SourceText): Module {
  const module: Module = {
    file,
    units: [],
    imports: new Map(),
    namespaceImports: new Map(),
    exports: new Map(),
    stars: [],
    locals: new Map(),
    errors: [],
  }
  function addUnit(text: string, offset: number, lang?: string) {
    const filename = lang ? `${file}.${lang}` : file
    const ast = ts.createSourceFile(filename, text, ts.ScriptTarget.Latest, true)
    module.units.push({ ast, offset, source })
  }
  if (file.endsWith('.vue')) {
    const parsed = parse(source.text, { filename: file })
    module.descriptor = parsed.descriptor
    module.errors = parsed.errors.map(error => typeof error === 'string' ? error : error.message)
    for (const block of [parsed.descriptor.script, parsed.descriptor.scriptSetup]) {
      if (block)
        addUnit(block.content, block.loc.start.offset, block.lang ?? 'js')
    }
  }
  else {
    addUnit(source.text, 0)
  }

  for (const unit of module.units) {
    for (const node of unit.ast.statements) {
      if (ts.isImportDeclaration(node) && ts.isStringLiteralLike(node.moduleSpecifier) && !node.importClause?.isTypeOnly) {
        const clause = node.importClause
        const add = (name: string, imported: string, at: ts.Node, namespace = false) => {
          const target = namespace ? module.namespaceImports : module.imports
          target.set(name, { name: imported, specifier: (node.moduleSpecifier as ts.StringLiteral).text, source: nodeRange(unit, at), unit })
        }
        if (clause?.name)
          add(clause.name.text, 'default', clause.name)
        if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings))
          add(clause.namedBindings.name.text, '*', clause.namedBindings, true)
        if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const element of clause.namedBindings.elements) {
            if (!element.isTypeOnly)
              add(element.name.text, element.propertyName?.text ?? element.name.text, element)
          }
        }
      }
      if (ts.isVariableStatement(node)) {
        for (const declaration of node.declarationList.declarations) {
          if (!ts.isIdentifier(declaration.name))
            continue
          const value = { node: declaration, unit, expression: declaration.initializer }
          module.locals.set(declaration.name.text, value)
          if (!module.descriptor && modifier(node, ts.SyntaxKind.ExportKeyword))
            module.exports.set(declaration.name.text, value)
        }
      }
      if (ts.isFunctionDeclaration(node)) {
        const value = { node, unit }
        if (node.name)
          module.locals.set(node.name.text, value)
        if (!module.descriptor && modifier(node, ts.SyntaxKind.ExportKeyword))
          module.exports.set(modifier(node, ts.SyntaxKind.DefaultKeyword) ? 'default' : node.name!.text, value)
      }
      if (!module.descriptor && (ts.isClassDeclaration(node) || ts.isEnumDeclaration(node)) && modifier(node, ts.SyntaxKind.ExportKeyword))
        module.exports.set(modifier(node, ts.SyntaxKind.DefaultKeyword) ? 'default' : node.name!.text, { node, unit })
      if (ts.isExportAssignment(node) && !node.isExportEquals)
        module.exports.set('default', { node, unit, expression: node.expression })
      if (!ts.isExportDeclaration(node) || node.isTypeOnly)
        continue
      const specifier = node.moduleSpecifier && ts.isStringLiteralLike(node.moduleSpecifier) ? node.moduleSpecifier.text : undefined
      if (!node.exportClause && specifier)
        module.stars.push({ name: '*', specifier, source: nodeRange(unit, node), unit })
      if (!node.exportClause || !ts.isNamedExports(node.exportClause))
        continue
      for (const item of node.exportClause.elements) {
        if (item.isTypeOnly)
          continue
        const name = item.propertyName?.text ?? item.name.text
        const binding = { name, specifier: specifier ?? '', source: nodeRange(unit, item), unit }
        module.exports.set(item.name.text, { node: item, unit, binding })
      }
    }
  }
  return module
}

interface Entry {
  file: string
  importPath: string
  conditions: string[]
  evidence: SourceRange
  package: Package
}

function targets(value: unknown, conditions: string[] = []): { target: string, conditions: string[] }[] {
  if (typeof value === 'string')
    return [{ target: value, conditions }]
  if (Array.isArray(value))
    return value.flatMap(item => targets(item, conditions))
  return Object.entries(record(value) ?? {})
    .filter(([key]) => key !== 'types' && !key.startsWith('types@'))
    .flatMap(([key, item]) => targets(item, [...conditions, key]))
}

function packageExports(pkg: Package) {
  if ('exports' in pkg.data) {
    const map = Object.entries(record(pkg.data.exports) ?? {})
    return map.some(([key]) => key.startsWith('.')) ? map.filter(([key]) => key === '.' || key.startsWith('./')) : [['.', pkg.data.exports] as const]
  }
  const value = Object.fromEntries(
    ['source', 'module', 'main'].flatMap(key => typeof pkg.data[key] === 'string' ? [[key, pkg.data[key]]] : []),
  )
  return Object.keys(value).length ? [['.', value] as const] : []
}

function packageEvidence(pkg: Package, key: string) {
  const ast = ts.parseJsonText('package.json', pkg.file.text)
  const node = ast.statements[0]
  const root = node && ts.isExpressionStatement(node) && ts.isObjectLiteralExpression(node.expression) ? node.expression : undefined
  const exports = root && objectProperty(root, 'exports')
  const subpath = exports && ts.isPropertyAssignment(exports) && ts.isObjectLiteralExpression(exports.initializer)
    ? objectProperty(exports.initializer, key)
    : undefined
  const evidence = subpath ?? exports ?? (root && ['source', 'module', 'main'].map(name => objectProperty(root, name)).find(Boolean))
  return evidence ? pkg.file.range(evidence.getStart(ast), evidence.end) : pkg.file.range(0, pkg.file.text.length)
}

function capture(pattern: string, value: string) {
  const star = pattern.indexOf('*')
  if (star < 0)
    return value === pattern ? '' : undefined
  const before = pattern.slice(0, star)
  const after = pattern.slice(star + 1)
  return value.startsWith(before) && value.endsWith(after) && value.length > before.length + after.length
    ? value.slice(before.length, value.length - after.length)
    : undefined
}

function jsxFunction(value: Value): boolean {
  const node = value.expression ? unwrap(value.expression) : value.node
  if (!ts.isArrowFunction(node) && !ts.isFunctionExpression(node) && !ts.isFunctionDeclaration(node))
    return false
  let jsx = false
  function visit(current: ts.Node) {
    if (ts.isJsxElement(current) || ts.isJsxSelfClosingElement(current) || ts.isJsxFragment(current))
      jsx = true
    else if (current === node || !ts.isFunctionLike(current))
      current.forEachChild(visit)
  }
  visit(node)
  return jsx
}

export function buildModuleGraph(project: Project, diagnostics: Diagnostic[]) {
  const { root, files, host } = project
  const modules = new Map<string, Module>()
  const candidates = new Map<string, Candidate>()
  const incomplete = new Set<string>()
  const entries: Entry[] = []
  for (const [file, source] of files) {
    if (project.outputDirectories.some(directory => within(directory, file)))
      continue
    if ((scripts.test(file) || file.endsWith('.vue')) && !/\.d\.[cm]?ts$/.test(file))
      modules.set(file, readModule(file, source))
  }

  function resolveSource(path: string) {
    const stem = path.replace(/\.[cm]?jsx?$/, '')
    const options = [path, ...['.ts', '.tsx', '.vue', '.js', '.jsx'].flatMap(ext => [stem + ext, join(path, `index${ext}`)])]
    return options.find(option => modules.has(option))
  }

  for (const pkg of project.packages.values()) {
    if (!pkg.name)
      continue
    for (const [key, value] of packageExports(pkg)) {
      const evidence = packageEvidence(pkg, key)
      const branches = targets(value).filter(({ target }) => (
        !/\.d\.[cm]?ts$/.test(target) && (scripts.test(target) || target.endsWith('.vue') || !extname(target))
      ))
      let found = false
      for (const { target, conditions } of branches) {
        const pattern = resolve(pkg.directory, target)
        const matching = pattern.includes('*')
          ? Array.from(modules.keys()).filter(file => capture(pattern, file) !== undefined)
          : [resolveSource(pattern)].filter(file => file !== undefined)
        for (const file of matching) {
          const part = capture(pattern, file) ?? ''
          if (key.includes('*') && !part)
            continue
          const path = key === '.' ? pkg.name : `${pkg.name}/${key.slice(2).replace('*', part)}`
          entries.push({ file, importPath: path, conditions, evidence, package: pkg })
          found = true
        }
      }
      if (!found && branches.length) {
        incomplete.add(pkg.directory)
        diagnostics.push({
          code: 'EXPORT_SOURCE_NOT_FOUND',
          severity: 'warning',
          message: `No source entry found for ${pkg.name} ${key} (${branches.map(({ target }) => target).join(', ')}).`,
          source: evidence,
        })
      }
    }
  }

  const resolved = new Map<string, string | undefined>()
  function resolveModule(file: string, specifier: string) {
    const key = `${file}\0${specifier}`
    if (resolved.has(key))
      return resolved.get(key)
    const config = project.configuration(file).options
    let result: string | undefined
    if (specifier.startsWith('.') || isAbsolute(specifier))
      result = resolveSource(resolve(dirname(file), specifier))
    if (!result) {
      const standard = ts.resolveModuleName(specifier, file, config, host.sys).resolvedModule?.resolvedFileName
      if (standard)
        result = resolveSource(host.real(standard) ?? standard)
    }
    if (!result && config.paths) {
      for (const [pattern, paths] of Object.entries(config.paths)) {
        const part = capture(pattern, specifier)
        if (part === undefined)
          continue
        const base = config.baseUrl ?? (config as ts.CompilerOptions & { pathsBasePath?: string }).pathsBasePath ?? root
        result = paths.map(path => resolveSource(resolve(base, path.replace('*', part)))).find(Boolean)
        if (result)
          break
      }
    }
    if (!result) {
      const candidates = [...new Set(entries.filter(entry => entry.importPath === specifier).map(entry => entry.file))]
      if (candidates.length === 1)
        result = candidates[0]
    }
    resolved.set(key, result)
    return result
  }

  function importedBinding(module: Module, expression: ts.Expression): ImportBinding | undefined {
    if (ts.isIdentifier(expression))
      return module.imports.get(expression.text)
    if (ts.isPropertyAccessExpression(expression) && ts.isIdentifier(expression.expression)) {
      const binding = module.namespaceImports.get(expression.expression.text)
      if (binding)
        return { ...binding, name: expression.name.text }
    }
  }

  function canonical(module: Module, name: string, value?: Value) {
    const local = value && (ts.isFunctionDeclaration(value.node) || ts.isVariableDeclaration(value.node))
      && value.node.name && ts.isIdentifier(value.node.name)
      ? value.node.name.text
      : name
    const id = `${files.get(module.file)!.path}#${local}`
    let found = candidates.get(id)
    if (!found) {
      const format = module.descriptor
        ? 'sfc'
        : extname(module.file).includes('tsx')
          ? 'tsx'
          : extname(module.file).includes('jsx') ? 'jsx' : /[cm]?ts$/.test(extname(module.file)) ? 'ts' : 'js'
      const source = files.get(module.file)!
      found = {
        id,
        file: module.file,
        exportName: name,
        name: value && ts.isFunctionDeclaration(value.node) ? value.node.name?.text ?? null : null,
        source: value ? nodeRange(value.unit, value.node) : source.range(0, source.text.length),
        format,
        module,
        exports: [],
        packageName: project.packageFor(module.file)?.name ?? null,
        visibility: 'internal',
      }
      candidates.set(id, found)
    }
    return found
  }

  function isComponent(module: Module, value: Value) {
    if (/\.[jt]sx$/.test(module.file) && jsxFunction(value)) {
      const config = project.configuration(module.file).options
      const pkg = project.packageFor(module.file)?.data
      const source = config.jsxImportSource
      const deps = pkg && { ...record(pkg.dependencies), ...record(pkg.devDependencies), ...record(pkg.peerDependencies) }
      return source ? source === 'vue' : !!deps?.vue || Array.from(module.imports.values()).some(binding => binding.specifier === 'vue')
    }
    const expr = value.expression && unwrap(value.expression)
    if (expr && ts.isCallExpression(expr)) {
      const callee = importedBinding(module, expr.expression)
      return callee?.specifier === 'vue' && callee.name === 'defineComponent'
    }
    return false
  }

  // Identity-preserving wrappers must return the argument, including Object.assign(argument, ...).
  function identityWrapper(module: Module, expression: ts.Expression) {
    let item = ts.isIdentifier(expression) ? module.locals.get(expression.text) : undefined
    const binding = importedBinding(module, expression)
    if (binding) {
      const file = resolveModule(module.file, binding.specifier)
      if (file)
        item = exportedValue(modules.get(file)!, binding.name, new Set())
    }
    const node = item?.expression ? unwrap(item.expression) : item?.node
    if (!node || !ts.isFunctionLike(node) || !('body' in node) || !node.body || !node.parameters.length)
      return false
    const name = node.parameters[0].name
    if (!ts.isIdentifier(name))
      return false
    function same(value: ts.Expression): boolean {
      const expr = unwrap(value)
      if (ts.isIdentifier(expr))
        return expr.text === name.getText()
      return ts.isCallExpression(expr) && ts.isPropertyAccessExpression(expr.expression)
        && ts.isIdentifier(expr.expression.expression) && expr.expression.expression.text === 'Object'
        && expr.expression.name.text === 'assign' && !!expr.arguments[0] && same(expr.arguments[0])
    }
    if (!ts.isBlock(node.body))
      return same(node.body)
    let safe = true
    function inspect(current: ts.Node) {
      if (ts.isReturnStatement(current))
        safe &&= !!current.expression && same(current.expression)
      if (ts.isBinaryExpression(current) && ts.isIdentifier(current.left) && current.left.text === name.getText()
        && current.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && current.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
        safe = false
      }
      if (!ts.isFunctionLike(current))
        current.forEachChild(inspect)
    }
    inspect(node.body)
    const last = node.body.statements.at(-1)
    return safe && !!last && ts.isReturnStatement(last)
  }

  function exportedValue(module: Module, name: string, seen: Set<string>): Value | undefined {
    const key = `${module.file}#${name}`
    if (seen.has(key))
      return undefined
    seen.add(key)
    const value = module.exports.get(name)
    if (value?.binding) {
      if (!value.binding.specifier)
        return module.locals.get(value.binding.name)
      const file = resolveModule(module.file, value.binding.specifier)
      return file ? exportedValue(modules.get(file)!, value.binding.name, seen) : undefined
    }
    if (value)
      return value
    for (const star of module.stars) {
      const file = resolveModule(module.file, star.specifier)
      const found = file && exportedValue(modules.get(file)!, name, seen)
      if (found)
        return found
    }
  }

  interface Resolution { component: Candidate, evidence: SourceRange[] }
  function trace(file: string, name: string, seen = new Set<string>()): Resolution | undefined {
    const key = `${file}#${name}`
    if (seen.has(key))
      return undefined
    const next = new Set(seen).add(key)
    const module = modules.get(file)!
    if (module.descriptor && name === 'default')
      return { component: canonical(module, name), evidence: [] }

    function fromBinding(binding: ImportBinding) {
      const target = resolveModule(file, binding.specifier)
      const match = target && trace(target, binding.name, next)
      return match ? { component: match.component, evidence: [binding.source, ...match.evidence] } : undefined
    }

    function fromValue(value: Value, local = new Set<string>()): Resolution | undefined {
      if (value.binding) {
        if (value.binding.specifier)
          return fromBinding(value.binding)
        const imported = module.imports.get(value.binding.name)
        if (imported)
          return fromBinding(imported)
        const match = module.locals.get(value.binding.name)
        if (match)
          return fromValue(match, local)
      }
      if (isComponent(module, value)) {
        const original = Array.from(module.exports).find(([, item]) => item.node === value.node)?.[0] ?? name
        return { component: canonical(module, original, value), evidence: [] }
      }
      const expr = value.expression && unwrap(value.expression)
      if (!expr)
        return undefined
      const binding = importedBinding(module, expr)
      if (binding)
        return fromBinding(binding)
      if (ts.isIdentifier(expr) && !local.has(expr.text)) {
        const target = module.locals.get(expr.text)
        if (target)
          return fromValue(target, new Set(local).add(expr.text))
      }
      if (ts.isCallExpression(expr) && expr.arguments.length) {
        const first = unwrap(expr.arguments[0])
        const imported = importedBinding(module, first)
        const match = imported && fromBinding(imported)
        if (match && !identityWrapper(module, expr.expression)) {
          diagnose('COMPONENT_WRAPPER_UNRESOLVED', `Cannot confirm that ${expr.expression.getText()} preserves the imported component's identity.`, nodeRange(value.unit, value.node), file)
          return undefined
        }
        if (match)
          return match
        if (identityWrapper(module, expr.expression))
          return fromValue({ ...value, expression: first }, local)
      }
      return undefined
    }

    const value = module.exports.get(name)
    if (value) {
      const result = fromValue(value)
      return result && { component: result.component, evidence: [nodeRange(value.unit, value.node), ...result.evidence] }
    }
    if (name === 'default')
      return undefined
    let unresolvedBranch = false
    const matches = module.stars.flatMap((star) => {
      const target = resolveModule(file, star.specifier)
      const match = target && trace(target, name, next)
      unresolvedBranch ||= !!target && !match && !!exportedValue(modules.get(target)!, name, new Set())
      return match ? [{ ...match, evidence: [star.source, ...match.evidence] }] : []
    })
    if (matches.length && (unresolvedBranch || new Set(matches.map(match => match.component.id)).size > 1)) {
      diagnose('AMBIGUOUS_STAR_EXPORT', `Multiple wildcard exports resolve ${name} to different components.`, matches[0].evidence[0], file)
      return undefined
    }
    return matches[0]
  }

  const reported = new Set<string>()
  function diagnose(code: string, message: string, source: SourceRange, file: string) {
    const key = `${code}:${source.path}:${source.start.offset}:${message}`
    if (reported.has(key))
      return
    reported.add(key)
    const pkg = project.packageFor(file)
    if (pkg)
      incomplete.add(pkg.directory)
    diagnostics.push({ code, message, severity: 'warning', source })
  }

  function names(file: string, seen = new Set<string>()): Set<string> {
    if (seen.has(file))
      return new Set()
    seen.add(file)
    const module = modules.get(file)!
    const result = new Set(module.descriptor ? ['default', ...module.exports.keys()] : module.exports.keys())
    for (const star of module.stars) {
      const target = resolveModule(file, star.specifier)
      if (target) {
        for (const name of names(target, seen)) {
          if (name !== 'default')
            result.add(name)
        }
      }
      else if (!ts.resolveModuleName(star.specifier, file, project.configuration(file).options, host.sys).resolvedModule) {
        diagnose('UNRESOLVED_REEXPORT', `Cannot resolve wildcard export ${star.specifier}.`, star.source, file)
      }
    }
    for (const value of module.exports.values()) {
      const binding = value.binding
      if (binding?.specifier && !resolveModule(file, binding.specifier)
        && !ts.resolveModuleName(binding.specifier, file, project.configuration(file).options, host.sys).resolvedModule) {
        diagnose('UNRESOLVED_REEXPORT', `Cannot resolve ${binding.name} from ${binding.specifier}.`, binding.source, file)
      }
    }
    return result
  }

  function attach(file: string, entry?: Entry) {
    for (const name of names(file)) {
      const match = trace(file, name)
      if (!match)
        continue
      const result: ExportRecord = {
        name,
        entry: files.get(file)!.path,
        importPath: entry?.importPath ?? null,
        conditions: entry?.conditions ?? [],
        evidence: distinctSources([...entry ? [entry.evidence] : [], ...match.evidence, match.component.source]),
      }
      const key = (item: ExportRecord) => JSON.stringify([item.entry, item.name, item.importPath, item.conditions])
      if (!match.component.exports.some(item => key(item) === key(result)))
        match.component.exports.push(result)
    }
  }

  for (const [file, module] of modules) {
    if (exampleKind(files.get(file)!.path) !== 'usage')
      continue
    if (module.descriptor || module.exports.size || module.stars.length)
      attach(file)
  }
  for (const entry of entries)
    attach(entry.file, entry)

  for (const module of modules.values()) {
    if (module.descriptor || exampleKind(files.get(module.file)!.path) !== 'usage')
      continue
    for (const [name, value] of module.locals) {
      const key = `${files.get(module.file)!.path}#${name}`
      if (isComponent(module, value) && !candidates.has(key))
        canonical(module, name, value).localOnly = true
    }
  }

  for (const candidate of candidates.values()) {
    const pkg = project.packageFor(candidate.file)
    candidate.visibility = candidate.exports.some(item => item.importPath)
      ? 'public'
      : pkg && incomplete.has(pkg.directory) ? 'unknown' : 'internal'
    candidate.exports.sort((a, b) => byName(`${a.importPath ?? '~'}#${a.entry}#${a.name}`, `${b.importPath ?? '~'}#${b.entry}#${b.name}`))
    const alias = candidate.exports.find(item => item.importPath && item.name !== 'default')?.name
    if (!candidate.name && candidate.format === 'sfc' && alias)
      candidate.name = alias
  }

  return {
    modules,
    candidates,
    importedBinding,
    resolveModule,
    importTarget(file: string, binding: ImportBinding) {
      const target = resolveModule(file, binding.specifier)
      return target ? trace(target, binding.name)?.component : undefined
    },
    fallbackName(candidate: Candidate) {
      if (candidate.exportName !== 'default')
        return candidate.exportName
      const stem = basename(candidate.file, extname(candidate.file))
      const parent = dirname(candidate.file)
      return stem.toLowerCase() === 'index' ? basename(basename(parent) === 'src' ? dirname(parent) : parent) : stem
    },
  }
}

export type ModuleGraph = ReturnType<typeof buildModuleGraph>
