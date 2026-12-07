import type MarkdownIt from 'markdown-it'
import type Token from 'markdown-it/lib/token.mjs'
import type { ElementPlusDocsExternalProjectSource } from '../../../content/playground/external/vue-project'
import { Buffer } from 'node:buffer'
import { createElementPlusDocsDemoId } from '@moluoxixi/ai-doc-assistant/documentation'
import container from 'markdown-it-container'
import { formatSfcTypeScript, sfcTs2js } from '../../utils'

export { collectElementPlusDocsDemos, createElementPlusDocsDemoId } from '@moluoxixi/ai-doc-assistant/documentation'
export type { ElementPlusDocsDemoSource } from '@moluoxixi/ai-doc-assistant/documentation'

const compatibleContainer = container as unknown as Parameters<MarkdownIt['use']>[0]

function encodeBase64(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64')
}

export interface ElementPlusDocsDemoSourceHrefContext {
  code: string
  demoId: string
  endLine: number
  environment: unknown
  startLine: number
  title: string
}

export interface ElementPlusDocsDemoExternalProjectContext extends ElementPlusDocsDemoSourceHrefContext {
  sourceLanguage: 'JS' | 'TS'
}

interface ElementPlusDocsDemoPluginOptions {
  resolveExternalProjectSource?: (
    context: ElementPlusDocsDemoExternalProjectContext,
  ) => ElementPlusDocsExternalProjectSource | undefined
  resolveSourceHref?: (context: ElementPlusDocsDemoSourceHrefContext) => string | undefined
}

export function elementPlusDocsDemoPlugin(
  md: MarkdownIt,
  options: ElementPlusDocsDemoPluginOptions = {},
): void {
  md.use(compatibleContainer, 'demo', {
    validate(params: string) {
      return /^demo\b/.test(params.trim())
    },
    render(tokens: Token[], index: number, _options: unknown, environment: unknown) {
      const token = tokens[index]

      if (token.nesting !== 1)
        return '</Demo>\n'

      const title = token.info.trim().replace(/^demo\s*/, '')
      let code = ''
      let language = 'vue'
      let sourceStartLine = 0
      let sourceEndLine = 0
      for (let cursor = index + 1; cursor < tokens.length; cursor++) {
        const candidate = tokens[cursor]
        if (candidate.type === 'container_demo_close')
          break
        if (candidate.type !== 'fence')
          continue

        code = candidate.content
        sourceStartLine = candidate.map ? candidate.map[0] + 1 : 0
        sourceEndLine = candidate.map ? candidate.map[1] : 0
        language = candidate.info.trim() || 'vue'
        candidate.type = 'html_block'
        candidate.content = ''
        break
      }

      const demoId = createElementPlusDocsDemoId(title, code)
      code = formatSfcTypeScript(code)
      const highlighted = md.options.highlight?.(code, language, '')
        ?? `<pre><code>${md.utils.escapeHtml(code)}</code></pre>`
      const sourceContext = {
        code,
        demoId,
        endLine: sourceEndLine,
        environment,
        startLine: sourceStartLine,
        title,
      }
      const sourceHref = options.resolveSourceHref?.(sourceContext)
      const sourceAttribute = sourceHref
        ? ` source-href="${md.utils.escapeHtml(sourceHref)}"`
        : ''
      const jsCode = sfcTs2js(code)
      const externalProjectSource = options.resolveExternalProjectSource?.({
        ...sourceContext,
        sourceLanguage: 'TS',
      })
      const externalJavaScriptProjectSource = options.resolveExternalProjectSource?.({
        ...sourceContext,
        code: jsCode,
        sourceLanguage: 'JS',
      })
      const externalProjectAttribute = externalProjectSource
        ? ` external-project-code="${encodeBase64(JSON.stringify(externalProjectSource))}"`
        : ''
      const externalJavaScriptProjectAttribute = externalJavaScriptProjectSource
        ? ` external-project-js-code="${encodeBase64(JSON.stringify(externalJavaScriptProjectSource))}"`
        : ''
      const jsHighlighted = md.options.highlight?.(jsCode, 'vue', '')
        ?? `<pre><code>${md.utils.escapeHtml(jsCode)}</code></pre>`
      return `<Demo demo-id="${demoId}" code="${encodeBase64(code)}" highlighted="${encodeBase64(highlighted)}" js-code="${encodeBase64(jsCode)}" js-highlighted="${encodeBase64(jsHighlighted)}"${externalProjectAttribute}${externalJavaScriptProjectAttribute}${sourceAttribute} title="${md.utils.escapeHtml(title)}">\n`
    },
  })
}
