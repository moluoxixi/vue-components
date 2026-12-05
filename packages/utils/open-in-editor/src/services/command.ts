import type { EditorCommand, EditorLocation, SpawnEditorProcess } from '../types/editor'
import { spawn } from 'node:child_process'
import { createRequire } from 'node:module'
import { win32 } from 'node:path'

const require = createRequire(import.meta.url)
const getArgumentsForPosition = require('launch-editor/get-args') as (editor: string, file: string, line: string, column: string) => string[]
export const guessEditorCommand = require('launch-editor/guess') as (editor?: string) => [string | null, ...string[]]

export function editorPositionArgs(command: string, location: EditorLocation) {
  const editor = win32.basename(command).replace(/\.(?:exe|cmd|bat|sh)$/i, '')
  return getArgumentsForPosition(editor, location.file, String(location.line), String(location.column))
}

export function launchEditor(
  command: EditorCommand,
  spawnEditor: SpawnEditorProcess = spawn,
  completion: 'spawn' | 'startup' | 'exit' = command.shell ? 'exit' : 'spawn',
): Promise<void> {
  return new Promise((resolveLaunch, rejectLaunch) => {
    let settled = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const display = [command.command, ...command.args].join(' ')
    const child = spawnEditor(command.command, command.args, {
      detached: true,
      ...(command.shell ? { shell: true } : {}),
      stdio: 'ignore',
    })

    function settle(error?: Error) {
      if (settled)
        return
      settled = true
      clearTimeout(timer)
      if (error) {
        rejectLaunch(error)
        return
      }
      child.unref()
      resolveLaunch()
    }

    child.once('error', (error) => {
      const message = error instanceof Error ? error.message : String(error)
      settle(new Error(`Failed to start editor command "${display}": ${message}`))
    })
    if (completion !== 'spawn') {
      child.once('exit', (code, signal) => {
        if (typeof code === 'number' && code !== 0) {
          settle(new Error(`Editor command "${display}" exited with code ${code}`))
          return
        }
        if (signal) {
          settle(new Error(`Editor command "${display}" exited with signal ${signal}`))
          return
        }
        settle()
      })
    }
    if (completion !== 'exit') {
      child.once('spawn', () => {
        if (completion === 'startup')
          timer = setTimeout(settle, 400)
        else
          settle()
      })
    }
  })
}
