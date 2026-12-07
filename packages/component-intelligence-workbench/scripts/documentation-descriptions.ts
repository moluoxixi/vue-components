import type { Plugin } from 'vite'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { collectDocumentationDescription } from '@moluoxixi/ai-doc-assistant/documentation'

const catalog = 'virtual:component-documentation'
const resolvedCatalog = `\0${catalog}`

export function documentationDescriptions(): Plugin {
  const library = resolve(import.meta.dirname, '../../components')
  const manifestPath = resolve(library, 'package.json')

  return {
    name: 'component-documentation-descriptions',
    resolveId(id) {
      if (id === catalog)
        return resolvedCatalog
    },
    load(id) {
      if (id !== resolvedCatalog)
        return

      this.addWatchFile(manifestPath)
      const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { name: string, exports: Record<string, unknown> }
      const descriptions: [string, string][] = []
      for (const entry of Object.keys(manifest.exports)) {
        const name = /^\.\/([A-Z]\w+)$/.exec(entry)?.[1]
        if (!name)
          continue
        const path = resolve(library, `src/${name}/docs/index.md`)
        if (!existsSync(path))
          continue

        this.addWatchFile(path)
        const description = collectDocumentationDescription(readFileSync(path, 'utf8'))
        if (description)
          descriptions.push([`${manifest.name}/${name}`, description])
      }
      return `export default new Map(${JSON.stringify(descriptions)});`
    },
  }
}
