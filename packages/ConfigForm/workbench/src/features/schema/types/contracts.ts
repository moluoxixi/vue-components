import type { DesignerLocaleOptions } from '@moluoxixi/config-form-designer'
import type { NodeSubgraph, SurfaceFieldNode } from '@moluoxixi/config-form-model'
import type { WorkbenchAdapterId } from '../../../adapters'

export interface SchemaImportDiagnostic {
  path: string
  message: string
  severity: 'error' | 'warning'
}

export interface SchemaImportPreview {
  fields: SurfaceFieldNode[]
  subgraph: NodeSubgraph
  diagnostics: SchemaImportDiagnostic[]
}

export interface SchemaImportDialogProps {
  modelValue: boolean
  adapter: WorkbenchAdapterId
  existingFields: readonly string[]
  locale?: DesignerLocaleOptions
}
