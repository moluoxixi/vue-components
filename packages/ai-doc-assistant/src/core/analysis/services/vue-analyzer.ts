import type { ComponentMeta, Declaration } from 'vue-component-meta'
import type { ComponentRecord, Diagnostic, SourceRange, TypeDefinition, TypeUse } from '../schemas/manifest'
import type { Candidate, ScriptUnit } from './modules'
import type { Project } from './project'
import type { SourceText } from './project-files'
import { extname } from 'node:path'
import { NodeTypes } from '@vue/compiler-dom'
import ts from 'typescript'
import { createCheckerByJsonConfigBase } from 'vue-component-meta/lib/base.js'
import { decodeUnicodeEscapes } from '../../extraction'
import { nodeRange, objectProperty, propertyName, unwrap, walk } from './modules'
import { messageOf, slash } from './project-files'
import { createTypeGraph } from './type-graph'

type Bodies = Pick<ComponentRecord, 'description' | 'tags' | 'typeParameters' | 'props' | 'events' | 'slots' | 'exposed' | 'extraction'>
export interface Analysis {
  body: Bodies
  name: string | null
  types: TypeDefinition[]
  diagnostics: Diagnostic[]
}

const parser = 'vue-component-meta'
const parserVersion = '3.1.8' // The workspace pins the host-injection API to this release.
const typeDiagnosticCodes = new Set([2304, 2305, 2307, 2314, 2456, 2503, 2614, 2694, 2724, 2749, 2792, 7016])

function optionsLiteral(node: ts.Node): ts.ObjectLiteralExpression | undefined {
  const expr = ts.isExportAssignment(node)
    ? unwrap(node.expression)
    : ts.isVariableDeclaration(node) && node.initializer ? unwrap(node.initializer) : node
  if (ts.isObjectLiteralExpression(expr))
    return expr
  if (ts.isCallExpression(expr) && expr.arguments[0] && ts.isObjectLiteralExpression(expr.arguments[0]))
    return expr.arguments[0]
}

function documentation(node: ts.Node) {
  const comment = ts.getJSDocCommentsAndTags(node).find(ts.isJSDoc)?.comment
  return typeof comment === 'string' ? comment : null
}

