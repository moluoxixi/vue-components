import type { ComponentRecord, Diagnostic, SourceRange, TypeDefinition } from '../schemas/manifest'
import { byName } from './project-files'

export interface AttrsForwarding {
  source: SourceRange
  binding: SourceRange
  evidence: SourceRange[]
  expression: string
  confirmed: boolean
  fallthrough: 'enabled' | 'disabled' | 'unknown'
  reason?: string
  target:
    | { kind: 'local', id: string }
    | { kind: 'external', importPath: string, exportName: string, version: string | null }
    | { kind: 'unresolved', label: string }
}

/** These diagnostics describe the projection, rather than the underlying Vue analysis. */
export function isForwardingDiagnostic(diagnostic: Diagnostic) {
  return diagnostic.code.startsWith('ATTRS_FORWARDING_')
}

function camelize(name: string) {
  return name.replace(/-([a-z])/g, (_, letter: string) => letter.toUpperCase())
}

function listener(name: string) {
  const event = camelize(name)
  return `on${event.charAt(0).toUpperCase()}${event.slice(1)}`
}

function distinctSources(sources: SourceRange[]) {
  return Array.from(new Map(sources.map(source => [`${source.path}:${source.start.offset}:${source.end.offset}`, source])).values())
}

/**
 * Reuse the Vue checker's contracts and the existing template-use graph. No second
 * checker or type parser is needed to make a proven local $attrs path queryable.
 */
