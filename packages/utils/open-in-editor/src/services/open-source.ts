import type { EditorId } from '../constants/editors'
import type { EditorCommand, EditorLocation, SpawnEditorProcess } from '../types/editor'
import { spawn } from 'node:child_process'
import { existsSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, win32 } from 'node:path'
import process from 'node:process'
import { defaultEditorOrder } from '../constants/editors'
import { editorPositionArgs, guessEditorCommand, launchEditor } from './command'

const desktopEditors = {
  vscode: { command: 'code', windows: 'Code.exe', mac: ['Visual Studio Code.app/Contents/Resources/app/bin/code'] },
  webstorm: { command: 'webstorm', windows: 'webstorm64.exe', mac: ['WebStorm.app/Contents/MacOS/webstorm'] },
  idea: { command: 'idea', windows: 'idea64.exe', mac: ['IntelliJ IDEA.app/Contents/MacOS/idea', 'IntelliJ IDEA Community Edition.app/Contents/MacOS/idea'] },
} as const

function windowsCandidates(editor: Exclude<EditorId, 'default'>, env: NodeJS.ProcessEnv) {
  const { windows } = desktopEditors[editor]
  const programRoots = [env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'Programs'), env.ProgramFiles, env['ProgramFiles(x86)']]
    .filter((root): root is string => Boolean(root))
  if (editor === 'vscode')
    return [windows, ...programRoots.map(root => join(root, 'Microsoft VS Code', windows))]

  const name = editor === 'idea' ? 'IntelliJ IDEA' : 'WebStorm'
  return [windows, ...programRoots.flatMap((root) => {
    const jetBrains = join(root, 'JetBrains')
    const direct = join(root, name, 'bin', windows)
    try {
      const directories = readdirSync(jetBrains, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && (entry.name === name || entry.name.startsWith(`${name} `)))
        .map(entry => entry.name)
      return [direct, ...directories.sort().reverse().map(entry => join(jetBrains, entry, 'bin', windows))]
    }
    catch {
      return [direct]
    }
  })]
}

function desktopCommands(editor: Exclude<EditorId, 'default'>, location: EditorLocation, env: NodeJS.ProcessEnv): EditorCommand[] {
  const { command, mac } = desktopEditors[editor]
  const candidates = process.platform === 'win32'
    ? windowsCandidates(editor, env)
    : process.platform === 'darwin'
      ? [command, ...['/Applications', join(homedir(), 'Applications')].flatMap(root => mac.map(path => join(root, path)))]
      : editor === 'vscode' ? [command] : [command, `${command}.sh`, join(homedir(), '.local/share/JetBrains/Toolbox/scripts', command)]

  return [...new Set(candidates)].filter(path => !isAbsolute(path) || existsSync(path)).map(path => ({
    command: path,
    args: editorPositionArgs(command, location),
  }))
}

function defaultCommands(location: EditorLocation, env: NodeJS.ProcessEnv): EditorCommand[] {
  const commands: EditorCommand[] = []
  for (const value of new Set([env.LAUNCH_EDITOR, env.VISUAL, env.EDITOR])) {
    if (!value)
      continue
    const [command, ...args] = existsSync(value) ? [value] : guessEditorCommand(value)
    if (typeof command !== 'string' || !command || !args.every(arg => typeof arg === 'string'))
      continue
    const basename = win32.basename(command)
    if (/^(?:vi|vim|nvim|nano)(?:\.exe)?$/i.test(basename) || (process.platform === 'win32' && /\.(?:bat|cmd)$/i.test(basename)))
      continue
    commands.push({ command, args: [...args, ...editorPositionArgs(command, location)] })
  }
  const { file } = location
  if (process.platform === 'darwin')
    commands.push({ command: 'open', args: [file] })
  if (process.platform === 'linux')
    commands.push({ command: 'xdg-open', args: [file] })
  if (process.platform === 'win32')
    commands.push({ command: 'rundll32.exe', args: ['url.dll,FileProtocolHandler', file] })
  return commands
}

export async function openSourceInEditor(location: EditorLocation, options: {
  order?: readonly EditorId[]
  env?: NodeJS.ProcessEnv
  spawn?: SpawnEditorProcess
} = {}): Promise<EditorId | undefined> {
  if (!isAbsolute(location.file) || ![location.line, location.column].every(value => Number.isSafeInteger(value) && value > 0))
    throw new TypeError('Opening source requires an absolute file path and positive line and column numbers.')
  const env = options.env ?? process.env
  const spawnEditor: SpawnEditorProcess = options.spawn ?? ((command, args, launch) => spawn(command, args, { ...launch, cwd: homedir(), env }))
  for (const editor of options.order ?? defaultEditorOrder) {
    const commands = editor === 'default' ? defaultCommands(location, env) : desktopCommands(editor, location, env)
    for (const command of commands) {
      try {
        await launchEditor(command, spawnEditor, 'startup')
        return editor
      }
      catch {
        // Try the next configured editor when the launcher is unavailable or exits immediately with an error.
      }
    }
  }
  return undefined
}
