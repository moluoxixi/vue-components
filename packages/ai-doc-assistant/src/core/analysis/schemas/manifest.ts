import { z } from 'zod'

export const schemaVersion = '1.0.0'

const id = z.string().min(1)
const position = z.strictObject({
  line: z.int().positive(),
  column: z.int().positive(),
  offset: z.int().nonnegative(),
})

export const sourceSchema = z.strictObject({ path: id, start: position, end: position }).refine(
  source => source.start.offset <= source.end.offset && source.start.line <= source.end.line
    && (source.start.line !== source.end.line || source.start.column <= source.end.column),
  'A source range must end at or after its starting position.',
)
export const diagnosticSchema = z.strictObject({
  code: id,
  severity: z.enum(['info', 'warning', 'error']),
  message: id,
  source: sourceSchema.optional(),
  componentId: id.optional(),
})

const typeKind = z.enum([
  'union',
  'intersection',
  'tuple',
  'array',
  'object',
  'function',
  'reference',
  'parameter',
  'literal',
  'primitive',
  'any',
  'unknown',
  'other',
])

export interface TypeShape {
  kind: z.infer<typeof typeKind>
  text: string
  members?: TypeShape[]
  fields?: { name: string, optional: boolean, type: TypeShape }[]
}

const shapeSchema: z.ZodType<TypeShape> = z.strictObject({
  kind: typeKind,
  text: id,
  get members(): z.ZodOptional<z.ZodArray<z.ZodType<TypeShape>>> {
    return z.array(shapeSchema).optional()
  },
  get fields() {
    return z.array(z.strictObject({ name: id, optional: z.boolean(), type: shapeSchema })).optional()
  },
})

const typeReferenceSchema = z.strictObject({
  name: id,
  kind: z.enum(['project', 'external', 'unresolved']),
  id: id.optional(),
  source: sourceSchema.optional(),
})

const typeUseSchema = z.strictObject({
  raw: z.string().nullable(),
  shape: shapeSchema,
  references: z.array(typeReferenceSchema),
})
const typeParameterSchema = z.strictObject({
  name: id,
  constraint: typeUseSchema.nullable(),
  default: typeUseSchema.nullable(),
})
export const typeDefinitionSchema = z.strictObject({
  id,
  name: id,
  kind: z.enum(['interface', 'alias', 'enum', 'class']),
  description: z.string().nullable(),
  raw: id,
  source: sourceSchema,
  typeParameters: z.array(typeParameterSchema),
  extends: z.array(typeUseSchema),
  fields: z.array(z.strictObject({
    name: id,
    optional: z.boolean(),
    description: z.string().nullable(),
    type: typeUseSchema,
    source: sourceSchema,
  })),
  references: z.array(typeReferenceSchema),
})

const member = {
  name: id,
  description: z.string().nullable(),
  type: typeUseSchema,
  source: z.array(sourceSchema),
  origin: z.enum(['direct', 'inherited', 'forwarded', 'inferred', 'unknown']),
}

const parameterSchema = z.strictObject({
  name: z.string().nullable(),
  optional: z.boolean(),
  rest: z.boolean(),
  type: typeUseSchema,
})
export const propSchema = z.strictObject({
  ...member,
  required: z.boolean(),
  default: z.string().nullable(),
  defaultSource: sourceSchema.optional(),
})
export const eventSchema = z.strictObject({ ...member, signatures: z.array(z.array(parameterSchema)) })
export const slotSchema = z.strictObject({ ...member, parameters: z.array(parameterSchema), dynamic: z.boolean() })

export const exportSchema = z.strictObject({
  name: id,
  entry: id,
  importPath: id.nullable(),
  conditions: z.array(z.string()),
  evidence: z.array(sourceSchema).min(1),
})

const observedAttribute = z.strictObject({ name: id, expression: z.string().nullable(), source: sourceSchema })
export const exampleSchema = z.strictObject({
  id,
  kind: z.enum(['story', 'demo', 'test', 'usage']),
  source: sourceSchema,
  code: id,
  binding: id,
  importPath: id.nullable(),
  props: z.array(observedAttribute),
  events: z.array(observedAttribute),
  slots: z.array(observedAttribute),
  composedWith: z.array(id),
})

export const relationSchema = z.strictObject({
  kind: z.enum(['imports', 'renders', 'forwards-attrs']),
  from: id,
  to: id,
  source: sourceSchema,
})

