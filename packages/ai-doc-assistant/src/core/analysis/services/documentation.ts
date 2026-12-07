import type { Diagnostic, ExampleRecord, SourceRange } from '../schemas/manifest'
import type { ModuleGraph } from './modules'
import type { Project } from './project'
import { join } from 'node:path'
import { collectComponentDocumentation } from '../../../shared/documentation'
import { collectUsage } from './examples'
import { readModule } from './modules'
import { byName, documentationFile, SourceText, within } from './project-files'

export function isDocumentationDiagnostic(diagnostic: Diagnostic) {
  return diagnostic.code === 'DESCRIPTION_FROM_DOCUMENTATION' || diagnostic.code.startsWith('DOCUMENTATION_EXAMPLE_')
}

export function collectDocumentation(project: Project, graph: ModuleGraph) {
  const examples = new Map<string, ExampleRecord[]>()
  const descriptions = new Map<string, { text: string, source: SourceRange }>()
  const diagnostics: Diagnostic[] = []
  const descriptionOwners = new Map<string, Set<string>>()
  for (const candidate of graph.candidates.values()) {
    const pkg = project.packageFor(candidate.file)
    if (!pkg?.name)
      continue
    for (const entry of candidate.exports) {
      if (!entry.importPath?.startsWith(`${pkg.name}/`))
        continue
      const name = entry.importPath.slice(pkg.name.length + 1)
      if (!/^[A-Z]\w+$/.test(name))
        continue
      // This is the existing docs convention, tied to a confirmed public export.
      // Sibling implementation components never inherit a page by directory alone.
      const file = join(pkg.directory, 'src', name, 'docs', 'index.md')
      const owners = descriptionOwners.get(file) ?? new Set<string>()
      owners.add(candidate.id)
      descriptionOwners.set(file, owners)
    }
  }

  for (const [file, source] of project.files) {
    if (!documentationFile.test(file) || project.outputDirectories.some(directory => within(directory, file)))
      continue
    const content = collectComponentDocumentation(source.text)
    const owners = descriptionOwners.get(file)
    if (content.description && owners?.size === 1) {
      const id = [...owners][0]
      // Prefer the first confirmed public entry in deterministic module order.
      if (!descriptions.has(id)) {
        descriptions.set(id, {
          text: content.description.text,
          source: source.range(content.description.start, content.description.end),
        })
      }
    }

    for (const demo of content.demos) {
      if (!demo.code.trim())
        continue
      const range = source.range(demo.start, demo.end)
      if (!demo.exactSource) {
        diagnostics.push({
          code: 'DOCUMENTATION_EXAMPLE_SOURCE_UNCONFIRMED',
          severity: 'warning',
          message: 'The Vue demo contains Markdown prefixes that cannot be retained as exact Vue source.',
          source: range,
        })
        continue
      }
      const virtualFile = `${file}.${demo.start}.vue`
      const virtualSource = new SourceText(source.path, demo.code)
      const module = readModule(virtualFile, virtualSource)
      if (!module.descriptor?.script && !module.descriptor?.scriptSetup && !module.descriptor?.template) {
        diagnostics.push({
          code: 'DOCUMENTATION_EXAMPLE_FRAGMENT_SKIPPED',
          severity: 'info',
          message: 'This Vue fragment has no SFC script or template block and was not indexed as a complete example.',
          source: range,
        })
        continue
      }
      if (module.errors.length) {
        diagnostics.push({
          code: 'DOCUMENTATION_EXAMPLE_PARSE_FAILED',
          severity: 'warning',
          message: module.errors.map(error => error.replaceAll(virtualFile, source.path)).join('; '),
          source: range,
        })
        continue
      }
      // Reuse the real module graph's resolution and the existing usage collector.
      // This temporary SFC is never added to discovery or the Vue type checker.
      const files = new Map(project.files).set(virtualFile, virtualSource)
      const usage = collectUsage({ ...project, files }, { ...graph, modules: new Map([[virtualFile, module]]) })
      const used = [...usage.examples.keys()].sort(byName)
      for (const [componentId, fragments] of usage.examples) {
        const grouped = new Map<string, ExampleRecord>()
        const relocate = (item: ExampleRecord['props'][number]) => ({
          ...item,
          source: source.range(demo.start + item.source.start.offset, demo.start + item.source.end.offset),
        })
        for (const fragment of fragments) {
          const key = JSON.stringify([fragment.binding, fragment.importPath])
          let example = grouped.get(key)
          if (!example) {
            example = {
              id: `${source.path}:${demo.start}:${demo.end}#${demo.demoId}#${componentId}#${fragment.binding}#${fragment.importPath ?? ''}`,
              kind: 'demo',
              source: range,
              code: demo.code,
              binding: fragment.binding,
              importPath: fragment.importPath,
              props: [],
              events: [],
              slots: [],
              composedWith: used.filter(id => id !== componentId),
            }
            grouped.set(key, example)
          }
          for (const key of ['props', 'events', 'slots'] as const)
            example[key].push(...fragment[key].map(relocate))
        }
        const items = examples.get(componentId) ?? []
        items.push(...grouped.values())
        examples.set(componentId, items)
      }
    }
  }
  return { examples, descriptions, diagnostics }
}