function vueDeclarations(candidate: Candidate, source: SourceText) {
  const options: ts.ObjectLiteralExpression[] = []
  const exposeNames = new Map<string, SourceRange>()
  const tags = new Set<string>()
  const props = new Map<string, { source: SourceRange, raw: string | null }>()
  const events = new Map<string, { source: SourceRange, description: string | null }>()
  const slots = new Map<string, { source: SourceRange, description: string | null, unscoped?: boolean }>()
  const defaults = new Map<string, { text: string, source: SourceRange }>()
  const required = new Map<string, boolean>()
  let describe: string | null = null
  let exposeCall: SourceRange | undefined
  let slotsCall: SourceRange | undefined
  let slotsOption: SourceRange | undefined
  let name: string | null = null
  let hasDynamicExpose = false

  function defaultValue(unit: ScriptUnit, name: string, node: ts.ObjectLiteralElementLike | undefined) {
    if (node && ts.isPropertyAssignment(node))
      defaults.set(name, { text: node.initializer.getText(unit.ast), source: nodeRange(unit, node.initializer) })
  }

  function runtimeProp(unit: ScriptUnit, name: string, options: ts.Expression | undefined) {
    if (!options || !ts.isObjectLiteralExpression(options))
      return
    defaultValue(unit, name, objectProperty(options, 'default'))
    const flag = objectProperty(options, 'required')
    if (flag && ts.isPropertyAssignment(flag)) {
      if (flag.initializer.kind === ts.SyntaxKind.TrueKeyword || flag.initializer.kind === ts.SyntaxKind.FalseKeyword)
        required.set(name, flag.initializer.kind === ts.SyntaxKind.TrueKeyword)
    }
  }

  function runtimeProps(unit: ScriptUnit, object: ts.Expression | undefined) {
    if (!object || !ts.isObjectLiteralExpression(object))
      return
    for (const prop of object.properties) {
      const name = propertyName(prop.name)
      if (name && ts.isPropertyAssignment(prop))
        runtimeProp(unit, name, unwrap(prop.initializer))
    }
  }

  for (const unit of candidate.module.units) {
    const setup = candidate.module.descriptor?.scriptSetup?.loc.start.offset === unit.offset
    const exported = (candidate.module.exports.get(candidate.exportName) ?? candidate.module.locals.get(candidate.exportName))?.node
    const literal = exported && optionsLiteral(exported)
    if (literal)
      options.push(literal)

    walk(unit.ast, (node) => {
      if (setup && ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const call = node.expression.text
        if (call === 'defineOptions') {
          const literal = optionsLiteral(node)
          if (literal)
            options.push(literal)
        }
        const members = node.typeArguments?.[0]
        if (members && ts.isTypeLiteralNode(members)) {
          for (const member of members.members) {
            const name = propertyName(member.name)
            if (!name)
              continue
            const source = nodeRange(unit, member)
            if (call === 'defineProps')
              props.set(name, { source, raw: ts.isPropertySignature(member) ? member.type?.getText() ?? null : null })
            if (call === 'defineEmits')
              events.set(name, { source, description: documentation(member) })
            if (call === 'defineSlots')
              slots.set(name, { source, description: documentation(member) })
          }
        }
        if (call === 'defineProps')
          runtimeProps(unit, node.arguments[0])
        if (call === 'defineSlots')
          slotsCall = nodeRange(unit, node)
        if (call === 'withDefaults' && node.arguments[1] && ts.isObjectLiteralExpression(node.arguments[1])) {
          for (const prop of node.arguments[1].properties) {
            const name = propertyName(prop.name)
            if (name)
              defaultValue(unit, name, prop)
          }
        }
        if (call === 'defineModel') {
          const first = node.arguments[0]
          if (!first || ts.isObjectLiteralExpression(first) || ts.isStringLiteralLike(first)) {
            const name = first && ts.isStringLiteralLike(first) ? first.text : 'modelValue'
            const source = nodeRange(unit, node)
            props.set(name, { source, raw: node.typeArguments?.[0]?.getText() ?? null })
            props.set(`${name === 'modelValue' ? 'model' : name}Modifiers`, { source, raw: null })
            events.set(`update:${name}`, { source, description: documentation(node.parent) })
            runtimeProp(unit, name, first && ts.isStringLiteralLike(first) ? node.arguments[1] : first)
          }
        }
        if (call === 'defineExpose') {
          exposeCall = nodeRange(unit, node)
          const argument = node.arguments[0] && unwrap(node.arguments[0])
          if (!argument)
            return
          if (!ts.isObjectLiteralExpression(argument)) {
            hasDynamicExpose = true
            return
          }
          for (const item of argument.properties) {
            const prop = propertyName(item.name)
            if (prop)
              exposeNames.set(prop, nodeRange(unit, item))
            else
              hasDynamicExpose = true
          }
        }
      }
      if (node === exported || (setup && ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)
        && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'defineOptions')) {
        const commentNode = ts.isVariableDeclaration(node) ? node.parent.parent : node
        describe ??= documentation(commentNode)
        for (const tag of ts.getJSDocTags(node)) {
          if ((tag.tagName.text === 'tag' || tag.tagName.text === 'category') && typeof tag.comment === 'string')
            tags.add(tag.comment.trim())
          if (tag.tagName.text === 'deprecated')
            tags.add('deprecated')
        }
      }
    })

    for (const literal of options.filter(node => node.getSourceFile() === unit.ast)) {
      const label = objectProperty(literal, 'name')
      if (label && ts.isPropertyAssignment(label) && ts.isStringLiteralLike(label.initializer))
        name = label.initializer.text
      const runtime = objectProperty(literal, 'props')
      if (runtime && ts.isPropertyAssignment(runtime))
        runtimeProps(unit, unwrap(runtime.initializer))
      const emits = objectProperty(literal, 'emits')
      const declaredSlots = objectProperty(literal, 'slots')
      if (declaredSlots)
        slotsOption = nodeRange(unit, declaredSlots)
      if (emits && ts.isPropertyAssignment(emits)) {
        const declaration = unwrap(emits.initializer)
        if (ts.isObjectLiteralExpression(declaration)) {
          for (const event of declaration.properties) {
            const name = propertyName(event.name)
            if (name)
              events.set(name, { source: nodeRange(unit, event), description: documentation(event) })
          }
        }
        if (ts.isArrayLiteralExpression(declaration)) {
          for (const event of declaration.elements) {
            if (ts.isStringLiteralLike(event))
              events.set(event.text, { source: nodeRange(unit, event), description: null })
          }
        }
      }
      const expose = objectProperty(literal, 'expose')
      if (expose && ts.isPropertyAssignment(expose)) {
        const value = unwrap(expose.initializer)
        if (ts.isArrayLiteralExpression(value)) {
          for (const item of value.elements) {
            if (ts.isStringLiteralLike(item))
              exposeNames.set(item.text, nodeRange(unit, item))
            else
              hasDynamicExpose = true
          }
        }
        else {
          hasDynamicExpose = true
        }
      }
      const setupOption = objectProperty(literal, 'setup')
      const fn = setupOption && ts.isPropertyAssignment(setupOption) ? unwrap(setupOption.initializer) : setupOption
      if (fn && (ts.isMethodDeclaration(fn) || ts.isArrowFunction(fn) || ts.isFunctionExpression(fn))) {
        const context = fn.parameters[1]?.name
        const binding = context && ts.isObjectBindingPattern(context)
          ? context.elements.find(element =>
              (element.propertyName ? propertyName(element.propertyName) : element.name.getText()) === 'expose',
            )
          : undefined
        if (context && fn.body) {
          walk(fn.body, (node) => {
            if (!ts.isCallExpression(node))
              return
            const callee = node.expression
            const exposeCall = (binding && ts.isIdentifier(callee) && callee.text === binding.name.getText())
              || (ts.isIdentifier(context) && ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)
                && callee.expression.text === context.text && callee.name.text === 'expose')
            if (!exposeCall || !node.arguments.length)
              return
            const argument = unwrap(node.arguments[0])
            if (!ts.isObjectLiteralExpression(argument)) {
              hasDynamicExpose = true
              return
            }
            for (const item of argument.properties) {
              const name = propertyName(item.name)
              if (name)
                exposeNames.set(name, nodeRange(unit, item))
              else
                hasDynamicExpose = true
            }
          })
        }
      }
    }
  }
  const template = candidate.module.descriptor?.template
  if (template?.ast) {
    const visit = (node: typeof template.ast.children[number]) => {
      if (node.type !== NodeTypes.ELEMENT)
        return
      if (node.tag === 'slot') {
        const attribute = node.props.find(prop => prop.type === NodeTypes.ATTRIBUTE && prop.name === 'name')
        const dynamic = node.props.some(prop => prop.type === NodeTypes.DIRECTIVE && prop.name === 'bind'
          && prop.arg?.type === NodeTypes.SIMPLE_EXPRESSION && prop.arg.content === 'name')
        if (!dynamic) {
          const name = attribute?.type === NodeTypes.ATTRIBUTE ? attribute.value?.content : 'default'
          if (name && !slots.has(name)) {
            slots.set(name, {
              source: source.range(node.loc.start.offset, node.loc.end.offset),
              description: null,
              unscoped: node.props.every(prop => prop.type === NodeTypes.ATTRIBUTE && prop.name === 'name'),
            })
          }
        }
      }
      node.children.forEach(visit)
    }
    template.ast.children.forEach(visit)
  }
  return { name, describe, exposeNames, exposeCall, slotsCall, slotsOption, tags: Array.from(tags).filter(Boolean).sort(), hasDynamicExpose, props, events, slots, defaults, required }
}

