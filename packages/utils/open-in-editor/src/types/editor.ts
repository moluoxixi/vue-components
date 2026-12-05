import type { ChildProcess } from 'node:child_process'

export interface EditorLocation {
  file: string
  line: number
  column: number
}

export interface EditorCommand {
  command: string
  args: string[]
  shell?: boolean
}

export type SpawnEditorProcess = (
  command: string,
  args: string[],
  options: { detached: boolean, shell?: boolean, stdio: 'ignore' },
) => ChildProcess
