export type {
  ComponentManifest,
  ComponentRecord,
  ComponentRelation,
  Diagnostic,
  ExampleRecord,
  ExportRecord,
  SourceRange,
  TypeDefinition,
  TypeShape,
  TypeUse,
} from './schemas/manifest'
export { componentManifestJsonSchema, componentTypeReferences, manifestSchema, schemaVersion, validateManifest } from './schemas/manifest'
export {
  componentSchema,
  diagnosticSchema,
  eventSchema,
  exampleSchema,
  exportSchema,
  extractionSchema,
  frameworkSchema,
  projectSchema,
  propSchema,
  relationSchema,
  slotSchema,
  typeDefinitionSchema,
} from './schemas/manifest'
export { ComponentKnowledge, statistics } from './services/knowledge'
export type { KnowledgeOptions, ListOptions } from './services/knowledge'
export { builtInExcludedDirectories } from './services/project-files'
export type { ScanProgress } from './services/scan'