function memberSource(project: Project, declarations: Declaration[]) {
  return declarations.flatMap(({ file, range: [start, end] }) => {
    const physical = project.host.sourceFile(file)
    return physical && start >= 0 && end > start && end <= physical.text.length ? [physical.range(start, end)] : []
  })
}

function metaFacet(program: ts.Program, candidate: Candidate, name: 'emit' | 'slots') {
  const checker = program.getTypeChecker()
  const path = slash(candidate.file)
  const file = program.getSourceFile(`${candidate.format === 'sfc' ? path : path.slice(0, -extname(path).length)}.meta.ts`)
  const module = file && checker.getSymbolAtLocation(file)
  const synthetic = module && checker.getExportsOfModule(module).find(symbol => symbol.name === 'default')
  const mapping = synthetic && checker.getTypeOfSymbolAtLocation(synthetic, file!)
  const component = mapping?.getProperty(candidate.exportName)
  const data = component && checker.getTypeOfSymbolAtLocation(component, file!)
  const facet = data?.getProperty(name)
  return facet ? checker.getTypeOfSymbolAtLocation(facet, file!) : undefined
}

function typeNodeAt(program: ts.Program, declaration: Declaration, name: string) {
  const file = program.getSourceFile(declaration.file)
  if (!file || declaration.file.endsWith('.vue'))
    return undefined
  let result: ts.TypeNode | undefined
  function visit(node: ts.Node) {
    if (node.pos > declaration.range[0] || node.end < declaration.range[1])
      return
    if ((ts.isPropertySignature(node) || ts.isPropertyDeclaration(node) || ts.isParameter(node) || ts.isVariableDeclaration(node))
      && node.type && node.name.getText(file) === name) {
      result = node.type
    }
    node.forEachChild(visit)
  }
  visit(file)
  return result
}

