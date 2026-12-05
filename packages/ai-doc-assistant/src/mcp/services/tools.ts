import type { ComponentKnowledge } from '../../core/analysis'
import { McpServer } from '@modelcontextprotocol/server'
import { z } from 'zod'
import {
  componentSchema,
  diagnosticSchema,
  eventSchema,
  exampleSchema,
  exportSchema,
  extractionSchema,
  frameworkSchema,
  manifestSchema,
  projectSchema,
  propSchema,
  relationSchema,
  slotSchema,
  typeDefinitionSchema,
} from '../../core/analysis'

const project = z.string().min(1).optional().describe('An indexed absolute project directory or a path relative to the configured server root. Omit to use that root.')
const component = z.string().min(1).describe('Stable component ID from list_components, or an unambiguous component name or export name.')
const componentInput = z.strictObject({ project, component })
const projectInput = z.strictObject({ project })
const id = z.string().min(1)
const count = z.int().nonnegative()
const pagination = {
  offset: count.optional().describe('Zero-based offset into the results. Defaults to 0.'),
  limit: count.min(1).max(500).optional().describe('Maximum number of records to return. Defaults to 50.'),
}
const filters = {
  ...pagination,
  visibility: componentSchema.shape.visibility.optional(),
  format: componentSchema.shape.format.optional(),
}

const info = z.strictObject({
  project: projectSchema,
  framework: frameworkSchema,
  state: z.literal('indexed'),
  extraction: manifestSchema.shape.extraction,
  stats: z.strictObject({
    components: count,
    successful: count,
    partial: count,
    failed: count,
    props: count,
    events: count,
    slots: count,
    publicImportPaths: count,
    publicExports: count,
    examples: count,
    types: count,
    typeReferences: count,
    relations: count,
    diagnostics: count,
  }),
})
const change = z.strictObject({
  mode: z.enum(['full', 'incremental', 'unchanged']),
  added: z.array(id),
  modified: z.array(id),
  removed: z.array(id),
  parsed: count,
  reused: count,
  components: z.strictObject({ added: z.array(id), updated: z.array(id), removed: z.array(id) }),
})
const scan = info.extend({ changes: change })
const summary = componentSchema.pick({
  id: true,
  name: true,
  packageName: true,
  format: true,
  visibility: true,
  description: true,
  source: true,
  tags: true,
  extraction: true,
}).extend({ importPaths: z.array(id) })

function paged<T extends z.ZodType>(item: T) {
  return z.strictObject({ items: z.array(item), total: count, offset: count, limit: count })
}

function api<T extends z.ZodType>(item: T) {
  return z.strictObject({
    componentId: id,
    items: z.array(item),
    types: z.array(typeDefinitionSchema),
    diagnostics: z.array(diagnosticSchema),
    extraction: extractionSchema,
  })
}

