import type { ComponentManifest } from '@moluoxixi/ai-doc-assistant'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import { beforeAll, describe, expect, it } from 'vitest'
import { inspectExample } from '../src/assets/services/validation'

const root = fileURLToPath(new URL('../../../', import.meta.url))
const project = 'packages/components'
const knowledge = new ComponentKnowledge({ root })
let manifest: ComponentManifest

describe('documented Request component examples', () => {
  beforeAll(() => {
    knowledge.scanProject(project)
    manifest = knowledge.getManifest(project)
  }, 60_000)

  it.each([
    { name: 'RequestCascader', description: '封装 Element Plus ElCascader 的远程数据级联选择器，自动处理请求和加载状态。' },
    { name: 'RequestSelectV2', description: '封装 Element Plus ElSelectV2 的远程数据选择器，自动处理请求、加载状态与错误上报。' },
    { name: 'RequestTreeSelect', description: '封装 Element Plus ElTreeSelect 的远程数据树形选择器，自动处理请求和加载状态。' },
  ])('indexes the complete $name Markdown demo and reports its external attrs honestly', ({ name, description }) => {
    const path = `src/${name}/docs/index.md`
    const markdown = readFileSync(join(root, project, path), 'utf8')
    const fence = /^```vue[^\r\n]*\r?\n([\s\S]*?)^```[ \t]*(?:\r?\n|$)/m.exec(markdown)
    expect(fence).not.toBeNull()
    const code = fence![1]
    expect(code).toContain('<script setup')
    expect(code).toContain('</template>')
    const start = fence!.index + fence![0].indexOf(code)
    const { component, diagnostics } = knowledge.getComponent(name, project)
    expect(component.description).toBe(description)
    expect(component.extraction.missing).not.toContain('description')
    expect(component.extraction.missing).not.toContain('examples')
    const entry = component.examples.find(example => example.source.path === path && example.source.start.offset === start)
    expect(entry).toBeDefined()
    const { example } = knowledge.getExample(component.id, entry!.id, project)
    expect(example.kind).toBe('demo')
    expect(example.code).toBe(code)
    expect(example.source.end.offset).toBe(start + code.length)
    expect(markdown.slice(example.source.start.offset, example.source.end.offset)).toBe(example.code)
    expect(knowledge.listExamples(component.id, project, { limit: 500 }).items.some(item => item.id === example.id)).toBe(true)
    expect(knowledge.getSourceEvidence(example.source, project).code).toContain(code.trim())
    const placeholder = example.props.find(prop => prop.name === 'placeholder')
    expect(placeholder?.source.path).toBe(path)
    expect(placeholder!.source.start.offset).toBeGreaterThanOrEqual(start)
    expect(placeholder!.source.end.offset).toBeLessThanOrEqual(start + code.length)
    expect(markdown.slice(placeholder!.source.start.offset, placeholder!.source.end.offset)).toContain('placeholder')

    // The source forwards attrs to Element Plus; this scan has not extracted that external contract.
    expect(component.props.some(prop => prop.name === 'placeholder')).toBe(false)
    expect(component.extraction).toMatchObject({ status: 'partial', missing: expect.arrayContaining(['props', 'events']) })
    const external = diagnostics.find(item => item.code === 'ATTRS_FORWARDING_EXTERNAL_TARGET')
    expect(external).toMatchObject({ componentId: component.id, severity: 'warning', source: { path: component.source.path } })
    expect(external!.message).toContain('element-plus')

    const { validation } = inspectExample({ componentIds: [component.id], files: [{ path: 'Example.vue', encoding: 'utf8', content: code }] }, manifest)
    expect(validation.checked).toContain(component.id)
    expect(validation.state).toBe('issues')
    expect(validation.issues.some(issue => issue.severity === 'error')).toBe(false)
    expect(validation.issues).toEqual(expect.arrayContaining([
      expect.objectContaining({ severity: 'warning', code: 'INCOMPLETE_COMPONENT_KNOWLEDGE' }),
      expect.objectContaining({ severity: 'warning', code: 'UNKNOWN_PROP', message: expect.stringContaining('placeholder') }),
    ]))
  })
})
