import type { ComponentManifest, ComponentRecord, TypeShape } from '@moluoxixi/ai-doc-assistant'
import type { AttributeNode, DirectiveNode, ElementNode, RootNode } from '@vue/compiler-dom'
import type { ExampleDraft, ExampleFile, KnowledgeBasis, ValidationResult } from '../../shared/index.js'
import { Buffer } from 'node:buffer'
import { posix } from 'node:path'
import { parse as parseTemplate } from '@vue/compiler-dom'
import { parse as parseSfc } from '@vue/compiler-sfc'
import ts from 'typescript'
import { sha256 } from '../../local/index.js'
import { codePath } from '../../shared/index.js'

const mountedApis = new WeakMap<ComponentManifest, Map<string, string>>()
const apiKnowledge = new Set<ComponentRecord['extraction']['missing'][number]>(['props', 'events', 'slots', 'exposed', 'sources', 'types'])

function incompleteApi(component: ComponentRecord) {
  return component.extraction.missing.filter(part => apiKnowledge.has(part)).sort()
}

function signatures(manifest: ComponentManifest) {
  const cached = mountedApis.get(manifest)
  if (cached)
    return cached
  const types = new Map(manifest.types.map(item => [item.id, item.raw]))
  const byId = new Map(manifest.components.map((component) => {
    const typeSignature = (type: ComponentRecord['props'][number]['type']) => [type.raw, type.shape, type.references.map(ref => [ref.id, ref.kind, ref.name])]
    const exports = component.exports.map(entry => [entry.name, entry.importPath, entry.conditions])
    const props = component.props.map(prop => [prop.name, prop.required, prop.default, typeSignature(prop.type)])
    const events = component.events.map(event => [event.name, typeSignature(event.type)])
    const slots = component.slots.map(slot => [slot.name, slot.dynamic, typeSignature(slot.type)])
    const exposed = component.exposed.map(item => [item.name, typeSignature(item.type)])
    const signature: unknown[] = [component.name, exports, props, events, slots, exposed, component.types.map(id => [id, types.get(id)])]
    const missing = incompleteApi(component)
    const exportsMissing = component.extraction.missing.includes('exports')
    // Keep complete legacy signatures stable; incomplete knowledge now requires rechecking.
    if (component.extraction.status !== 'success' || missing.length || exportsMissing)
      signature.push(['extraction', component.extraction.status, missing, exportsMissing])
    return [component.id, sha256(JSON.stringify(signature))]
  }))
  mountedApis.set(manifest, byId)
  return byId
}
export function basis(manifest: ComponentManifest | undefined, ids: string[]): KnowledgeBasis | null {
  if (!manifest)
    return null
  const current = signatures(manifest)
  return { schemaVersion: manifest.schemaVersion, fingerprint: manifest.extraction.fingerprint, signatures: Object.fromEntries(ids.flatMap(id => current.has(id) ? [[id, current.get(id)!]] : [])) }
}
export function assess(manifest: ComponentManifest | undefined, ids: string[], former: KnowledgeBasis | null) {
  const current = manifest && signatures(manifest)
  const missing = current ? ids.filter(id => !current.has(id)) : []
  const changed = current && former ? ids.filter(id => current.has(id) && current.get(id) !== former.signatures[id]) : []
  return { missing, changed, impact: missing.length ? 'missing' as const : changed.length ? 'changed' as const : current && former && ids.length ? 'current' as const : 'unverified' as const }
}

type Issue = ValidationResult['issues'][number]
type IssueWriter = (severity: Issue['severity'], code: string, message: string, line?: number) => void
const camel = (name: string) => name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
const alias = (name: string) => camel(name).toLowerCase()
const globalAttr = /^(?:class|style|id|title|role|name|key|ref|ref_for|ref_key|is|tabindex|hidden|aria-.+|data-.+)$/i
const nativeImports = new Set(['vue'])
type Literal = string | number | boolean | null
interface ObservedValue { name: string, value?: Literal }
interface Observed { props: ObservedValue[], events: string[], slots: string[], spread: boolean, line: number }

function valueOf(node: ts.Expression | undefined): Literal | undefined {
  if (!node)
    return undefined
  if (ts.isStringLiteralLike(node))
    return node.text
  if (ts.isNumericLiteral(node))
    return Number(node.text)
  if (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword)
    return node.kind === ts.SyntaxKind.TrueKeyword
  if (node.kind === ts.SyntaxKind.NullKeyword)
    return null
  return undefined
}

