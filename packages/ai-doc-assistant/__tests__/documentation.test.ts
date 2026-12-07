import type { SourceRange } from '../src/core/analysis/schemas/manifest'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import MarkdownIt from 'markdown-it'
import container from 'markdown-it-container'
import { describe, expect, it } from 'vitest'
import { ComponentKnowledge, validateManifest } from '../index'
import { collectComponentDocumentation, collectDocumentationDescription, collectElementPlusDocsDemos, createElementPlusDocsDemoId } from '../src/shared/documentation'

const workspace = resolve(import.meta.dirname, '../../..')
const docsPath = 'src/Primary/docs/index.md'
const code = `<script setup lang="ts">
import { Primary as Input, Secondary } from '@fixture/documentation'
const value = 'example'
</script>
<template>
  <Input :value="value" @change="() => undefined">
    <template #default="{ ready }"><Secondary v-if="ready" /></template>
  </Input>
  <Input value="again" />
</template>
`
const markdown = `# Primary

远程数据输入组件，支持 \`value\` 绑定。

:::demo 完整示例

\`\`\`vue
${code}\`\`\`

:::
`

function project(extra: Record<string, string>, run: (root: string, service: ComponentKnowledge, cache: string) => void) {
  const work = join(workspace, 'tmp-analysis-tests')
  const existed = readdirSync(workspace).includes('tmp-analysis-tests')
  mkdirSync(work, { recursive: true })
  const root = mkdtempSync(join(work, 'documentation-'))
  const cache = mkdtempSync(join(work, 'documentation-cache-'))
  try {
    const files = {
      'package.json': JSON.stringify({
        name: '@fixture/documentation',
        dependencies: { vue: '^3.5.0' },
        exports: Object.fromEntries([
          ['.', { source: './index.ts' }],
          ...['Primary', 'Secondary', 'Native'].map(name => [`./${name}`, { source: `./src/${name}/index.ts` }]),
        ]),
      }),
      'tsconfig.json': JSON.stringify({ compilerOptions: { strict: true, target: 'ESNext', module: 'ESNext', moduleResolution: 'Bundler', skipLibCheck: true } }),
      'index.ts': ['Primary', 'Secondary', 'Native'].map(name => `export { ${name} } from './src/${name}'`).join('\n'),
      ...Object.fromEntries(['Primary', 'Secondary', 'Native'].map(name => [`src/${name}/index.ts`, `export { default as ${name} } from './components/index.vue'`])),
      'src/Primary/components/index.vue': '<script setup lang="ts">const props = defineProps<{ value?: string }>(); defineEmits<{ change: [value: string] }>(); defineSlots<{ default?: (scope: { ready: boolean }) => unknown }>()</script><template><span>{{ props.value }}</span></template>',
      'src/Primary/components/Internal.vue': '<template><span>internal</span></template>',
      'src/Secondary/components/index.vue': '<template><span>secondary</span></template>',
      'src/Native/components/index.vue': '<script setup lang="ts">\n/** 原生源码说明。 */\ndefineOptions({ name: \'Native\' })\n</script><template><span>native</span></template>',
      [docsPath]: markdown,
      'src/Native/docs/index.md': '# Native\n\n文档中的备用说明。\n',
      ...extra,
    }
    for (const [path, source] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), source)
    }
    mkdirSync(join(root, 'node_modules'))
    symlinkSync(resolve(import.meta.dirname, '../node_modules/vue'), join(root, 'node_modules/vue'), 'dir')
    const service = new ComponentKnowledge({ root: workspace, cacheDirectory: cache })
    service.scanProject(root)
    run(root, service, cache)
  }
  finally {
    rmSync(root, { recursive: true, force: true })
    rmSync(cache, { recursive: true, force: true })
    if (!existed && !readdirSync(work).length)
      rmdirSync(work)
  }
}

function expectPosition(source: string, range: SourceRange) {
  for (const point of [range.start, range.end]) {
    const lines = source.slice(0, point.offset).split(/\r\n|[\r\n]/)
    expect(point.line).toBe(lines.length)
    expect(point.column).toBe(lines.at(-1)!.length + 1)
  }
}

