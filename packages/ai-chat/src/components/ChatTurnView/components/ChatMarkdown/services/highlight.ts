import type { HLJSApi } from 'highlight.js'

const grammars = [
  { names: ['css'], load: () => import('highlight.js/lib/languages/css') },
  { names: ['javascript', 'js', 'jsx', 'mjs', 'cjs'], load: () => import('highlight.js/lib/languages/javascript') },
  { names: ['json', 'jsonc', 'json5'], load: () => import('highlight.js/lib/languages/json') },
  { names: ['typescript', 'ts', 'tsx', 'mts', 'cts'], load: () => import('highlight.js/lib/languages/typescript') },
  { names: ['xml', 'html', 'xhtml', 'vue', 'rss', 'atom', 'xjb', 'xsd', 'xsl', 'plist', 'wsf', 'svg'], load: () => import('highlight.js/lib/languages/xml') },
]
let highlighter: HLJSApi | undefined

export async function highlightCode(code: string, language: string): Promise<string | undefined> {
  const alias = language.toLowerCase()
  const grammar = grammars.find(({ names }) => names.includes(alias))
  if (!grammar)
    return
  const [name] = grammar.names
  const [core, syntax] = await Promise.all([import('highlight.js/lib/core'), grammar.load()])
  const instance = highlighter ??= core.default.newInstance()
  if (!instance.getLanguage(name))
    instance.registerLanguage(name, syntax.default)
  return instance.highlight(code, { language: name, ignoreIllegals: true }).value
}
