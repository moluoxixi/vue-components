import type { EditorCommand, SpawnEditorProcess } from '@moluoxixi/open-in-editor'

export type { EditorCommand, SpawnEditorProcess } from '@moluoxixi/open-in-editor'

export interface OpenInEditorPayload {
  file: string
  line: number
  column: number
}

export interface EditorCommandInput extends OpenInEditorPayload {
  editor?: string | EditorCommand
}

export interface OpenInEditorOptions {
  root: string
  allowRoots?: string[]
  editor?: string | EditorCommand
  spawn?: SpawnEditorProcess
}

export interface ResolveAllowedFileInput {
  file: string
  root: string
  allowRoots?: string[]
}
