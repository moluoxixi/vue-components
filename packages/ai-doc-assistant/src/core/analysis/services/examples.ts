import type { DirectiveNode, ElementNode, TemplateChildNode } from '@vue/compiler-dom'
import type { ComponentRelation, ExampleRecord, SourceRange } from '../schemas/manifest'
import type { AttrsForwarding } from './attrs-forwarding'
import type { Candidate, ImportBinding, ModuleGraph, ScriptUnit } from './modules'
import type { Project } from './project'
// Vue compiler AST node types for text, comment, simple expression, element and directive.
import { ElementTypes, NodeTypes } from '@vue/compiler-dom'
import ts from 'typescript'
import { attrsExpressionName, attrsInheritance, collectAttrsBindings, templateBindingNames } from './attrs-bindings'
import { exampleKind, nodeRange, objectProperty, propertyName, unwrap, walk } from './modules'

import { byName } from './project-files'

type Observations = Pick<ExampleRecord, 'props' | 'events' | 'slots'>

function observations(): Observations {
  return { props: [], events: [], slots: [] }
}

function kebab(value: string) {
  return value.replace(/\B([A-Z])/g, '-$1').toLowerCase()
}

function staticArg(directive: DirectiveNode) {
  return directive.arg?.type === NodeTypes.SIMPLE_EXPRESSION
    ? directive.arg.isStatic ? directive.arg.content : `[${directive.arg.content}]`
    : '*'
}

function elementSlots(node: ElementNode, range: (start: number, end: number) => SourceRange) {
  const slots: Observations['slots'] = []
  for (const child of node.children) {
    if ((child.type === NodeTypes.TEXT && !child.content.trim()) || child.type === NodeTypes.COMMENT)
      continue
    const slot = child.type === NodeTypes.ELEMENT ? child.props.find(prop => prop.type === NodeTypes.DIRECTIVE && prop.name === 'slot') as DirectiveNode | undefined : undefined
    if (slot) {
      slots.push({ name: staticArg(slot) === '*' ? 'default' : staticArg(slot), expression: slot.exp?.loc.source ?? null, source: range(slot.loc.start.offset, slot.loc.end.offset) })
    }
    else if (!slots.some(slot => slot.name === 'default')) {
      slots.push({ name: 'default', expression: null, source: range(child.loc.start.offset, child.loc.end.offset) })
    }
  }
  return slots
}

