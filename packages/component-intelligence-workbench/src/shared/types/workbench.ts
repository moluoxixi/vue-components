import type { ChatProgressEvent } from '@moluoxixi/ai-chat/protocol'
import type { ComponentKnowledge, ComponentManifest, ComponentRecord, Diagnostic, ExampleRecord, ScanProgress, SourceRange } from '@moluoxixi/ai-doc-assistant'
import type { EditorId } from '@moluoxixi/open-in-editor/preferences'
import type { ExampleAsset, ExampleVersion, TransferInput, ValidationResult } from '../services/asset-schema.js'

export interface Page<T> { items: T[], total: number, offset: number, limit: number }
export interface RegisteredProject { id: string, directory: string, name: string, excludes: string[] }
export type KnowledgeInfo = ReturnType<ComponentKnowledge['getProjectInfo']>
export type ScanResult = ReturnType<ComponentKnowledge['scanProject']>
export interface ScanJob {
  id: string
  mode: 'full' | 'incremental'
  status: 'queued' | 'running' | 'done' | 'failed'
  startedAt: string
  finishedAt?: string
  duration?: number
  progress?: ScanProgress
  result?: ScanResult
  error?: string
}
export interface ScanPreflight {
  root: string
  directory: string
  vue: 'found' | 'outside' | 'missing' | 'unknown'
  typescript: ScanPreflight['vue']
  workspace: { kind: 'pnpm' | 'workspaces' | 'packages', path: string } | null
  configurations: string[]
  unresolvedVue: number
  automaticExcludes: string[]
}
export interface ProjectOverview {
  registration: RegisteredProject
  preflight?: ScanPreflight
  info: KnowledgeInfo | null
  indexError?: string
  history: ScanJob[]
  diagnostics: Diagnostic[]
  recentComponents: { id: string, name: string, status: 'added' | 'updated' | 'removed' }[]
  assetCount: number
  aiAssetCount: number
  publicComponents: number
  recentAssets: AssetSummary[]
  delivery: DeliveryPreferences & { connected: boolean }
}
export interface DeliveryPreferences { excludedComponents: string[], exampleVersions: Record<string, string> }
export interface EditorPreferences { order: EditorId[] }
export interface SourceReference { path: string, start: number, end: number }
export type DeliveryChoice = { kind: 'component', id: string, provided: boolean } | { kind: 'example', id: string, version: string | null }
export interface ComponentSummary extends Pick<ComponentRecord, 'id' | 'name' | 'packageName' | 'description' | 'directory' | 'visibility' | 'format' | 'source'> {
  importPaths: string[]
  props: number
  events: number
  slots: number
  exposed: number
  undocumented: number
  examples: number
  savedExamples: number
  /** null if the component is internal, unconfirmed or excluded from publication. */
  documentationExamples: number | null
  status: ComponentRecord['extraction']['status']
}
export interface DiagnosticEntry extends Diagnostic {
  componentName?: string
  /** One named declaration at the exact source range, when unambiguous. */
  declaration?: string
}
export type ComponentDetail = Omit<ReturnType<ComponentKnowledge['getComponent']>, 'diagnostics'> & {
  diagnostics: DiagnosticEntry[]
  savedExamples: number
  selectedVersions: { id: string, name: string, number: number, version: string }[]
}
export interface ComponentPage extends Page<ComponentSummary> { directories: string[] }
export type TypeSummary = Pick<ComponentManifest['types'][number], 'id' | 'name' | 'kind' | 'description' | 'source'>
export type RealExampleSummary = Omit<ExampleRecord, 'code'> & { componentId: string, componentName: string }
export interface GraphNode { id: string, label: string, kind: 'component' | 'type' | 'export' | 'example', link?: string, source?: SourceRange }
export interface GraphEdge {
  from: string
  to: string
  kind: 'exports' | 'imports' | 'renders' | 'forwards-attrs' | 'usage' | 'composition' | 'type'
  source: SourceRange
  otherEvidence?: SourceRange[]
}
export interface GraphData { nodes: GraphNode[], edges: GraphEdge[], omitted: number }
export interface AssistantContext {
  label?: string
  component?: string
  section?: 'props' | 'events' | 'slots' | 'exposed' | 'relations'
  member?: string
  type?: string
  example?: { component: string, id: string }
  asset?: { id: string, version?: string }
}
export interface GeneratedExample { token: string, draft: ExampleVersion['draft'], validation: ValidationResult, fingerprint: string }
export type AssistantEvent = ChatProgressEvent | { type: 'example', example: GeneratedExample } | { type: 'done' } | { type: 'error', message: string }
export type AssetImpact = 'current' | 'changed' | 'missing' | 'unverified'
export interface AssetSummary extends Pick<ExampleAsset, 'id' | 'createdAt' | 'updatedAt' | 'origin' | 'importedFrom'> {
  name: string
  description: string
  componentIds: string[]
  category: string
  tags: string[]
  favorite: boolean
  version: number
  validation: ValidationResult['state']
  impact: AssetImpact
  preview: string
}
export interface AssetDetails { asset: ExampleAsset, impact: AssetImpact, changed: string[], missing: string[] }
export interface AssetPage extends Page<AssetSummary> { categories: string[], tags: string[], componentNames: Record<string, string> }
export interface ImportPreview {
  fingerprint: string
  format: TransferInput['format']
  files: number
  examples: number
  added: number
  duplicates: number
  conflicts: number
  unknown: string[]
  items: { name: string, status: 'new' | 'duplicate' | 'conflict', missing: string[], componentIds: string[], unidentified: boolean, ambiguity?: 'multiple-targets' | 'shared-target' }[]
}
export interface LocalBackup { id: string, path: string, createdAt: string, count: number }
export interface RecoveryPreview { fingerprint: string, incoming: number, added: number, total: number }
export interface StorageInfo { mode: 'sqlite' | 'files', fileDirectory: string, sqlitePath: string, count: number }
export interface ProjectList { root: string, projects: (RegisteredProject & { indexed: boolean })[], excludedDirectories: string[] }
