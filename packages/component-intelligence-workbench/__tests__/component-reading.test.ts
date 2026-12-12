import { describe, expect, it } from 'vitest'
import { apiCoverage, filterApiSections } from '../src/workbench/services/api-members'
import { groupExportPaths } from '../src/workbench/services/relation-links'

const component = {
  props: [
    { name: 'currentRowIndex', description: '当前选择的行号' },
    { name: 'rowId', description: null },
  ],
  events: [{ name: 'update:modelValue', description: '选择发生变化时触发' }],
  slots: [{ name: 'empty', description: '  ' }],
  exposed: [{ name: 'reload', description: '重新加载' }],
}

describe('component API reading', () => {
  it('counts public paths once while keeping each binding and local barrel accessible', () => {
    const root = { entry: 'src/index.ts', name: 'CopyText', importPath: '@ui', conditions: ['source'], evidence: [] }
    const [published, local] = groupExportPaths([
      root,
      { ...root, name: 'default' },
      { ...root, conditions: ['import'] },
      { ...root, importPath: null },
    ])
    expect(published.paths.map(([path]) => path)).toEqual(['@ui'])
    const bindings = published.paths[0][1]
    expect(bindings.map(entry => entry.name)).toEqual(['CopyText', 'default', 'CopyText'])
    expect(local.paths.map(([path]) => path)).toEqual(['src/index.ts'])
    expect(new Set([...bindings, ...local.paths[0][1]].map(entry => entry.id)).size).toBe(4)
  })

  it('counts descriptions across all four API groups and ignores whitespace', () => {
    const result = filterApiSections(component, '  ', false)
    expect(result.groups.map(group => group.id)).toEqual(['props', 'events', 'slots', 'exposed'])
    expect(result).toMatchObject({ total: 5, missing: 2, matched: 5, filtered: false })
    expect(apiCoverage(result.total, result.missing)).toBe('3 / 5')
  })

  it('matches template spelling, member names and descriptions across groups', () => {
    const results = (search: string) => filterApiSections(component, search, false).groups.flatMap(group => group.members.map(member => member.name))
    expect(results('  CURRENT-row-index   行号  ')).toEqual(['currentRowIndex'])
    expect(results('选择')).toEqual(['currentRowIndex', 'update:modelValue'])
    expect(results('update:model-value')).toEqual(['update:modelValue'])
    expect(results('加载')).toEqual(['reload'])
    expect(results('[abc.*')).toEqual([])
  })

  it('finds a dynamic slot by its visible label and preserves the index key', () => {
    const slot = { name: '[string]', dynamic: true, description: '列名由配置指定' }
    const filtered = filterApiSections({ ...component, slots: [slot] }, '动态插槽 列名', false)
    expect(filtered.groups).toMatchObject([{ id: 'slots', members: [slot] }])
  })

  it('narrows the outline without changing coverage or the component', () => {
    const partial = filterApiSections(component, '', true)
    expect(partial.groups.map(group => group.id)).toEqual(['props', 'slots'])
    const selected = filterApiSections(component, 'row', true)
    expect(selected).toMatchObject({ total: 5, missing: 2, matched: 1, filtered: true })
    expect(selected.groups).toMatchObject([{ id: 'props', members: [{ name: 'rowId' }] }])
    expect(filterApiSections(component, '选择', true).groups).toEqual([])
    expect(component.props).toHaveLength(2)
  })

  it('preserves all section anchors for an empty API without claiming full coverage', () => {
    const result = filterApiSections({ props: [], events: [], slots: [], exposed: [] }, '', false)
    expect(result.groups).toHaveLength(4)
    expect(apiCoverage(result.total, result.missing)).toBe('—')
  })
})