export function collectUsage(project: Project, graph: ModuleGraph) {
  const examples = new Map<string, ExampleRecord[]>()
  const dependencies = new Map<string, ComponentRelation[]>()
  const conditionalExamples = new Set<string>()
  const attrsForwarding = new Map<string, AttrsForwarding[]>()
  const byFile = new Map<string, Candidate[]>()
  for (const candidate of graph.candidates.values()) {
    const list = byFile.get(candidate.file) ?? []
    list.push(candidate)
    byFile.set(candidate.file, list)
  }

  function relation(from: Candidate, to: Candidate, kind: ComponentRelation['kind'], source: SourceRange) {
    if (from.id === to.id)
      return
    const records = dependencies.get(from.id) ?? []
    if (!records.some(item => item.to === to.id && item.kind === kind && item.source.start.offset === source.start.offset))
      records.push({ from: from.id, to: to.id, kind, source })
    dependencies.set(from.id, records)
  }

  function target(file: string, binding: ImportBinding | undefined) {
    if (!binding)
      return undefined
    const component = graph.importTarget(file, binding)
    return component ? { component, importPath: binding.specifier } : undefined
  }

  function push(file: string, component: Candidate, source: SourceRange, binding: string, importPath: string | null, observed: Observations) {
    const id = `${source.path}:${source.start.offset}:${source.end.offset}#${component.id}`
    const items = examples.get(component.id) ?? []
    const existing = items.find(item => item.id === id)
    if (existing)
      return existing
    const example: ExampleRecord = {
      id,
      kind: exampleKind(project.files.get(file)!.path),
      source,
      code: project.files.get(file)!.text.slice(source.start.offset, source.end.offset),
      binding,
      importPath,
      ...observed,
      composedWith: [],
    }
    if (example.code) {
      items.push(example)
      examples.set(component.id, items)
    }
    return example
  }

  for (const [file, module] of graph.modules) {
    const owners = byFile.get(file) ?? []
    const ownerAt = (offset: number) => owners.filter(owner => offset >= owner.source.start.offset && offset <= owner.source.end.offset)
    for (const binding of module.imports.values()) {
      const found = target(file, binding)
      if (found) {
        for (const owner of owners)
          relation(owner, found.component, 'imports', binding.source)
      }
    }

    function templateBindings() {
      const visible = new Map<string, ImportBinding>()
      if (module.descriptor?.scriptSetup) {
        const offset = module.descriptor.scriptSetup.loc.start.offset
        for (const [name, binding] of module.imports) {
          if (binding.unit.offset === offset)
            visible.set(name, binding)
        }
        for (const [name, binding] of module.namespaceImports) {
          if (binding.unit.offset === offset)
            visible.set(name, binding)
        }
      }
      const script = module.units.find(unit => unit.offset === module.descriptor?.script?.loc.start.offset)
      if (script) {
        const exported = script.ast.statements.find(ts.isExportAssignment)
        const expr = exported && unwrap(exported.expression)
        const options = expr && (ts.isObjectLiteralExpression(expr) ? expr : ts.isCallExpression(expr) ? expr.arguments[0] : undefined)
        const registered = options && ts.isObjectLiteralExpression(options) ? objectProperty(options, 'components') : undefined
        const object = registered && ts.isPropertyAssignment(registered) ? unwrap(registered.initializer) : undefined
        if (object && ts.isObjectLiteralExpression(object)) {
          for (const item of object.properties) {
            const name = propertyName(item.name)
            const binding = ts.isShorthandPropertyAssignment(item)
              ? module.imports.get(item.name.text)
              : ts.isPropertyAssignment(item) ? graph.importedBinding(module, unwrap(item.initializer)) : undefined
            if (name && binding)
              visible.set(name, binding)
          }
        }
      }
      return visible
    }

    const template = module.descriptor?.template
    if (template?.ast) {
      const visible = templateBindings()
      const attrs = collectAttrsBindings(module, graph, project)
      const inheritance = attrsInheritance(module, graph)
      const roots = template.ast.children.filter(node => node.type !== NodeTypes.COMMENT && !(node.type === NodeTypes.TEXT && !node.content.trim()))
      const structural = (node: TemplateChildNode) => node.type === NodeTypes.ELEMENT
        && node.props.some(prop => prop.type === NodeTypes.DIRECTIVE && ['if', 'else-if', 'else', 'for'].includes(prop.name))
      function fallthrough(node: ElementNode): AttrsForwarding['fallthrough'] {
        if (inheritance.mode === 'disabled')
          return 'disabled'
        // An ordinary DOM root does not pass its inherited attrs into descendants.
        if (roots.length === 1 && roots[0] !== node && roots[0].type === NodeTypes.ELEMENT && roots[0].tagType === ElementTypes.ELEMENT)
          return 'disabled'
        if (roots.some(structural))
          return 'unknown'
        if (roots.length !== 1)
          return 'disabled'
        if (roots[0] !== node)
          return 'unknown'
        return inheritance.mode
      }
      const evidence = project.files.get(file)!
      const range = evidence.range.bind(evidence)
      const externalTargets = new Map<string, AttrsForwarding['target']>()
      function unresolvedTarget(binding: ImportBinding | undefined, tag: string): AttrsForwarding['target'] {
        if (!binding)
          return { kind: 'unresolved', label: tag }
        const key = `${binding.specifier}#${binding.name}`
        const existing = externalTargets.get(key)
        if (existing)
          return existing
        const resolved = ts.resolveModuleName(binding.specifier, file, project.configuration(file).options, project.host.sys).resolvedModule
        const external = resolved && (resolved.isExternalLibraryImport || /[\\/]node_modules[\\/]/.test(resolved.resolvedFileName))
        const target: AttrsForwarding['target'] = external
          ? { kind: 'external', importPath: binding.specifier, exportName: binding.name, version: resolved.packageId?.version ?? null }
          : { kind: 'unresolved', label: `${binding.name} from ${binding.specifier}` }
        externalTargets.set(key, target)
        return target
      }
      function visit(node: TemplateChildNode, parents: { component: Candidate, example: ExampleRecord }[], conditional = false, inheritedScope = new Set<string>()) {
        if (node.type !== NodeTypes.ELEMENT)
          return
        conditional ||= node.props.some(prop => prop.type === NodeTypes.DIRECTIVE && ['if', 'else-if', 'else', 'for'].includes(prop.name))
        const scope = new Set(inheritedScope)
        const forDirective = node.props.find(prop => prop.type === NodeTypes.DIRECTIVE && prop.name === 'for')
        if (forDirective?.type === NodeTypes.DIRECTIVE) {
          const parsed = forDirective.forParseResult
          if (!parsed)
            scope.add('*')
          for (const binding of [parsed?.value, parsed?.key, parsed?.index]) {
            if (binding) {
              const names = templateBindingNames(binding.loc.source)
              names?.forEach(name => scope.add(name))
              if (!names)
                scope.add('*')
            }
          }
        }
        const childScope = new Set(scope)
        const slotDirective = node.props.find(prop => prop.type === NodeTypes.DIRECTIVE && prop.name === 'slot')
        if (slotDirective?.type === NodeTypes.DIRECTIVE && slotDirective.exp) {
          const names = templateBindingNames(slotDirective.exp.loc.source)
          names?.forEach(name => childScope.add(name))
          if (!names)
            childScope.add('*')
        }
        const [first, member] = node.tag.split('.')
        const entry = visible.has(first) ? [first, visible.get(first)!] as const : [...visible].find(([name]) => kebab(name) === first)
        const binding = scope.has(first) || scope.has('*') || (entry && scope.has(entry[0])) ? undefined : entry?.[1]
        const imported = binding && member && binding.name === '*' ? { ...binding, name: member } : binding
        const found = target(file, imported)
        const source = range(node.loc.start.offset, node.loc.end.offset)
        const forwarding: AttrsForwarding[] = []
        if (found || node.tagType === ElementTypes.COMPONENT) {
          for (const prop of node.props) {
            if (prop.type !== NodeTypes.DIRECTIVE || prop.name !== 'bind' || staticArg(prop) !== '*' || !prop.exp)
              continue
            const expression = prop.exp.loc.source
            const name = attrsExpressionName(expression)
            if (!name || scope.has(name) || scope.has('*'))
              continue
            const proven = attrs.bindings.get(name)
              ?? (name === '$attrs' && !attrs.topLevel.has(name) ? { confirmed: true, evidence: [] } : undefined)
            if (!proven)
              continue
            forwarding.push({
              ...proven,
              evidence: [...proven.evidence, ...inheritance.evidence, ...imported ? [imported.source] : []],
              source,
              binding: range(prop.loc.start.offset, prop.loc.end.offset),
              expression,
              fallthrough: fallthrough(node),
              target: found ? { kind: 'local', id: found.component.id } : unresolvedTarget(imported, node.tag),
            })
          }
          for (const owner of ownerAt(source.start.offset)) {
            if (forwarding.length)
              attrsForwarding.set(owner.id, [...attrsForwarding.get(owner.id) ?? [], ...forwarding])
          }
        }
        const parentStack = [...parents]
        if (found) {
          const observed = observations()
          const forwards = forwarding.some(item => item.confirmed)
          for (const prop of node.props) {
            const src = range(prop.loc.start.offset, prop.loc.end.offset)
            if (prop.type === NodeTypes.ATTRIBUTE) {
              observed.props.push({ name: prop.name, expression: prop.value?.content ?? null, source: src })
            }
            else if (prop.type === NodeTypes.DIRECTIVE) {
              const expression = prop.exp?.loc.source ?? null
              const name = staticArg(prop)
              if (prop.name === 'bind') {
                observed.props.push({ name, expression, source: src })
              }
              if (prop.name === 'on')
                observed.events.push({ name, expression, source: src })
              if (prop.name === 'model') {
                const model = name === '*' ? 'modelValue' : name
                observed.props.push({ name: model, expression, source: src })
                observed.events.push({ name: `update:${model}`, expression, source: src })
              }
              if (prop.name === 'slot')
                observed.slots.push({ name: name === '*' ? 'default' : name, expression, source: src })
            }
          }
          observed.slots.push(...elementSlots(node, range))
          const example = push(file, found.component, source, node.tag, found.importPath, observed)
          if (conditional)
            conditionalExamples.add(example.id)
          for (const { component, example: parent } of parents) {
            if (component.id !== found.component.id && !parent.composedWith.includes(found.component.id))
              parent.composedWith.push(found.component.id)
          }
          parentStack.push({ component: found.component, example })
          for (const owner of ownerAt(source.start.offset)) {
            relation(owner, found.component, 'renders', source)
            if (forwards)
              relation(owner, found.component, 'forwards-attrs', source)
          }
        }
        node.children.forEach(child => visit(child, parentStack, conditional, childScope))
      }
      template.ast.children.forEach(node => visit(node, []))
    }

    function fromExpression(expression: ts.Expression) {
      const value = unwrap(expression)
      const imported = graph.importedBinding(module, value)
      const local = !imported && ts.isIdentifier(value) ? owners.find(candidate => candidate.exportName === value.text || candidate.name === value.text) : undefined
      return local ? { component: local, importPath: null } : target(file, imported)
    }

    function objectAttributes(unit: ScriptUnit, node: ts.Node | undefined, entries: Observations['props']) {
      if (!node || !ts.isObjectLiteralExpression(node))
        return
      for (const item of node.properties) {
        const name = propertyName(item.name)
        if (name || ts.isSpreadAssignment(item)) {
          entries.push({
            name: name ?? '*',
            expression: ts.isPropertyAssignment(item)
              ? item.initializer.getText()
              : ts.isSpreadAssignment(item) ? item.expression.getText() : item.getText(),
            source: nodeRange(unit, item),
          })
        }
      }
    }

    function renderUsage(unit: ScriptUnit, expression: ts.Expression, node: ts.Node, values: Observations) {
      const found = fromExpression(expression)
      if (!found)
        return
      const source = nodeRange(unit, node)
      for (const owner of ownerAt(source.start.offset))
        relation(owner, found.component, 'renders', source)
      return push(file, found.component, source, expression.getText(unit.ast), found.importPath, values)
    }

    for (const unit of module.units) {
      walk(unit.ast, (node) => {
        if (ts.isJsxSelfClosingElement(node) || ts.isJsxElement(node)) {
          const opening = ts.isJsxElement(node) ? node.openingElement : node
          if (ts.isJsxNamespacedName(opening.tagName))
            return
          const observed = observations()
          for (const attr of opening.attributes.properties) {
            const source = nodeRange(unit, attr)
            if (ts.isJsxSpreadAttribute(attr)) {
              observed.props.push({ name: '*', expression: attr.expression.getText(), source })
              continue
            }
            const name = attr.name.getText()
            const expression = attr.initializer?.getText() ?? null
            const list = /^on[A-Z]/.test(name) ? observed.events : name === 'v-slots' ? observed.slots : observed.props
            list.push({ name, expression, source })
          }
          if (ts.isJsxElement(node) && node.children.some(child => !ts.isJsxText(child) || child.getText().trim()))
            observed.slots.push({ name: 'default', expression: null, source: nodeRange(unit, node) })
          const example = renderUsage(unit, opening.tagName, node, observed)
          if (example && ts.isJsxElement(node)) {
            for (const child of node.children) {
              const tag = ts.isJsxElement(child) ? child.openingElement.tagName : ts.isJsxSelfClosingElement(child) ? child.tagName : undefined
              const target = tag && !ts.isJsxNamespacedName(tag) && fromExpression(tag)
              if (target && !example.composedWith.includes(target.component.id))
                example.composedWith.push(target.component.id)
            }
          }
        }
        if (!ts.isCallExpression(node) || !node.arguments[0])
          return
        const imported = graph.importedBinding(module, node.expression)
        if (!imported)
          return
        const test = imported.specifier === '@vue/test-utils' && ['mount', 'shallowMount'].includes(imported.name)
        const renders = imported.specifier === 'vue' && ['h', 'createVNode'].includes(imported.name)
        if (!test && !renders)
          return
        const options = node.arguments[1] && unwrap(node.arguments[1])
        const observed = observations()
        if (test && options && ts.isObjectLiteralExpression(options)) {
          const props = objectProperty(options, 'props')
          const slots = objectProperty(options, 'slots')
          objectAttributes(unit, props && ts.isPropertyAssignment(props) ? unwrap(props.initializer) : undefined, observed.props)
          objectAttributes(unit, slots && ts.isPropertyAssignment(slots) ? unwrap(slots.initializer) : undefined, observed.slots)
        }
        else {
          objectAttributes(unit, options, observed.props)
          const slots = node.arguments[2] && unwrap(node.arguments[2])
          objectAttributes(unit, slots, observed.slots)
        }
        observed.events.push(...observed.props.filter(item => /^on[A-Z]/.test(item.name)))
        observed.props = observed.props.filter(item => !/^on[A-Z]/.test(item.name))
        renderUsage(unit, node.arguments[0], node, observed)
      })

      if (exampleKind(unit.source.path) !== 'story')
        continue
      const defaultExport = unit.ast.statements.find(ts.isExportAssignment)
      if (!defaultExport)
        continue
      let meta = unwrap(defaultExport.expression)
      if (ts.isIdentifier(meta)) {
        const initializer = module.locals.get(meta.text)?.expression
        if (initializer)
          meta = unwrap(initializer)
      }
      const component = ts.isObjectLiteralExpression(meta) && objectProperty(meta, 'component')
      if (!component || !ts.isPropertyAssignment(component))
        continue
      const found = fromExpression(component.initializer)
      if (!found)
        continue
      for (const [name, value] of module.exports) {
        const expression = value.expression && unwrap(value.expression)
        if (name === 'default' || !expression || !ts.isObjectLiteralExpression(expression))
          continue
        const args = objectProperty(expression, 'args')
        const observed = observations()
        objectAttributes(unit, args && ts.isPropertyAssignment(args) ? unwrap(args.initializer) : undefined, observed.props)
        observed.events.push(...observed.props.filter(item => /^on[A-Z]/.test(item.name)))
        observed.props = observed.props.filter(item => !/^on[A-Z]/.test(item.name))
        push(file, found.component, nodeRange(unit, value.node), name, found.importPath, observed)
      }
    }
  }

  for (const list of examples.values())
    list.sort((a, b) => byName(a.source.path, b.source.path) || a.source.start.offset - b.source.start.offset)
  for (const list of dependencies.values())
    list.sort((a, b) => byName(a.source.path, b.source.path) || a.source.start.offset - b.source.start.offset)
  return { examples, dependencies, conditionalExamples, attrsForwarding }
}