function literal(value: string | undefined) {
  if (value === undefined || !value.trim())
    return undefined
  const file = ts.createSourceFile('expression.ts', `(${value})`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)
  const statement = file.statements[0]
  return statement && file.statements.length === 1 && ts.isExpressionStatement(statement) && ts.isParenthesizedExpression(statement.expression) ? valueOf(statement.expression.expression) : undefined
}

function accepts(shape: TypeShape, value: Literal): boolean | undefined {
  if (shape.kind === 'literal')
    return value === literal(shape.text)
  if (shape.kind === 'primitive' && ['string', 'number', 'boolean', 'null', 'undefined'].includes(shape.text))
    return shape.text === (value === null ? 'null' : typeof value)
  if (shape.kind !== 'union')
    return undefined
  const results = shape.members?.map(member => accepts(member, value)) ?? []
  if (results.includes(true))
    return true
  return results.length && !results.includes(undefined) ? false : undefined
}

export function inspectExample(draft: Pick<ExampleDraft, 'files' | 'componentIds'>, manifest?: ComponentManifest, inferAssociations = false) {
  const issues: Issue[] = []
  const found = new Set<string>()
  const checked = new Set<string>()
  const dependencies = new Set<string>()
  const components = new Map(manifest?.components.map(component => [component.id, component]))
  const entry = new Map<string, ComponentRecord | null>()
  for (const component of components.values()) {
    for (const item of component.exports.filter(item => item.importPath)) {
      const key = JSON.stringify([item.importPath, item.name])
      const previous = entry.get(key)
      entry.set(key, previous === undefined || previous?.id === component.id ? component : null)
    }
  }

  function check(component: ComponentRecord, uses: Observed, issue: IssueWriter) {
    found.add(component.id)
    const missing = incompleteApi(component)
    if (!checked.has(component.id) && (missing.length || component.extraction.status === 'failed')) {
      const details = missing.length ? `（${missing.join('、')}）` : ''
      issue('warning', 'INCOMPLETE_COMPONENT_KNOWLEDGE', `${component.name} 的组件知识尚不完整${details}，本次仅检查已确认的 API，不能据此确认完整用法。`, uses.line)
    }
    checked.add(component.id)
    const props = new Map(component.props.map(prop => [camel(prop.name), prop]))
    const events = new Set(component.events.map(event => camel(event.name)))
    const unknownSeverity = (section: 'props' | 'slots') => component.extraction.status === 'failed' || missing.includes(section) || missing.includes('types') ? 'warning' : 'error'
    for (const { name, value } of uses.props) {
      const prop = props.get(camel(name))
      if (!prop && !globalAttr.test(name))
        issue(unknownSeverity('props'), 'UNKNOWN_PROP', `${component.name} 的索引没有 Props ${name}。`, uses.line)
      if (prop && value !== undefined && accepts(prop.type.shape, value) === false)
        issue('error', 'PROP_LITERAL_TYPE', `${component.name}.${prop.name} 不接受字面量 ${JSON.stringify(value).slice(0, 80)}。`, uses.line)
    }
    for (const name of uses.events) {
      if (!events.has(camel(name)))
        issue('warning', 'UNKNOWN_EVENT', `${component.name} 的索引没有事件 ${name}，请确认是否为原生透传。`, uses.line)
    }
    for (const name of uses.slots) {
      if (component.slots.some(slot => !slot.dynamic && slot.name === name))
        continue
      if (component.slots.some(slot => slot.dynamic))
        issue('warning', 'DYNAMIC_SLOT', `${component.name} 支持动态插槽，请核对 ${name} 是否与实际配置一致。`, uses.line)
      else
        issue(name === 'default' ? 'warning' : unknownSeverity('slots'), 'UNKNOWN_SLOT', `${component.name} 的索引没有插槽 ${name}。`, uses.line)
    }
    if (uses.spread) {
      issue('warning', 'DYNAMIC_BINDING', `${component.name} 使用了动态绑定，只检查静态可见的 API。`, uses.line)
    }
    else {
      const provided = new Set(uses.props.map(prop => camel(prop.name)))
      for (const prop of component.props.filter(prop => prop.required && !provided.has(camel(prop.name))))
        issue('error', 'MISSING_REQUIRED_PROP', `${component.name} 缺少必填 Props ${prop.name}。`, uses.line)
    }
  }

  function fileContent(file: ExampleFile) {
    return file.encoding === 'utf8' ? file.content : new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(file.content, 'base64'))
  }

  for (const file of draft.files.filter(file => codePath.test(file.path))) {
    const issue: IssueWriter = (severity, code, message, line) => {
      if (issues.length < 240)
        issues.push({ severity, code, message, path: file.path, line })
    }
    const bindings = new Map<string, ComponentRecord>()
    const imported = new Set<string>()
    const namespaces = new Map<string, string>()

    function script(content: string, filename: string, offset = 0) {
      const source = ts.createSourceFile(filename, content, ts.ScriptTarget.Latest, true)
      const lineOf = (node: ts.Node) => offset + source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1
      const diagnostics = ts.transpileModule(content, { fileName: filename, reportDiagnostics: true, compilerOptions: { jsx: ts.JsxEmit.Preserve, target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext } }).diagnostics ?? []
      for (const diagnostic of diagnostics.filter(item => item.category === ts.DiagnosticCategory.Error)) {
        issue('error', `TS_${diagnostic.code}`, ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'), offset + source.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1)
      }
      for (const statement of source.statements.filter(ts.isImportDeclaration)) {
        if (!ts.isStringLiteral(statement.moduleSpecifier))
          continue
        const module = statement.moduleSpecifier.text
        const clause = statement.importClause
        if (clause?.isTypeOnly)
          continue
        if (module.startsWith('.')) {
          const target = posix.normalize(posix.join(posix.dirname(file.path), module))
          if (!draft.files.some(candidate => candidate.path === target || candidate.path.replace(/\.[^./]+$/, '') === target || candidate.path.replace(/\/index\.[^./]+$/, '') === target))
            issue('warning', 'LOCAL_IMPORT_NOT_IN_EXAMPLE', `示例包中没有可确认的相对模块 ${module}。`, lineOf(statement))
        }
        else if (module.length <= 200 && !nativeImports.has(module)) {
          dependencies.add(module)
        }
        const bind = (local: string, name: string) => {
          imported.add(alias(local))
          const match = entry.get(JSON.stringify([module, name]))
          if (match) {
            bindings.set(alias(local), match)
            found.add(match.id)
          }
          else if (manifest && components.size && [...components.values()].some(item => item.name === name || item.name === local)) {
            issue('warning', 'UNCONFIRMED_COMPONENT_IMPORT', `无法在索引中确认 ${module} 的导出 ${name}。`, lineOf(statement))
          }
        }
        if (clause?.name)
          bind(clause.name.text, 'default')
        if (clause?.namedBindings && ts.isNamedImports(clause.namedBindings)) {
          for (const element of clause.namedBindings.elements.filter(item => !item.isTypeOnly))
            bind(element.name.text, (element.propertyName ?? element.name).text)
        }
        if (clause?.namedBindings && ts.isNamespaceImport(clause.namedBindings))
          namespaces.set(clause.namedBindings.name.text, module)
      }

      function visit(node: ts.Node) {
        if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
          const name = node.tagName.getText(source)
          const [namespace, exportName] = name.split('.')
          const module = exportName && namespaces.get(namespace)
          const component = bindings.get(alias(name)) ?? (module ? entry.get(JSON.stringify([module, exportName])) : undefined)
          if (component) {
            const uses: Observed = { props: [], events: [], slots: [], spread: false, line: lineOf(node) }
            for (const attribute of node.attributes.properties) {
              if (ts.isJsxSpreadAttribute(attribute)) {
                uses.spread = true
                continue
              }
              const key = attribute.name.getText(source)
              const value = attribute.initializer
              const expr = value && ts.isJsxExpression(value) ? value.expression : undefined
              if (key === 'v-slots' && expr && ts.isObjectLiteralExpression(expr)) {
                uses.slots.push(...expr.properties.flatMap(property => property.name && (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name)) ? [property.name.text] : []))
              }
              else if (/^on[A-Z]/.test(key)) {
                uses.events.push(key[2].toLowerCase() + key.slice(3))
              }
              else if (key.startsWith('v-')) {
                uses.spread = true
              }
              else {
                uses.props.push({ name: key, value: !value ? true : ts.isStringLiteral(value) ? value.text : valueOf(expr) })
              }
            }
            if (ts.isJsxOpeningElement(node) && node.parent.children.some(child => !ts.isJsxText(child) || child.text.trim()))
              uses.slots.push('default')
            check(component, uses, issue)
          }
        }
        ts.forEachChild(node, visit)
      }
      visit(source)
    }

    try {
      const content = fileContent(file)
      if (!/\.vue$/i.test(file.path)) {
        script(content, file.path)
        continue
      }
      const { descriptor: { script: main, scriptSetup, template }, errors } = parseSfc(content, { filename: file.path })
      for (const error of errors)
        issue('error', 'VUE_SFC', typeof error === 'string' ? error : error.message, typeof error !== 'string' && 'loc' in error ? error.loc?.start.line : undefined)
      for (const block of [main, scriptSetup]) {
        if (block)
          script(block.content, `embedded.${block.lang ?? 'js'}`, block.loc.start.line - 1)
      }
      if (!template)
        continue
      if (template.lang && template.lang !== 'html') {
        issue('warning', 'TEMPLATE_LANGUAGE', `模板语言 ${template.lang} 无法通过 Vue HTML AST 检查。`)
        continue
      }
      const ast = parseTemplate(template.content, { onError: error => issue('error', 'VUE_TEMPLATE', error.message, template.loc.start.line + (error.loc?.start.line ?? 1) - 1) })
      function visitTemplate(node: RootNode | ElementNode) {
        if (node.type === 1) {
          const component = bindings.get(alias(node.tag))
          const line = template!.loc.start.line + node.loc.start.line - 1
          if (component) {
            const uses: Observed = { props: [], events: [], slots: [], spread: false, line }
            function read(prop: AttributeNode | DirectiveNode) {
              if (prop.type === 6) {
                uses.props.push({ name: prop.name, value: prop.value?.content })
                return
              }
              const argument = prop.arg?.type === 4 && prop.arg.isStatic ? prop.arg.content : undefined
              const expression = prop.exp?.type === 4 ? prop.exp.content : undefined
              if (prop.name === 'bind' || prop.name === 'on') {
                if (!argument)
                  uses.spread = true
                else if (prop.name === 'bind')
                  uses.props.push({ name: argument, value: literal(expression) })
                else
                  uses.events.push(argument)
              }
              if (prop.name === 'model') {
                const model = argument ?? 'modelValue'
                if (prop.arg && !argument) {
                  uses.spread = true
                }
                else {
                  uses.props.push({ name: model })
                  uses.events.push(`update:${model}`)
                }
              }
              if (prop.name === 'slot') {
                if (prop.arg && !argument)
                  uses.spread = true
                else
                  uses.slots.push(argument ?? 'default')
              }
            }
            node.props.forEach(read)
            let defaultContent = false
            for (const child of node.children) {
              const slot = child.type === 1 && child.tag === 'template' ? child.props.find(item => item.type === 7 && item.name === 'slot') : undefined
              if (slot)
                read(slot)
              else if (child.type !== 3 && (child.type !== 2 || child.content.trim()))
                defaultContent = true
            }
            if (defaultContent && !uses.slots.includes('default'))
              uses.slots.push('default')
            check(component, uses, issue)
          }
          else if (/^[A-Z]/.test(node.tag) && !imported.has(alias(node.tag)) && !['Transition', 'TransitionGroup', 'KeepAlive', 'Suspense', 'Teleport'].includes(node.tag)) {
            issue('warning', 'COMPONENT_WITHOUT_STATIC_IMPORT', `无法静态追踪标签 ${node.tag} 的组件导入。`, line)
          }
          if (node.tag === 'component')
            issue('warning', 'DYNAMIC_COMPONENT', '动态组件的 API 需要人工确认。', line)
        }
        for (const child of node.children) {
          if (child.type === 1)
            visitTemplate(child)
        }
      }
      visitTemplate(ast)
    }
    catch {
      issue('error', 'SOURCE_UNREADABLE', '源码不是有效的 UTF-8 或无法完成静态分析。')
    }
  }

  const associated = inferAssociations ? new Set([...draft.componentIds, ...found]) : draft.componentIds
  for (const id of associated) {
    if (!components.has(id))
      issues.push({ severity: 'warning', code: 'RELATED_COMPONENT_MISSING', message: `当前索引缺少组件 ${id}。` })
    else if (!checked.has(id))
      issues.push({ severity: 'warning', code: 'RELATED_COMPONENT_NOT_RENDERED', message: `未在可分析的代码中确认 ${components.get(id)!.name} 的渲染。` })
  }
  const state = issues.some(item => item.severity === 'error') ? 'failed' : issues.length ? 'issues' : checked.size ? 'passed' : 'unverified'
  const validation: ValidationResult = { state, at: new Date().toISOString(), checked: [...checked], issues }
  return { validation, componentIds: [...found], dependencies: [...dependencies] }
}