describe('shared Markdown documentation collection', () => {
  it('preserves the theme collector contract and uses the same tokens for ordinary Vue fences', () => {
    const md = new MarkdownIt().use(container as unknown as Parameters<MarkdownIt['use']>[0], 'demo')
    const ordinary = `\n\`\`\`vue\n${code}\`\`\`\n\n\`\`\`ts\nconst ignored = 1\n\`\`\`\n`
    const source = markdown + ordinary
    expect(collectElementPlusDocsDemos(md, source)).toEqual([{
      code,
      demoId: createElementPlusDocsDemoId('完整示例', code),
      startLine: 7,
      endLine: 18,
      title: '完整示例',
    }])
    const collected = collectComponentDocumentation(source)
    expect(collected.demos).toHaveLength(2)
    expect(collected.description?.text).toBe(collectDocumentationDescription(source))
    for (const demo of collected.demos) {
      expect(demo.exactSource).toBe(true)
      expect(demo.code).toBe(code)
      expect(source.slice(demo.start, demo.end)).toBe(demo.code)
    }
    expect(collected.demos[1].title).toBe('')
    expect(collectComponentDocumentation(markdown.replace('```vue', '```')).demos[0].code).toBe(code)
  })

  it('preserves original CRLF and whitespace indentation without inventing a blockquote source map', () => {
    const indented = `  \`\`\`vue\n${code.split('\n').filter(Boolean).map(line => `  ${line}`).join('\n')}\n  \`\`\`\n`.replaceAll('\n', '\r\n')
    const collected = collectComponentDocumentation(indented)
    expect(collected.demos).toHaveLength(1)
    expect(collected.demos[0]).toMatchObject({ exactSource: true, start: indented.indexOf('  <script') })
    expect(collected.demos[0].code).toContain('\r\n')
    expect(indented.slice(collected.demos[0].start, collected.demos[0].end)).toBe(collected.demos[0].code)
    const quoted = `> \`\`\`vue\n${code.trimEnd().split('\n').map(line => `> ${line}`).join('\n')}\n> \`\`\`\n`
    expect(collectComponentDocumentation(quoted).demos[0].exactSource).toBe(false)
    expect(collectDocumentationDescription('# Empty\n\n:::demo\n\nExample instructions only.\n\n:::')).toBeNull()
  })
})