function fallbackType(text: string): TypeUse {
  return { raw: null, shape: { kind: 'other', text }, references: [] }
}

function distinctSources(sources: SourceRange[]) {
  return Array.from(new Map(sources.map(source => [`${source.path}:${source.start.offset}:${source.end.offset}`, source])).values())
}

const { serializeCompilerOptions } = ts as typeof ts & {
  serializeCompilerOptions: (options: ts.CompilerOptions) => Map<string, unknown>
}

export function createVueAnalyzer(project: Project, candidates: Iterable<Candidate>, analyzedAt: string) {
  const groups = new Map<string, ReturnType<typeof createCheckerByJsonConfigBase>>()
  const roots = new Map<string, Set<string>>()
  const locals = new Map<string, string[]>()
  for (const candidate of candidates) {
    const config = project.configuration(candidate.file)
    const key = config.path ?? ''
    const files = roots.get(key) ?? new Set()
    if (!roots.has(key))
      roots.set(key, files)
    files.add(candidate.file)
    if (candidate.localOnly) {
      const names = locals.get(candidate.file) ?? []
      names.push(candidate.exportName)
      locals.set(candidate.file, names)
    }
  }

  function getChecker(candidate: Candidate) {
    const config = project.configuration(candidate.file)
    const key = config.path ?? ''
    let checker = groups.get(key)
    if (!checker) {
      const files = [
        ...roots.get(key) ?? [],
        ...Array.from(config.files).filter(path => /\.d\.[cm]?ts$/.test(path)),
      ]
      const scopedTs = { ...ts, sys: project.host.sys }
      const options = Object.fromEntries(serializeCompilerOptions(config.options))
      delete options.plugins
      if (config.options.paths && !options.baseUrl)
        options.baseUrl = (config.options as ts.CompilerOptions & { pathsBasePath?: string }).pathsBasePath ?? config.directory
      checker = createCheckerByJsonConfigBase(scopedTs, slash(config.directory), {
        compilerOptions: options,
        files: files.length ? files.map(slash) : [slash(candidate.file)],
        vueCompilerOptions: { target: 3.5, globalTypesPath: '.component-intelligence.vue-globals.d.ts' },
      }, { forceUseTs: true, schema: false, printer: { newLine: ts.NewLineKind.LineFeed } })
      for (const path of files) {
        const names = locals.get(path)
        if (names)
          checker.updateFile(slash(path), `${project.files.get(path)!.text}\nexport { ${names.join(', ')} };\n`)
      }
      groups.set(key, checker)
    }
    return checker
  }

  function analyze(candidate: Candidate): Analysis {
    const diagnostics: Diagnostic[] = []
    const details = vueDeclarations(candidate, project.files.get(candidate.file)!)
    const report = (code: string, message: string, source = candidate.source, severity: Diagnostic['severity'] = 'warning') => {
      diagnostics.push({ code, message, source, componentId: candidate.id, severity })
    }
    const missing = new Set<Bodies['extraction']['missing'][number]>()
    const extraction: Bodies['extraction'] = { status: 'success', missing: [], parser, parserVersion, analyzedAt }
    const empty: Bodies = {
      description: null,
      tags: details.tags,
      typeParameters: [],
      props: [],
      events: [],
      slots: [],
      exposed: [],
      extraction,
    }
    try {
      if (candidate.module.errors.length)
        throw new Error(candidate.module.errors.join('; '))
      if (!ts.resolveModuleName('vue', candidate.file, project.configuration(candidate.file).options, project.host.sys).resolvedModule) {
        missing.add('types')
        report('VUE_TYPES_UNAVAILABLE', 'Vue declarations could not be resolved within the project boundary. Install the project dependencies or select its enclosing workspace.')
      }
      const checker = getChecker(candidate)
      const file = slash(candidate.file)
      if (!checker.getProgram()?.getSourceFile(file))
        checker.updateFile(file, project.files.get(candidate.file)!.text)
      const meta: ComponentMeta = checker.getComponentMeta(file, candidate.exportName)
      if (!meta.type)
        throw new Error('The Vue type checker could not identify a Vue component export.')
      const program = checker.getProgram()!
      const tsChecker = program.getTypeChecker()
      const types = createTypeGraph(tsChecker, project.host)
      const authoredEvents = new Map<string, { source: SourceRange, description: string | null }[]>()
      let authoredSlots: ts.Type | undefined
      let optionsSlots: ts.Type | undefined
      const sourceFile = program.getSourceFile(file)
      const module = sourceFile && tsChecker.getSymbolAtLocation(sourceFile)
      const exported = module && tsChecker.getExportsOfModule(module).find(symbol => symbol.name === candidate.exportName)
      const publicType = exported && tsChecker.getTypeOfSymbolAtLocation(exported, sourceFile!)
      const signature = publicType?.getCallSignatures()[0]
      const genericProps = signature?.typeParameters?.length && signature.parameters[0]
        ? tsChecker.getTypeOfSymbol(signature.parameters[0])
        : undefined
      let compiledExpose: ts.Type | undefined
      if (sourceFile) {
        function eventDeclaration(name: string, node: ts.Node, description: string | null) {
          const source = types.location(node)
          if (!source)
            return
          const entries = authoredEvents.get(name) ?? []
          entries.push({ source, description })
          authoredEvents.set(name, entries)
        }
        walk(sourceFile, (node) => {
          if (candidate.format === 'sfc' && ts.isCallExpression(node) && ts.isIdentifier(node.expression)
            && ['defineProps', 'defineEmits', 'defineSlots', 'defineExpose', 'defineModel'].includes(node.expression.text)) {
            node.typeArguments?.forEach(types.captureAnnotation)
            const annotation = node.typeArguments?.[0]
            if (annotation && node.expression.text === 'defineSlots')
              authoredSlots = tsChecker.getTypeAtLocation(annotation)
            if (annotation && node.expression.text === 'defineEmits') {
              const emissions = tsChecker.getTypeAtLocation(annotation)
              for (const symbol of emissions.getProperties()) {
                const description = ts.displayPartsToString(symbol.getDocumentationComment(tsChecker)) || null
                for (const declaration of symbol.declarations ?? [])
                  eventDeclaration(symbol.name, declaration, description)
              }
              for (const signature of emissions.getCallSignatures()) {
                const declaration = signature.declaration
                const parameter = signature.parameters[0]
                if (!declaration || !parameter)
                  continue
                const names = tsChecker.getTypeOfSymbol(parameter)
                for (const name of names.isUnion() ? names.types : [names]) {
                  if (name.isStringLiteral())
                    eventDeclaration(name.value, declaration, ts.displayPartsToString(signature.getDocumentationComment(tsChecker)) || null)
                }
              }
            }
          }
          if (details.slotsOption && ts.isPropertyAssignment(node) && propertyName(node.name) === 'slots') {
            const source = types.location(node)
            if (source?.path === details.slotsOption.path && source.start.offset === details.slotsOption.start.offset) {
              const option = tsChecker.getTypeAtLocation(node.initializer)
              const wrapper = option.getProperties().find(symbol => symbol.declarations?.some(declaration =>
                ts.isPropertySignature(declaration) && ts.isComputedPropertyName(declaration.name)
                && ts.isIdentifier(declaration.name.expression) && declaration.name.expression.text === 'SlotSymbol'
                && /[\\/]@vue[\\/]runtime-core[\\/]/.test(declaration.getSourceFile().fileName),
              ))
              if (wrapper)
                optionsSlots = tsChecker.getNonNullableType(tsChecker.getTypeOfSymbol(wrapper))
            }
          }
          // Volar gives the expose argument its own type before combining it with public instance members.
          if (details.exposeCall && ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === '__VLS_exposed')
            compiledExpose = tsChecker.getTypeAtLocation(node)
        })
      }

      function sourceFor(declarations: Declaration[], explicit?: SourceRange) {
        const result = memberSource(project, declarations).filter(item => !/\/node_modules\/@vue\/(?:runtime-core|runtime-dom)\//.test(item.path))
        return distinctSources([...explicit ? [explicit] : [], ...result])
      }

      function member(item: { name: string, type: string, description: string, declarations: Declaration[] }, type: TypeUse, explicit?: SourceRange) {
        const source = sourceFor(item.declarations, explicit)
        if (!source.length)
          missing.add('sources')
        const origin = !source.length
          ? 'inferred' as const
          : source.every(evidence => evidence.path !== candidate.source.path) ? 'inherited' as const : 'direct' as const
        return { name: item.name, type, source, origin, description: item.description || null }
      }

      const props = meta.props.filter(item => !item.global).map((prop) => {
        const annotation = prop.declarations.map(item => typeNodeAt(program, item, prop.name)).find(Boolean)
        const direct = details.props.get(prop.name)
        const fallback = details.defaults.get(prop.name)
        const genericMember = genericProps?.getProperty(prop.name)
        const type = genericMember ? tsChecker.getTypeOfSymbol(genericMember) : prop.getTypeObject()
        return {
          ...member(prop, types.use(type, annotation, direct?.raw ?? annotation?.getText() ?? null, prop.type), direct?.source),
          required: details.required.get(prop.name) ?? prop.required,
          default: fallback?.text ?? (prop.default == null ? null : decodeUnicodeEscapes(prop.default)),
          ...(fallback && { defaultSource: fallback.source }),
        }
      })

      const emitCalls = metaFacet(program, candidate, 'emit')?.getCallSignatures() ?? []
      const events = new Map<string, Bodies['events'][number]>()
      for (const event of meta.events) {
        const calls = emitCalls.filter((call) => {
          const eventParam = call.parameters[0]
          return eventParam && tsChecker.getTypeOfSymbol(eventParam).isStringLiteral()
            && (tsChecker.getTypeOfSymbol(eventParam) as ts.StringLiteralType).value === event.name
        })
        const call = calls.find(call => tsChecker.signatureToString(call) === event.signature) ?? calls[0]
        const last = call?.parameters[1]
        const parameters = call && last?.valueDeclaration && ts.isParameter(last.valueDeclaration) && last.valueDeclaration.dotDotDotToken
          ? types.tupleParameters(tsChecker.getTypeOfSymbol(last)) ?? types.signatureParameters(call, 1)
          : call ? types.signatureParameters(call, 1) : []
        const declared = authoredEvents.get(event.name) ?? []
        const authored = details.events.get(event.name) ?? declared[0]
        const projected = member(event, {
          raw: null,
          shape: { kind: 'tuple', text: event.type, members: parameters.map(parameter => parameter.type.shape) },
          references: parameters.flatMap(parameter => parameter.type.references),
        }, authored?.source)
        projected.description ??= authored?.description ?? null
        projected.source = distinctSources([...projected.source, ...declared.map(item => item.source)])
        const original = events.get(event.name)
        if (original) {
          original.signatures.push(parameters)
          original.source = distinctSources([...original.source, ...projected.source])
        }
        else {
          events.set(event.name, { ...projected, signatures: [parameters] })
        }
        if (!call && event.type !== '[]')
          missing.add('events')
      }
      for (const [name, authored] of details.events) {
        if (events.has(name))
          continue
        events.set(name, {
          name,
          description: authored.description,
          type: types.use(undefined),
          source: [authored.source],
          origin: 'direct',
          signatures: [],
        })
        missing.add('events')
      }

      const slotType = metaFacet(program, candidate, 'slots')
      const slots = meta.slots.map((slot) => {
        const symbol = slotType?.getProperty(slot.name)
        const fn = symbol && tsChecker.getNonNullableType(tsChecker.getTypeOfSymbol(symbol)).getCallSignatures()[0]
        const parameters = fn ? types.signatureParameters(fn) : []
        const type = parameters[0]?.type ?? (slot.type === 'any' && fn ? fallbackType('void') : types.use(slot.getTypeObject()))
        const authored = details.slots.get(slot.name)
        const projected = member(slot, type, slot.declarations.length ? undefined : authored?.source)
        return { ...projected, description: projected.description ?? authored?.description ?? null, parameters, dynamic: false }
      })
      function unionUses(alternatives: TypeUse[]): TypeUse {
        const unique = Array.from(new Map(alternatives.map(type => [JSON.stringify(type), type])).values())
        if (unique.length === 1)
          return unique[0]
        return {
          raw: null,
          shape: { kind: 'union', text: unique.map(type => `(${type.shape.text})`).join(' | '), members: unique.map(type => type.shape) },
          references: Array.from(new Map(unique.flatMap(type => type.references).map(ref => [ref.id ?? `${ref.kind}:${ref.source?.path}:${ref.name}`, ref])).values()),
        }
      }

      // Volar intersects public slots with InternalSlots. That synthetic index can
      // lose its declaration and put Vue's (...args: any[]) signature first. Use
      // the already-resolved defineSlots annotation to retain authored scopes.
      // InternalSlots supplies a generic string index even to components with no
      // dynamic slot declaration. Only an authored contract may establish one.
      const dynamicSlots = authoredSlots ?? optionsSlots
      for (const index of dynamicSlots ? tsChecker.getIndexInfosOfType(dynamicSlots) : []) {
        const mapped = index.declaration && types.location(index.declaration)
        const source = mapped && !/\/node_modules\/@vue\/(?:runtime-core|runtime-dom)\//.test(mapped.path)
          ? mapped
          : authoredSlots ? details.slotsCall : undefined
        if (!source) {
          missing.add('slots')
          continue
        }
        const value = tsChecker.getNonNullableType(index.type)
        const alternatives = (value.isUnion() ? value.types : [value]).map(type => type.getCallSignatures())
        if (alternatives.some(signatures => !signatures.length))
          missing.add('slots')
        const calls = alternatives.flat()
        const signatures = calls.map(call => types.signatureParameters(call))
        let parameters: Bodies['slots'][number]['parameters'] = []
        let scope = types.use(undefined)
        if (signatures.length) {
          scope = unionUses(signatures.map(parameters => parameters[0]?.type ?? fallbackType('void')))
          const first = signatures[0]
          if (signatures.every(signature => signature.length === first.length
            && signature.every((parameter, index) => parameter.rest === first[index].rest))) {
            parameters = first.map((parameter, index) => ({
              ...parameter,
              name: signatures.every(signature => signature[index].name === parameter.name) ? parameter.name : null,
              optional: signatures.some(signature => signature[index].optional),
              type: unionUses(signatures.map(signature => signature[index].type)),
            }))
          }
          else {
            missing.add('slots')
          }
        }
        else {
          missing.add('slots')
        }
        slots.push({
          name: `[${tsChecker.typeToString(index.keyType)}]`,
          description: null,
          dynamic: true,
          parameters,
          type: scope,
          source: [source],
          origin: source.path === candidate.source.path ? 'direct' : 'inherited',
        })
      }
      for (const [name, authored] of details.slots) {
        if (slots.some(slot => slot.name === name))
          continue
        slots.push({
          name,
          description: authored.description,
          dynamic: false,
          parameters: [],
          type: authored.unscoped ? fallbackType('void') : types.use(undefined),
          source: [authored.source],
          origin: 'direct',
        })
        if (!authored.unscoped)
          missing.add('slots')
      }
      if (missing.has('slots'))
        report('SLOT_SCOPE_INCOMPLETE', 'Some slot declarations had no confirmed parameter signature or exact source evidence.')

      const provenExpose = compiledExpose && !(compiledExpose.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown))
      const confirmed = new Set([...details.exposeNames.keys(), ...provenExpose ? compiledExpose!.getProperties().map(item => item.name) : []])
      const exposed = meta.exposed.filter(item => confirmed.has(item.name)).map((item) => {
        const projected = member(item, types.use(item.getTypeObject()), details.exposeNames.get(item.name) ?? details.exposeCall)
        return { ...projected, origin: 'direct' as const }
      })
      if ((details.hasDynamicExpose && !provenExpose) || exposed.length < confirmed.size) {
        missing.add('exposed')
        report('EXPOSE_INCOMPLETE', 'Some exposed members could not be confirmed from the Vue checker and static expose declarations.')
      }

      const typeParameters = signature?.typeParameters?.flatMap((parameter) => {
        const definition = parameter.getSymbol()?.declarations?.find(ts.isTypeParameterDeclaration)
        return definition ? [types.parameter(definition)] : []
      }) ?? []
      if (typeof candidate.module.descriptor?.scriptSetup?.attrs.generic === 'string' && !typeParameters.length) {
        missing.add('types')
        report('GENERIC_PARAMETERS_UNAVAILABLE', 'The SFC declares generic parameters but the checker did not expose their declarations.')
      }

      const definitions = types.definitions()
      const refFiles = new Set(definitions.map(type => type.source.path))
      const diagnosticFiles = [
        ...(sourceFile ? [sourceFile] : []),
        ...program.getSourceFiles().filter((file) => {
          const path = project.files.get(file.fileName)?.path
          return path && refFiles.has(path)
        }),
      ]
      for (const file of new Set(diagnosticFiles)) {
        for (const item of program.getSemanticDiagnostics(file)) {
          if (!typeDiagnosticCodes.has(item.code))
            continue
          missing.add('types')
          const physical = project.host.sourceFile(file.fileName)
          const start = item.start
          const end = start === undefined ? undefined : start + (item.length ?? 0)
          const source = physical && start !== undefined && end !== undefined && end <= physical.text.length && !file.fileName.endsWith('.vue')
            ? physical.range(start, end)
            : candidate.source
          report(`TYPESCRIPT_${item.code}`, ts.flattenDiagnosticMessageText(item.messageText, ' '), source)
        }
      }
      if (types.unresolved().length) {
        missing.add('types')
        report('TYPE_REFERENCE_UNRESOLVED', `Unresolved types: ${types.unresolved().join(', ')}.`)
      }
      if (types.limited()) {
        missing.add('types')
        report('TYPE_STRUCTURE_LIMIT', 'Large inferred types retain their display text and declaration references; inline expansion was limited.')
      }
      if (missing.has('sources')) {
        // Expose source is supplied by the explicit macro even if the generated member had no map.
        const unlocated = [...props, ...events.values(), ...slots, ...exposed].filter(item => !item.source.length)
        if (unlocated.length)
          report('MEMBER_SOURCE_UNAVAILABLE', `No exact source mapping for: ${unlocated.map(item => item.name).join(', ')}.`)
        else
          missing.delete('sources')
      }
      if (missing.has('events'))
        report('EVENT_SIGNATURE_INCOMPLETE', 'Some event parameter declarations were unavailable.')
      const description = details.describe || meta.description || null
      if (!description)
        missing.add('description')
      extraction.status = diagnostics.length ? 'partial' : 'success'
      extraction.missing = Array.from(missing).sort()
      return {
        name: details.name ?? meta.name ?? null,
        body: { description, tags: details.tags, typeParameters, props, events: Array.from(events.values()), slots, exposed, extraction },
        types: definitions,
        diagnostics,
      }
    }
    catch (error) {
      report('COMPONENT_ANALYSIS_FAILED', messageOf(error), candidate.source, 'error')
      extraction.status = 'failed'
      extraction.missing = ['description', 'props', 'events', 'slots', 'exposed', 'sources', 'types']
      return { body: empty, types: [], name: details.name, diagnostics }
    }
  }

  return {
    analyze,
    dispose() {
      for (const checker of groups.values())
        checker.__internal__.tsLs.dispose()
      groups.clear()
    },
  }
}
