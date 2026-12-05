export const editorIds = ['vscode', 'webstorm', 'idea', 'default'] as const
export type EditorId = typeof editorIds[number]
export const defaultEditorOrder = ['vscode', 'webstorm', 'default'] as const satisfies readonly EditorId[]