describe('markdown knowledge in the core index', () => {
  it('binds full SFC examples through actual imports, exposes exact evidence and makes descriptions searchable', () => {
    project({
      'unbound.md': '# Primary\n\n```vue\n<template><Primary value="not-imported" /></template>\n```\n',
      'src/Primary/docs/index.en.md': '# Primary\n\nEnglish introduction does not replace the default description.\n',
    }, (root, service) => {
      const primary = service.getComponent('Primary', root).component
      const secondary = service.getComponent('Secondary', root).component
      expect(service.getManifest(root).components).toHaveLength(4)
      expect(primary.description).toBe('远程数据输入组件，支持 value 绑定。')
      expect(primary.extraction.missing).not.toContain('description')
      expect(primary.extraction.missing).not.toContain('examples')
      expect(service.searchComponentIds('远程 数据', root)).toEqual([primary.id])
      expect(service.getComponent('Internal', root).component.description).toBeNull()
      expect(secondary.description).toBeNull()
      expect(primary.examples).toHaveLength(1)
      const example = primary.examples[0]
      expect(example).toMatchObject({ kind: 'demo', binding: 'Input', importPath: '@fixture/documentation', code, source: { path: docsPath } })
      expect(example.composedWith).toEqual([secondary.id])
      expect(example.props.map(prop => prop.name)).toEqual(['value', 'value'])
      expect(example.events.map(event => event.name)).toEqual(['change'])
      expect(example.slots.map(slot => slot.name)).toEqual(['default'])
      expect(markdown.slice(example.source.start.offset, example.source.end.offset)).toBe(example.code)
      for (const range of [example.source, ...[...example.props, ...example.events, ...example.slots].map(item => item.source)]) {
        expect(range.path).toBe(docsPath)
        expectPosition(markdown, range)
      }
      expect(markdown.slice(example.props[0].source.start.offset, example.props[0].source.end.offset)).toBe(':value="value"')
      expect(service.getSourceEvidence(example.source, root).code).toContain(code.trim())
      const description = service.getDiagnostics(root, 'Primary').items.filter(item => item.code === 'DESCRIPTION_FROM_DOCUMENTATION')
      expect(description).toHaveLength(1)
      expect(description[0]).toMatchObject({ severity: 'info', source: { path: docsPath, start: { line: 3, column: 1 } } })
      expect(service.getSourceEvidence(description[0].source!, root).code).toContain('远程数据输入组件')
      expect(validateManifest(service.getManifest(root, 'Primary')).components[0].examples).toEqual(primary.examples)
    })
  }, 30_000)

  it('keeps full code and observed positions exact for CRLF, indentation and ordinary fences', () => {
    const source = `# Primary\n\n远程数据输入组件。\n\n  \`\`\`vue\n${code.trimEnd().split('\n').map(line => `  ${line}`).join('\n')}\n  \`\`\`\n`.replaceAll('\n', '\r\n')
    project({ [docsPath]: source }, (root, service) => {
      const example = service.getComponent('Primary', root).component.examples[0]
      expect(example.kind).toBe('demo')
      expect(example.code).toContain('\r\n')
      expect(source.slice(example.source.start.offset, example.source.end.offset)).toBe(example.code)
      for (const attr of [...example.props, ...example.events, ...example.slots]) {
        expectPosition(source, attr.source)
        expect(source.slice(attr.source.start.offset, attr.source.end.offset)).toMatch(/^(?::value|value|@change|#default)=/)
      }
      expect(service.getDiagnostics(root).items.some(item => item.code.startsWith('DOCUMENTATION_EXAMPLE_'))).toBe(false)
    })
  }, 30_000)

  it('rebuilds document knowledge after modification, deletion, exclusion and native-cache reuse', () => {
    project({}, (root, initial, cache) => {
      const original = initial.getComponent('Primary', root).component
      expect(initial.getComponent('Native', root).component.description).toBe('原生源码说明。')
      expect(initial.getDiagnostics(root, 'Native').items.some(item => item.code === 'DESCRIPTION_FROM_DOCUMENTATION')).toBe(false)
      const cachePath = join(cache, readdirSync(cache).find(path => path.endsWith('.json'))!)
      const persisted = JSON.parse(readFileSync(cachePath, 'utf8'))
      expect(persisted.snapshot.nativeAnalysis[original.id].description).toBeNull()
      const service = new ComponentKnowledge({ root: workspace, cacheDirectory: cache })
      expect(service.getComponent('Primary', root).component).toEqual(original)
      const fingerprint = service.getManifest(root).extraction.fingerprint

      writeFileSync(join(root, docsPath), markdown.replace('远程数据输入组件', '级联数据输入组件').replace('value="again"', 'value="updated"'))
      expect(() => service.getSourceEvidence(original.examples[0].source, root)).toThrow(/has changed/)
      expect(service.refreshProject(root).changes).toMatchObject({ parsed: 0, reused: 4, modified: [docsPath] })
      expect(service.getManifest(root).extraction.fingerprint).not.toBe(fingerprint)
      expect(service.searchComponentIds('远程', root)).toEqual([])
      expect(service.searchComponentIds('级联', root)).toEqual([original.id])
      expect(service.getComponent('Primary', root).component.examples[0].code).toContain('value="updated"')
      expect(service.getDiagnostics(root, 'Primary').items.filter(item => item.code === 'DESCRIPTION_FROM_DOCUMENTATION')).toHaveLength(1)

      writeFileSync(join(root, 'src/Secondary/components/index.vue'), '<template><section>updated</section></template>')
      expect(service.refreshProject(root).changes).toMatchObject({ parsed: 1, reused: 3 })
      expect(service.getDiagnostics(root, 'Primary').items.filter(item => item.code === 'DESCRIPTION_FROM_DOCUMENTATION')).toHaveLength(1)

      const excluded = new ComponentKnowledge({ root: workspace, cacheDirectory: cache, excludeDirectories: ['src/Primary/docs'] })
      excluded.scanProject(root)
      expect(excluded.getComponent('Primary', root).component).toMatchObject({ description: null, examples: [] })
      expect(excluded.getDiagnostics(root, 'Primary').items.some(item => item.code === 'DESCRIPTION_FROM_DOCUMENTATION')).toBe(false)

      rmSync(join(root, docsPath))
      expect(service.refreshProject(root).changes).toMatchObject({ parsed: 0, reused: 4, removed: [docsPath] })
      expect(service.getComponent('Primary', root).component).toMatchObject({ description: null, examples: [], extraction: { missing: expect.arrayContaining(['description', 'examples']) } })
      expect(service.getDiagnostics(root, 'Primary').items.some(item => item.code === 'DESCRIPTION_FROM_DOCUMENTATION')).toBe(false)
      expect(service.getComponent('Native', root).component.description).toBe('原生源码说明。')
      writeFileSync(join(root, docsPath), markdown)
      expect(service.refreshProject(root).changes).toMatchObject({ parsed: 0, reused: 4, added: [docsPath] })
      expect(service.getComponent('Primary', root).component.description).toBe(original.description)
      expect(service.refreshProject(root).changes.mode).toBe('unchanged')
    })
  }, 30_000)

  it('does not assign a shared public page to several components or fabricate evidence for unsupported code', () => {
    const quoted = `> \`\`\`vue\n${code.trimEnd().split('\n').map(line => `> ${line}`).join('\n')}\n> \`\`\`\n`
    project({
      'package.json': JSON.stringify({ name: '@fixture/documentation', dependencies: { vue: '^3.5.0' }, exports: { '.': { source: './index.ts' }, './Primary': { source: './index.ts' } } }),
      'quoted.md': quoted,
      'invalid.md': '```vue\n<template><Primary></template>\n```\n',
    }, (root, service) => {
      expect(service.getComponent('Primary', root).component.description).toBeNull()
      expect(service.getComponent('Secondary', root).component.description).toBeNull()
      expect(service.getComponent('Primary', root).component.examples).toHaveLength(1)
      expect(service.getDiagnostics(root).items).toEqual(expect.arrayContaining([
        expect.objectContaining({ code: 'DOCUMENTATION_EXAMPLE_SOURCE_UNCONFIRMED', source: { path: 'quoted.md', start: expect.anything(), end: expect.anything() } }),
        expect.objectContaining({ code: 'DOCUMENTATION_EXAMPLE_PARSE_FAILED', source: { path: 'invalid.md', start: expect.anything(), end: expect.anything() } }),
      ]))
    })
  }, 30_000)

  it('identifies the real HeadlessTable README template fragment without reporting a broken SFC', () => {
    const readme = readFileSync(resolve(import.meta.dirname, '../../components/src/HeadlessTable/README.md'), 'utf8')
    project({ 'fragment.md': readme }, (root, service) => {
      const diagnostics = service.getDiagnostics(root).items.filter(item => item.source?.path === 'fragment.md')
      expect(diagnostics).toEqual([expect.objectContaining({
        code: 'DOCUMENTATION_EXAMPLE_FRAGMENT_SKIPPED',
        severity: 'info',
      })])
      expect(diagnostics[0].message).not.toMatch(/\.md\.\d+\.vue/)
      expect(service.getSourceEvidence(diagnostics[0].source!, root).code).toContain('<HeadlessTable :columns="columns" :data="rows">')
      expect(service.getManifest(root).components.flatMap(component => component.examples).some(example => example.source.path === 'fragment.md')).toBe(false)
    })
  }, 30_000)
})
