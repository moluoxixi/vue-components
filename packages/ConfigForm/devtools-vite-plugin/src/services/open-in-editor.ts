import type { OpenInEditorOptions } from '../types'
import { existsSync } from 'node:fs'
import { launchEditor } from '@moluoxixi/open-in-editor'
import { ConfigFormDevtoolsHttpError } from '../errors'
import { parseOpenInEditorPayload } from '../schemas'
import { createEditorCommand, resolveAllowedFile } from '../utils'

export { launchEditor }

export async function openInEditor(payload: unknown, options: OpenInEditorOptions): Promise<void> {
  const parsed = parseOpenInEditorPayload(payload)
  const file = resolveAllowedFile({
    allowRoots: options.allowRoots,
    file: parsed.file,
    root: options.root,
  })

  if (!existsSync(file))
    throw new ConfigFormDevtoolsHttpError(404, `File does not exist: ${file}`)

  const command = createEditorCommand({
    ...parsed,
    editor: options.editor,
    file,
  })
  await launchEditor(command, options.spawn)
}
