import type { StudioLibraryId, StudioPresetId } from '../types'

export const studioLibraries = {
  'element-plus': { label: 'Element Plus', prefix: 'element.', module: 'element-plus', docs: 'https://element-plus.org/' },
  'antd-vue': { label: 'Ant Design Vue', prefix: 'antd.', module: 'ant-design-vue', docs: 'https://www.antdv.com/' },
} as const

export const studioLibraryIds = Object.keys(studioLibraries) as StudioLibraryId[]
export const studioPresetIds = ['studio', ...studioLibraryIds] as const

export function isStudioPresetId(value: unknown): value is StudioPresetId {
  return value === 'studio' || (typeof value === 'string' && Object.hasOwn(studioLibraries, value))
}

export function studioComponentLibrary(key: string): StudioLibraryId | undefined {
  return studioLibraryIds.find(id => key.startsWith(studioLibraries[id].prefix))
}

export function enabledStudioLibraries(settings: Readonly<Record<string, unknown>>): StudioLibraryId[] {
  const enabled = settings.componentLibraries
  return Array.isArray(enabled) ? studioLibraryIds.filter(id => enabled.includes(id)) : []
}
