import type { ChildProcess } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import process from 'node:process'
import { describe, expect, it, vi } from 'vitest'
import { defaultEditorOrder, editorPositionArgs, openSourceInEditor } from '../index'

const source = { file: join(tmpdir(), 'Project With Spaces', '源码.vue'), line: 38, column: 7 }

function simulatedLauncher(result: (command: string) => 'missing' | number) {
  return vi.fn((command: string, _args: string[]) => {
    const child = new EventEmitter() as ChildProcess
    child.unref = vi.fn()
    queueMicrotask(() => {
      const status = result(basename(command))
      if (status === 'missing') {
        child.emit('error', new Error('editor not installed'))
        return
      }
      child.emit('spawn')
      child.emit('exit', status, null)
    })
    return child
  })
}

describe('open source in a local editor', () => {
  it('uses the upstream VS Code and JetBrains line and column arguments', () => {
    expect(editorPositionArgs('code', source)).toEqual(['-r', '-g', `${source.file}:38:7`])
    expect(editorPositionArgs('C:\\Program Files\\JetBrains\\bin\\idea64.exe', source)).toEqual(['--line', '38', '--column', '7', source.file])
    expect(editorPositionArgs('/opt/WebStorm/bin/webstorm.sh', source)).toEqual(['--line', '38', '--column', '7', source.file])
  })

  it('prefers VS Code with the default policy and falls through a launcher failure to WebStorm', async () => {
    expect(defaultEditorOrder).toEqual(['vscode', 'webstorm', 'default'])
    const installed = simulatedLauncher(() => 0)
    await expect(openSourceInEditor(source, { spawn: installed, env: {} })).resolves.toBe('vscode')
    expect(installed).toHaveBeenCalledTimes(1)
    const webstorm = simulatedLauncher(name => /^webstorm(?:64\.exe)?$/i.test(name) ? 0 : 1)
    await expect(openSourceInEditor(source, { spawn: webstorm, env: {} })).resolves.toBe('webstorm')
    expect(webstorm.mock.calls.at(-1)?.[1]).toEqual(['--line', '38', '--column', '7', source.file])
  })

  it('honors a custom IntelliJ IDEA priority and falls back to the configured default editor', async () => {
    const installed = simulatedLauncher(() => 0)
    await expect(openSourceInEditor(source, { order: ['idea', 'webstorm'], spawn: installed })).resolves.toBe('idea')
    expect(installed.mock.calls[0][0]).toMatch(/^idea(?:64\.exe)?$/)
    const fallback = simulatedLauncher(name => name === 'cursor' ? 0 : 'missing')
    await expect(openSourceInEditor(source, { spawn: fallback, env: { VISUAL: 'cursor' } })).resolves.toBe('default')
    expect(fallback).toHaveBeenLastCalledWith('cursor', ['-r', '-g', `${source.file}:38:7`], { detached: true, stdio: 'ignore' })
  })

  it('uses the system file association when the default environment editor is unavailable', async () => {
    const system = { darwin: 'open', linux: 'xdg-open', win32: 'rundll32.exe' }
    const command = system[process.platform as keyof typeof system]
    if (!command)
      return
    const launch = simulatedLauncher(name => name === command ? 0 : 'missing')
    await expect(openSourceInEditor(source, { order: ['default'], spawn: launch, env: { EDITOR: 'unavailable-editor' } })).resolves.toBe('default')
    expect(launch.mock.calls.at(-1)?.[1].at(-1)).toBe(source.file)
  })

  it('reports when no editor can launch and rejects invalid locations before spawning', async () => {
    const launch = simulatedLauncher(() => 'missing')
    await expect(openSourceInEditor(source, { spawn: launch, env: {} })).resolves.toBeUndefined()
    launch.mockClear()
    await expect(openSourceInEditor({ ...source, file: '-profile', line: 0 }, { spawn: launch })).rejects.toThrow('absolute file path')
    expect(launch).not.toHaveBeenCalled()
  })
})
