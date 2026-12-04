import type { DesignerLocaleOptions } from '@moluoxixi/config-form-designer'
import type { ProjectEmbeddedResourceRead, ProjectSummary, ProjectSurface } from '@moluoxixi/config-form-model'
import type { ComputedRef, Ref } from 'vue'

export interface ProjectImageInput {
  bytes: Uint8Array
  fileName: string
  mediaType: string
  name: string
}

export interface ProjectManagerController {
  busy: Readonly<Ref<boolean>>
  currentProject: Readonly<Ref<{ id: string } | undefined>>
  initialized: Readonly<Ref<boolean>>
  localeOptions: ComputedRef<DesignerLocaleOptions>
  projects: Readonly<Ref<ProjectSummary[]>>
  readEmbeddedResource: (input: ProjectEmbeddedResourceRead) => Promise<Uint8Array | undefined>
  deleteProject: (projectId: string) => Promise<boolean>
  duplicateProject: (projectId: string) => Promise<boolean>
  exportProject: (projectId: string) => Promise<string | undefined>
  exportProjectSource: (projectId: string) => Promise<string | undefined>
  removeProjectImage: (projectId: string) => Promise<boolean>
  renameProject: (projectId: string, name: string) => Promise<boolean>
  setProjectImage: (projectId: string, input: ProjectImageInput) => Promise<boolean>
  requestOpenProject: (projectId: string) => Promise<void>
}

export interface ProjectManagerUi {
  clearMessage: () => void
  message: Readonly<Ref<string>>
  paletteFamily: Readonly<Ref<string>>
  resolvedTheme: Readonly<Ref<string>>
}

export interface ProjectManagerProps {
  controller: ProjectManagerController
  ui: ProjectManagerUi
  readProjectHome?: (projectId: string) => Promise<ProjectSurface | undefined>
}

export interface ProjectManagerEmits {
  assistant: []
  browseTemplates: []
  create: [mode: 'json' | 'template']
  quickCreate: []
  open: [target?: 'pages']
}
