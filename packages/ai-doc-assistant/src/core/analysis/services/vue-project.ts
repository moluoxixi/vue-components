import type { Diagnostic } from '../schemas/manifest'
import type { Project } from './project'
import ts from 'typescript'
import { collectDocumentation } from './documentation'
import { collectUsage } from './examples'
import { buildModuleGraph } from './modules'
import { digest } from './project-files'
import { createVueAnalyzer } from './vue-analyzer'

export function prepareVueProject(project: Project, diagnostics: Diagnostic[], analyzedAt: string) {
  const graph = buildModuleGraph(project, diagnostics)
  const { examples, dependencies, conditionalExamples, attrsForwarding } = collectUsage(project, graph)
  const documentation = collectDocumentation(project, graph)
  const analyzer = createVueAnalyzer(project, graph.candidates.values(), analyzedAt)
  const scripts = Object.fromEntries(Array.from(graph.modules.values()).flatMap(({ file, descriptor }) => {
    if (!descriptor)
      return []
    const blocks = [descriptor.script, descriptor.scriptSetup].map(block => block ? [block.attrs, block.content] : null)
    return [[project.files.get(file)!.path, digest(JSON.stringify(blocks))]]
  }))

  function expandAffected(affected: Set<string>) {
    const dependents = new Map<string, string[]>()
    for (const [path, module] of graph.modules) {
      const file = project.files.get(path)!.path
      for (const unit of module.units) {
        for (const dependency of ts.preProcessFile(unit.ast.text, true, true).importedFiles) {
          const target = graph.resolveModule(path, dependency.fileName)
          if (!target)
            continue
          const relative = project.files.get(target)!.path
          const sources = dependents.get(relative) ?? []
          sources.push(file)
          dependents.set(relative, sources)
        }
      }
    }
    for (const path of affected) {
      for (const dependent of dependents.get(path) ?? [])
        affected.add(dependent)
    }
  }

  return {
    candidates: graph.candidates,
    examples,
    dependencies,
    conditionalExamples,
    attrsForwarding,
    documentation,
    scripts,
    expandAffected,
    analyze: analyzer.analyze,
    dispose: analyzer.dispose,
    fallbackName: graph.fallbackName,
  }
}
