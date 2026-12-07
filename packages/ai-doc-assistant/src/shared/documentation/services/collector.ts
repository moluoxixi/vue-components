import type Token from 'markdown-it/lib/token.mjs'
import { createHash } from 'node:crypto'
import MarkdownIt from 'markdown-it'
import container from 'markdown-it-container'

const compatibleContainer = container as unknown as Parameters<MarkdownIt['use']>[0]
const markdown = new MarkdownIt().use(compatibleContainer, 'demo', {
  validate: (params: string) => /^demo\b/.test(params.trim()),
})

export interface ElementPlusDocsDemoSource {
  code: string
  demoId: string
  endLine: number
  startLine: number
  title: string
}

export interface DocumentationText {
  text: string
  start: number
  end: number
}

export interface DocumentationDemo extends ElementPlusDocsDemoSource {
  language: string
  /** Original Markdown offsets, excluding the opening and closing fences. */
  start: number
  end: number
  /** False when Markdown removed non-code prefixes, such as blockquote markers. */
  exactSource: boolean
}

export function createElementPlusDocsDemoId(title: string, code: string): string {
  return `demo-${createHash('sha256').update(title).update('\0').update(code).digest('hex').slice(0, 16)}`
}

// Shared by the existing theme API and the core index. Rendering is deliberately absent.
function demoFences(tokens: Token[]) {
  const demos: { title: string, token: Token }[] = []
  for (let index = 0; index < tokens.length; index += 1) {
    const containerToken = tokens[index]
    if (containerToken.type !== 'container_demo_open' || containerToken.nesting !== 1)
      continue

    const title = containerToken.info.trim().replace(/^demo\s*/, '')
    for (let cursor = index + 1; cursor < tokens.length; cursor += 1) {
      const candidate = tokens[cursor]
      if (candidate.type === 'container_demo_close')
        break
      if (candidate.type !== 'fence')
        continue
      demos.push({ title, token: candidate })
      break
    }
  }
  return demos
}

function demoSource(title: string, token: Token): ElementPlusDocsDemoSource {
  return {
    code: token.content,
    demoId: createElementPlusDocsDemoId(title, token.content),
    endLine: token.map ? token.map[1] : 0,
    startLine: token.map ? token.map[0] + 1 : 0,
    title,
  }
}

/** Compatible with the theme's existing collector, including IDs and fence line ranges. */
export function collectElementPlusDocsDemos(md: MarkdownIt, source: string): ElementPlusDocsDemoSource[] {
  return demoFences(md.parse(source, {})).map(({ title, token }) => demoSource(title, token))
}

function introduction(tokens: Token[]) {
  // Keep the workbench's existing first-paragraph policy, but do not use demo prose
  // as a component description when a page has no introduction of its own.
  const intro = tokens.findIndex(token => token.type === 'paragraph_open')
  const firstDemo = tokens.findIndex(token => token.type === 'container_demo_open')
  return intro >= 0 && (firstDemo < 0 || intro < firstDemo) ? { open: tokens[intro], inline: tokens[intro + 1] } : undefined
}

/** The same plain-text introduction is consumed by the UI and the knowledge index. */
export function collectDocumentationDescription(source: string): string | null {
  const intro = introduction(markdown.parse(source, {}))
  return intro?.inline.content.replaceAll('`', '').trim() || null
}

export function collectComponentDocumentation(source: string): { description: DocumentationText | null, demos: DocumentationDemo[] } {
  const tokens = markdown.parse(source, {})
  const starts = [0]
  for (const newline of source.matchAll(/\r\n|[\r\n]/g))
    starts.push(newline.index + newline[0].length)
  const offset = (line: number) => starts[line] ?? source.length
  const intro = introduction(tokens)
  const text = intro?.inline.content.replaceAll('`', '').trim()
  const description = text && intro?.open.map
    ? { text, start: offset(intro.open.map[0]), end: offset(intro.open.map[1]) }
    : null

  const titles = new Map(demoFences(tokens).map(({ title, token }) => [token, title]))
  const demos = tokens.filter(token => token.type === 'fence').flatMap((token) => {
    const title = titles.get(token) ?? ''
    const language = token.info.trim().split(/\s+/)[0].toLowerCase() || (titles.has(token) ? 'vue' : '')
    if (language !== 'vue' || !token.map)
      return []
    // MarkdownIt already knows the fence boundaries. Its content line count also
    // handles an unclosed fence without guessing whether the final line is code.
    const lines = token.content.split('\n').length - 1
    const start = offset(token.map[0] + 1)
    const end = offset(token.map[0] + 1 + lines)
    const code = source.slice(start, end)
    const normalized = code.replace(/\r\n|\r/g, '\n')
    const originalLines = (normalized.endsWith('\n') ? normalized : `${normalized}\n`).split('\n')
    const contentLines = token.content.split('\n')
    const exactSource = originalLines.length === contentLines.length && originalLines.every((line, index) => {
      const content = contentLines[index]
      return line.endsWith(content) && /^[\t ]*$/.test(line.slice(0, line.length - content.length))
    })
    return [{ ...demoSource(title, token), code, language, start, end, exactSource }]
  })
  return { description, demos }
}
