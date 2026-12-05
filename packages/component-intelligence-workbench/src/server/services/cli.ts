import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import { errorMessage } from '../../local/index.js'
import { startWorkbench } from './server.js'

try {
  const { values } = parseArgs({
    options: {
      'root': { type: 'string' },
      'project': { type: 'string', multiple: true },
      'data': { type: 'string' },
      'file-directory': { type: 'string' },
      'export-directory': { type: 'string' },
      'docs-directory': { type: 'string' },
      'port': { type: 'string' },
      'scan': { type: 'boolean' },
      'help': { type: 'boolean', short: 'h' },
    },
  })
  if (values.help) {
    process.stdout.write('Component Intelligence Workbench\n\n--root DIR               允许扫描的工作区根目录\n--project DIR            登记扫描目录，可重复\n--data DIR               本地项目索引和 SQLite 数据目录\n--file-directory DIR     独立授权的文件库目录\n--export-directory DIR   独立授权的本地导出目录\n--docs-directory DIR     接收示例预览的组件库文档目录\n--port PORT              本地端口，默认 4317\n--scan                   首次启动时扫描登记项目\n')
  }
  else {
    const root = resolve(values.root ?? process.cwd())
    const port = Number(values.port ?? '4317')
    if (!Number.isInteger(port) || port < 0 || port > 65535)
      throw new Error('端口必须介于 0 和 65535。')
    const localDocs = resolve(root, 'docs/vitepress')
    const workbench = await startWorkbench({
      root,
      dataDirectory: resolve(values.data ?? resolve(root, '.component-intelligence')),
      fileDirectory: values['file-directory'],
      exportDirectory: values['export-directory'],
      documentationDirectory: values['docs-directory'] ?? (existsSync(resolve(localDocs, 'element-plus-docs.config.ts')) ? localDocs : undefined),
      initialProjects: values.project ?? ['.'],
      scan: values.scan,
      port,
    })
    process.stdout.write(`Component Intelligence · ${workbench.url}\n`)
    const stop = () => {
      void workbench.close().catch((error) => {
        process.stderr.write(`${errorMessage(error)}\n`)
        process.exitCode = 1
      })
    }
    process.once('SIGINT', stop)
    process.once('SIGTERM', stop)
  }
}
catch (error) {
  process.stderr.write(`Component Intelligence · ${errorMessage(error)}\n`)
  process.exitCode = 1
}