export function projectForwardedAttrs(
  components: ComponentRecord[],
  definitions: Map<string, TypeDefinition>,
  diagnostics: Diagnostic[],
  conditionalExamples: Set<string>,
  forwarding: Map<string, AttrsForwarding[]> = new Map(),
) {
  const byId = new Map(components.map(component => [component.id, component]))
  const active = new Set<string>()
  const complete = new Map<string, boolean>()

  function report(component: ComponentRecord, code: string, message: string, source: SourceRange, missing: ComponentRecord['extraction']['missing'] = ['props', 'events']) {
    diagnostics.push({ code: `ATTRS_FORWARDING_${code}`, severity: 'warning', message, componentId: component.id, source })
    if (component.extraction.status !== 'failed')
      component.extraction.status = 'partial'
    component.extraction.missing = Array.from(new Set([...component.extraction.missing, ...missing])).sort()
  }

  function merge(component: ComponentRecord): boolean {
    const previous = complete.get(component.id)
    if (previous !== undefined)
      return previous
    if (component.extraction.status === 'failed') {
      complete.set(component.id, false)
      return false
    }
    if (active.has(component.id))
      return false
    const paths = component.dependencies.filter(relation => relation.kind === 'forwards-attrs')
    const observed = forwarding.get(component.id) ?? []
    if (!paths.length && !observed.length) {
      complete.set(component.id, true)
      return true
    }
    active.add(component.id)
    let confirmed = false
    try {
      let unresolved = false
      for (const item of observed) {
        if (!item.confirmed) {
          report(component, 'UNRESOLVED_ALIAS', item.reason ?? `The runtime identity of ${item.expression} could not be confirmed as Vue attrs.`, item.binding)
          unresolved = true
        }
        else if (item.target.kind === 'external') {
          const version = item.target.version ? `@${item.target.version}` : ''
          report(component, 'EXTERNAL_TARGET', `${item.expression} is forwarded to ${item.target.exportName} from ${item.target.importPath}${version}. The external Props and Events are not indexed; undeclared input names and types remain unverified.`, item.binding)
        }
        else if (item.target.kind === 'unresolved') {
          report(component, 'TARGET_UNRESOLVED', `${item.expression} is forwarded to ${item.target.label}, whose component contract could not be resolved in this project.`, item.binding)
          unresolved = true
        }
      }
      if (paths.length > 1 || observed.length > 1) {
        report(component, 'AMBIGUOUS', 'Multiple attrs bindings or targets were found. Their contracts were not combined without a unique forwarding path.', observed[0]?.source ?? paths[0].source)
        return false
      }
      if (unresolved)
        return false
      if (!paths.length) {
        // An external boundary does not erase this component's confirmed native APIs.
        confirmed = true
        return true
      }
      const path = paths[0]
      const child = byId.get(path.to)
      const example = child?.examples.find(item => item.source.path === path.source.path
        && item.source.start.offset === path.source.start.offset && item.source.end.offset === path.source.end.offset)
      if (!child || !example || child.extraction.status === 'failed') {
        report(component, 'UNAVAILABLE', 'The local $attrs target has no usable component contract or exact template-use evidence.', path.source)
        return false
      }
      const matchesAttrs = (prop: typeof example.props[number]) => prop.name === '*' && (observed.length
        ? observed.some(item => item.confirmed && item.binding.path === prop.source.path && item.binding.start.offset === prop.source.start.offset && item.binding.end.offset === prop.source.end.offset)
        : prop.expression === '$attrs')
      const attrs = example.props.filter(matchesAttrs)
      const dynamic = example.props.some(prop => prop.name.startsWith('[') || (prop.name === '*' && !matchesAttrs(prop)))
        || example.events.some(event => event.name === '*' || event.name.startsWith('['))
      if (dynamic || attrs.length !== 1) {
        report(component, 'DYNAMIC_BINDING', 'Additional dynamic bindings can override forwarded attributes or listeners. The child contract was not projected.', path.source)
        return false
      }
      if (!merge(child)) {
        report(component, 'UNRESOLVED_CHAIN', 'The local $attrs path contains a cycle or an unresolved nested forwarding target. No child contract was projected.', path.source)
        return false
      }

      // Declared parent inputs are consumed by Vue, so they never remain in $attrs.
      // Automatic attrs fallthrough is applied after render, so a proven component
      // root treats every explicit binding as a fallback, regardless of its order.
      const consumedProps = new Set(component.props.map(prop => camelize(prop.name)))
      const fallthrough = observed[0]?.fallthrough ?? 'unknown'
      const explicit = example.props.filter(prop => prop.name !== '*')
      if (fallthrough === 'unknown' && explicit.some(binding => binding.source.start.offset > attrs[0].source.start.offset
        && !consumedProps.has(camelize(binding.name)) && child.props.some(prop => camelize(prop.name) === camelize(binding.name)))) {
        report(component, 'FALLTHROUGH_UNRESOLVED', 'The root structure or inheritAttrs option could not prove whether automatic attrs fallthrough overrides explicit child bindings. Those prop inputs remain unverified.', path.source, ['props'])
      }
      const fallbacks = new Map(example.props.filter(prop => prop.name !== '*'
        && (fallthrough === 'enabled' || prop.source.start.offset < attrs[0].source.start.offset)).map(prop => [camelize(prop.name), prop]))
      const excludedProps = new Set([
        ...consumedProps,
        ...explicit.filter(prop => fallthrough !== 'enabled' && prop.source.start.offset > attrs[0].source.start.offset).map(prop => camelize(prop.name)),
      ])
      const mergedProps = child.props.filter(prop => !consumedProps.has(camelize(prop.name))
        && (['class', 'style'].includes(prop.name) || /^on[^a-z]/.test(prop.name))
        && example.props.some(binding => camelize(binding.name) === camelize(prop.name)))
      if (mergedProps.length) {
        for (const prop of mergedProps)
          excludedProps.add(camelize(prop.name))
        report(component, 'MERGED_PROP_BINDING', `Explicit ${mergedProps.map(prop => prop.name).join(', ')} bindings have Vue merge semantics. Their forwarded prop contracts were left unresolved; inspect the binding evidence.`, path.source, ['props'])
      }
      const excludedEvents = new Set(component.events.map(event => camelize(event.name)))
      for (const event of component.events) {
        excludedProps.add(listener(event.name))
        excludedProps.add(`${listener(event.name)}Once`)
      }
      const conditional = conditionalExamples.has(example.id)
      const conditionalRequired: string[] = []
      const suppliedDefaults: string[] = []
      const forwardedProps = child.props.filter(prop => !excludedProps.has(camelize(prop.name))).map((prop) => {
        const fallback = fallbacks.get(camelize(prop.name))
        if (fallback)
          suppliedDefaults.push(prop.name)
        if (conditional && prop.required && !fallback)
          conditionalRequired.push(prop.name)
        const { defaultSource, ...original } = prop
        return {
          ...original,
          ...(!fallback && defaultSource && { defaultSource }),
          origin: 'forwarded' as const,
          required: prop.required && !conditional && !fallback,
          default: fallback ? null : prop.default,
          source: distinctSources([...prop.source, ...fallback ? [fallback.source] : [], ...observed.flatMap(item => item.evidence), path.source]),
        }
      })
      // Vue merges child listeners with $attrs listeners instead of replacing them.
      // Only the wrapper's own declarations consume these listeners before forwarding.
      const forwardedEvents = child.events.filter(event => !excludedEvents.has(camelize(event.name))
        && !consumedProps.has(listener(event.name))).map(event => ({
        ...event,
        origin: 'forwarded' as const,
        source: distinctSources([...event.source, ...observed.flatMap(item => item.evidence), path.source]),
      }))
      component.props.push(...forwardedProps)
      component.events.push(...forwardedEvents)

      // Only attach the definitions needed by the projected APIs, not the child's
      // unrelated slot/expose contracts. The shared type graph already owns closure.
      const ids = new Set(component.types)
      const uses = [
        ...forwardedProps.map(prop => prop.type),
        ...forwardedEvents.flatMap(event => [event.type, ...event.signatures.flat().map(parameter => parameter.type)]),
      ]
      const pending = uses.flatMap(type => type.references.flatMap(ref => ref.id ? [ref.id] : []))
      while (pending.length) {
        const id = pending.pop()!
        if (ids.has(id))
          continue
        const definition = definitions.get(id)
        if (!definition)
          continue
        ids.add(id)
        pending.push(...definition.references.flatMap(ref => ref.id ? [ref.id] : []))
      }
      component.types = Array.from(ids).sort(byName)
      if (conditionalRequired.length) {
        report(component, 'CONDITIONAL_REQUIRED', `The conditional $attrs target requires ${conditionalRequired.join(', ')} when rendered. These inputs are not marked unconditionally required on the wrapper.`, path.source, ['props'])
      }
      if (suppliedDefaults.length) {
        report(component, 'DEFAULT_UNCONFIRMED', `The wrapper supplies ${suppliedDefaults.join(', ')} and callers can override them. Child defaults do not describe these wrapper expressions; inspect the binding evidence.`, path.source, ['props'])
      }
      const childMissing = child.extraction.missing.filter(item => ['props', 'events', 'types', 'sources'].includes(item))
      if (childMissing.length)
        report(component, 'TARGET_PARTIAL', `Forwarded APIs retain the target's incomplete extraction evidence. Inspect ${child.id} and its diagnostics before relying on the complete contract.`, path.source, childMissing)
      confirmed = true
      return true
    }
    finally {
      active.delete(component.id)
      complete.set(component.id, confirmed)
    }
  }

  components.forEach(merge)
}