export function componentMcpServer(knowledge: ComponentKnowledge) {
  const server = new McpServer({ name: 'component-intelligence', version: '1.0.0' }, {
    instructions: 'Scan a Vue project with scan_project or refresh_project. Search or list components first to obtain stable IDs, then query only the API details, real examples or type definitions you need. Source paths and offsets are relative to the indexed project. Use get_analysis_diagnostics to investigate incomplete results.',
  })

  function tool<I extends z.ZodObject, O extends z.ZodObject>(
    name: string,
    description: string,
    inputSchema: I,
    outputSchema: O,
    run: (input: z.output<I>) => unknown,
    writes = false,
  ) {
    server.registerTool<z.ZodObject, z.ZodObject>(name, {
      inputSchema,
      outputSchema,
      description,
      annotations: { readOnlyHint: !writes, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    }, async (input) => {
      try {
        const result = outputSchema.parse(run(input as z.output<I>)) as Record<string, unknown>
        return { structuredContent: result, content: [{ type: 'text' as const, text: JSON.stringify(result) }] }
      }
      catch (error) {
        const text = error instanceof Error ? error.message : String(error)
        return { isError: true, content: [{ type: 'text' as const, text }] }
      }
    })
  }

  tool('scan_project', 'Analyze Vue source in an allowed directory and build its knowledge index. Omit force to reuse unchanged analysis.', projectInput.extend({ force: z.boolean().optional().describe('Rebuild all metadata even when project inputs are unchanged.') }), scan, input => knowledge.scanProject(input.project, input.force), true)
  tool('refresh_project', 'Refresh an index after source, types, exports or examples change. Returns added, modified and removed paths and component IDs.', projectInput, scan, input => knowledge.refreshProject(input.project), true)
  tool('get_project_info', 'Read the indexed framework, TypeScript configurations, scan fingerprint and coverage statistics.', projectInput, info, input => knowledge.getProjectInfo(input.project))
  tool('list_components', 'List indexed components with stable IDs, source locations, visibility and confirmed public import paths.', projectInput.extend(filters), paged(summary), ({ project, ...options }) => knowledge.listComponents(project, options))
  tool('search_components', 'Find components by names, export aliases, descriptions, tags or prop names. Each query term must match.', projectInput.extend({ ...filters, query: z.string().min(1).describe('Space-separated search terms.') }), paged(summary), ({ project, query, ...options }) => knowledge.searchComponents(query, project, options))
  tool('get_component', 'Read the complete component record, reachable type definitions and analysis diagnostics.', componentInput, z.strictObject({ component: componentSchema, types: z.array(typeDefinitionSchema), diagnostics: z.array(diagnosticSchema) }), input => knowledge.getComponent(input.component, input.project))
  tool('get_component_props', 'Read prop names, required flags, defaults, type trees, type definitions and declaration locations.', componentInput, api(propSchema), input => knowledge.componentApi(input.component, 'props', input.project))
  tool('get_component_events', 'Read event names, signatures, parameter types, declarations and related types.', componentInput, api(eventSchema), input => knowledge.componentApi(input.component, 'events', input.project))
  tool('get_component_slots', 'Read named and indexed slots, scope parameters, related types and declaration evidence.', componentInput, api(slotSchema), input => knowledge.componentApi(input.component, 'slots', input.project))
  tool('get_type_definition', 'Resolve a type name or ID and get its raw declaration, generic constraints, inheritance and linked definitions. Supply component to disambiguate names.', z.strictObject({ project, component: component.optional(), type: id.describe('A type ID or unambiguous type name.') }), z.strictObject({
    type: typeDefinitionSchema,
    referencedTypes: z.array(typeDefinitionSchema),
    referencedBy: z.strictObject({ types: z.array(id), components: z.array(id) }),
  }), input => knowledge.getTypeDefinition(input.type, input.project, input.component))

  tool('list_component_examples', 'List observed stories, demos, tests and usage with source evidence. Use the example ID to retrieve its exact snippet.', componentInput.extend(pagination), paged(exampleSchema.omit({ code: true })).extend({ componentId: id }), ({ component, project, ...options }) => knowledge.listExamples(component, project, options))
  tool('get_component_example', 'Read a real usage snippet and the observed attributes, events, slots and source range.', componentInput.extend({ exampleId: id.describe('Exact example ID returned by list_component_examples.') }), z.strictObject({ componentId: id, example: exampleSchema }), input => knowledge.getExample(input.component, input.exampleId, input.project))
  tool('get_component_relations', 'Get public and internal exports, imports, rendering and attribute-forwarding edges, reverse edges and usage sites.', componentInput, z.strictObject({
    componentId: id,
    exports: z.array(exportSchema),
    dependencies: z.array(relationSchema),
    referencedBy: z.array(relationSchema),
    usedIn: z.array(exampleSchema.pick({ id: true, kind: true, source: true, composedWith: true })),
  }), input => knowledge.getRelations(input.component, input.project))

  const scope = projectInput.extend({ component: component.optional() })
  tool('get_manifest', 'Read the versioned Manifest as structured data. Supply component to return its scoped Manifest and reachable type definitions.', scope, manifestSchema, input => knowledge.getManifest(input.project, input.component))
  tool('get_analysis_diagnostics', 'Inspect unresolved exports and types, parser failures and incomplete evidence. Omit component to include project-level diagnostics.', scope.extend(pagination), paged(diagnosticSchema), ({ project, component, ...options }) => knowledge.getDiagnostics(project, component, options))
  tool('export_manifest', 'Return portable Manifest JSON and its suggested filename so the caller can save it. Supply component for a scoped export.', scope, z.strictObject({ schemaVersion: id, filename: id, mediaType: z.literal('application/json'), json: id }), input => knowledge.exportManifest(input.project, input.component))
  return server
}