export const extractionSchema = z.strictObject({
  status: z.enum(['success', 'partial', 'failed']),
  missing: z.array(z.enum(['description', 'props', 'events', 'slots', 'exposed', 'exports', 'examples', 'sources', 'types'])),
  parser: id,
  parserVersion: id,
  analyzedAt: z.iso.datetime(),
})
export const componentSchema = z.strictObject({
  id,
  name: id,
  nameSource: z.enum(['declaration', 'export', 'filename']),
  packageName: id.nullable(),
  source: sourceSchema,
  directory: id,
  format: z.enum(['sfc', 'ts', 'tsx', 'js', 'jsx']),
  visibility: z.enum(['public', 'internal', 'unknown']),
  exports: z.array(exportSchema),
  description: z.string().nullable(),
  tags: z.array(id),
  typeParameters: z.array(typeParameterSchema),
  props: z.array(propSchema),
  events: z.array(eventSchema),
  slots: z.array(slotSchema),
  exposed: z.array(z.strictObject(member)),
  types: z.array(id),
  examples: z.array(exampleSchema),
  dependencies: z.array(relationSchema),
  extraction: extractionSchema,
})

export const frameworkSchema = z.strictObject({
  name: z.enum(['vue', 'react', 'unknown']),
  versionRange: z.string().nullable(),
  evidence: z.array(sourceSchema),
})

export const projectSchema = z.strictObject({
  name: id,
  root: id,
  files: z.int().nonnegative(),
  configurations: z.array(z.strictObject({
    path: id,
    baseUrl: id.nullable(),
    aliases: z.record(z.string(), z.array(z.string())),
  })),
})

export const manifestSchema = z.strictObject({
  schemaVersion: z.literal(schemaVersion),
  scope: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('project') }),
    z.strictObject({ kind: z.literal('component'), componentId: id }),
  ]),
  project: projectSchema,
  framework: frameworkSchema,
  components: z.array(componentSchema),
  types: z.array(typeDefinitionSchema),
  diagnostics: z.array(diagnosticSchema),
  extraction: z.strictObject({
    analyzedAt: z.iso.datetime(),
    fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    typescriptVersion: id,
  }),
})

export type SourceRange = z.infer<typeof sourceSchema>
export type Diagnostic = z.infer<typeof diagnosticSchema>
export type TypeUse = z.infer<typeof typeUseSchema>
export type TypeReference = z.infer<typeof typeReferenceSchema>
export type TypeParameter = z.infer<typeof typeParameterSchema>
export type TypeDefinition = z.infer<typeof typeDefinitionSchema>
export type ComponentRecord = z.infer<typeof componentSchema>
export type ExportRecord = z.infer<typeof exportSchema>
export type ExampleRecord = z.infer<typeof exampleSchema>
export type ComponentRelation = z.infer<typeof relationSchema>
export type ComponentManifest = z.infer<typeof manifestSchema>

export function componentManifestJsonSchema() {
  return {
    ...z.toJSONSchema(manifestSchema),
    $id: 'urn:component-intelligence:manifest:1.0.0',
    title: 'Component Intelligence Manifest',
  }
}

export function componentTypeReferences(component: ComponentRecord) {
  return [
    ...component.props.map(prop => prop.type),
    ...component.events.flatMap(event => [event.type, ...event.signatures.flat().map(parameter => parameter.type)]),
    ...component.slots.flatMap(slot => [slot.type, ...slot.parameters.map(parameter => parameter.type)]),
    ...component.exposed.map(member => member.type),
    ...component.typeParameters.flatMap(parameter => [parameter.constraint, parameter.default].filter(type => type !== null)),
  ].flatMap(type => type.references)
}

export function validateManifest(data: unknown): ComponentManifest {
  const manifest = manifestSchema.parse(data)
  const ids = new Set(manifest.components.map(component => component.id))
  const types = new Set(manifest.types.map(type => type.id))
  if (ids.size !== manifest.components.length || types.size !== manifest.types.length)
    throw new Error('Manifest contains duplicate component or type identities.')
  if (manifest.scope.kind === 'component' && (ids.size !== 1 || !ids.has(manifest.scope.componentId)))
    throw new Error('Manifest scope does not match the exported component.')
  for (const component of manifest.components) {
    const componentTypes = new Set(component.types)
    for (const type of componentTypes) {
      if (!types.has(type))
        throw new Error(`Missing type ${type} referenced by ${component.id}.`)
    }
    for (const reference of componentTypeReferences(component)) {
      if (reference.kind === 'project' && (!reference.id || !componentTypes.has(reference.id)))
        throw new Error(`Missing type ${reference.name} in component ${component.id}.`)
    }
    if (new Set(component.examples.map(example => example.id)).size !== component.examples.length)
      throw new Error(`Duplicate example IDs for ${component.id}.`)
    if (manifest.scope.kind === 'project') {
      for (const relation of component.dependencies) {
        if (relation.from !== component.id || !ids.has(relation.to))
          throw new Error(`Invalid component relation from ${relation.from} to ${relation.to}.`)
      }
      for (const example of component.examples) {
        if (example.composedWith.some(id => !ids.has(id)))
          throw new Error(`Unknown component in example ${example.id}.`)
      }
    }
  }
  for (const definition of manifest.types) {
    for (const reference of definition.references) {
      if (reference.kind === 'project' && (!reference.id || !types.has(reference.id)))
        throw new Error(`Missing definition for ${reference.name} referenced by ${definition.id}.`)
    }
  }
  return manifest
}
