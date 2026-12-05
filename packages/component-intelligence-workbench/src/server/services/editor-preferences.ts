import type { EditorPreferences } from '../../shared/index.js'
import { readFileSync } from 'node:fs'
import { defaultEditorOrder, editorIds } from '@moluoxixi/open-in-editor/preferences'
import { z } from 'zod'
import { atomicFile, guardedPath, isMissing } from '../../local/index.js'

const file = 'editor-preferences.json'
const preferences = z.strictObject({
  order: z.array(z.enum(editorIds)).min(1).max(editorIds.length).refine(order => new Set(order).size === order.length, '编辑器不能重复。'),
})

export const sourceReference = z.strictObject({
  path: z.string().min(1).max(2048),
  start: z.int().nonnegative(),
  end: z.int().nonnegative(),
})

export function readEditorPreferences(data: string): EditorPreferences {
  try {
    return preferences.parse(JSON.parse(readFileSync(guardedPath(data, file, false), 'utf8')))
  }
  catch (error) {
    if (!isMissing(error))
      throw error
    return { order: [...defaultEditorOrder] }
  }
}

export function saveEditorPreferences(data: string, input: unknown): EditorPreferences {
  const result = preferences.parse(input)
  atomicFile(guardedPath(data, file, false), `${JSON.stringify(result, null, 2)}\n`)
  return result
}
