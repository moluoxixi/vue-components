#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import process from 'node:process'
import { inspect, parseArgs } from 'node:util'
import { ComponentKnowledge, componentManifestJsonSchema, validateManifest } from './src/core/analysis'

const help = `Component Intelligence
Usage: component-intelligence <command> [arguments] [options]

  scan [--force]             Build or update the project index
  refresh                    Update after source, type or export changes
  info                       Show the indexed project and analysis statistics
  list                       List components
  search <query>             Search component names, descriptions, tags and props
  show <component>           Show a component, types and diagnostics
  props <component>          Show Props and related types
  events <component>         Show Events and event parameters
  slots <component>          Show Slots and scope parameters
  exposed <component>        Show exposed members
  type <name-or-id>          Show a type and its references (optional --component)
  examples <component>       List real source examples and their IDs
  example <component> <id>   Read a source example
  relations <component>      Show exports, dependencies and usage
  diagnostics [component]    Show scan and analysis diagnostics
  export [component]         Write Manifest JSON to standard output or --out <file>
  schema                     Write the Manifest JSON Schema
  validate <file>            Validate a Manifest against the schema and references
  mcp --root <directory>     Serve MCP using stdio or Streamable HTTP

  --root <directory>         Project directory (defaults to the working directory)
  --workspace <directory>    Allow dependency resolution within this enclosing workspace
  --cache-dir <directory>    Override the CLI cache; MCP defaults to memory
  --json                     Write machine-readable JSON
  --offset <n> --limit <n>   Page through list, search, examples or diagnostics
  --visibility <value>       Filter list/search by public, internal or unknown
  --format <value>           Filter list/search by sfc, ts, tsx, js or jsx
  --transport <stdio|http>   MCP transport (default stdio)
  --host <host>              HTTP address (default 127.0.0.1)
  --port <port>              HTTP port (default 7337)
  --help, -h                 Show help
`

process.stdout.on('error', (error: NodeJS.ErrnoException) => {
  if (error.code !== 'EPIPE')
    throw error
  process.exitCode = 1
})

function integer(value: string | undefined, name: string) {
  if (value === undefined)
    return undefined
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)))
    throw new Error(`--${name} must be an integer.`)
  return Number(value)
}

function oneOf<const T extends string>(value: string | undefined, name: string, options: readonly T[]) {
  if (value === undefined)
    return undefined
  const result = options.find(option => option === value)
  if (!result)
    throw new Error(`--${name} must be one of ${options.join(', ')}.`)
  return result
}

async function run() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      'help': { type: 'boolean', short: 'h' },
      'root': { type: 'string' },
      'workspace': { type: 'string' },
      'cache-dir': { type: 'string' },
      'json': { type: 'boolean' },
      'force': { type: 'boolean' },
      'component': { type: 'string' },
      'offset': { type: 'string' },
      'limit': { type: 'string' },
      'visibility': { type: 'string' },
      'format': { type: 'string' },
      'out': { type: 'string' },
      'transport': { type: 'string' },
      'host': { type: 'string' },
      'port': { type: 'string' },
    },
  })
  const [command, ...args] = positionals
  if (!command || values.help || command === 'help') {
    process.stdout.write(help)
    return
  }

  function arity(min: number, max = min) {
    if (args.length < min || args.length > max)
      throw new Error(`Invalid arguments for "${command}". See --help.`)
  }
  function print(result: unknown) {
    process.stdout.write(`${values.json ? JSON.stringify(result, null, 2) : inspect(result, { colors: process.stdout.isTTY, depth: null, maxArrayLength: null })}\n`)
  }

  if (command === 'schema') {
    arity(0)
    process.stdout.write(`${JSON.stringify(componentManifestJsonSchema(), null, 2)}\n`)
    return
  }
  if (command === 'validate') {
    arity(1)
    const manifest = validateManifest(JSON.parse(readFileSync(args[0], 'utf8')))
    print({ valid: true, schemaVersion: manifest.schemaVersion, components: manifest.components.length })
    return
  }
  if (command === 'mcp') {
    arity(0)
    if (!values.root)
      throw new Error('MCP requires --root to restrict accessible projects.')
    const knowledge = new ComponentKnowledge({ root: values.root, cacheDirectory: values['cache-dir'] })
    const transport = oneOf(values.transport, 'transport', ['stdio', 'http']) ?? 'stdio'
    const { serveComponentStdio, createComponentHttpServer } = await import('./src/mcp')
    if (transport === 'stdio') {
      serveComponentStdio(knowledge)
    }
    else {
      const host = values.host ?? '127.0.0.1'
      const port = integer(values.port, 'port') ?? 7337
      const server = createComponentHttpServer(knowledge, { host, token: process.env.COMPONENT_INTELLIGENCE_MCP_TOKEN })
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(port, host, resolve)
      })
      const address = server.address()
      const formattedHost = host.includes(':') ? `[${host}]` : host
      console.error(`Component Intelligence MCP listening at http://${formattedHost}:${typeof address === 'object' ? address?.port : port}/mcp`)
    }
    return
  }
  const project = resolve(values.root ?? '.')
  const knowledge = new ComponentKnowledge({
    root: values.workspace ?? project,
    cacheDirectory: values['cache-dir'] ?? join(process.env.XDG_CACHE_HOME ?? join(homedir(), '.cache'), 'component-intelligence'),
  })
  const paging = { offset: integer(values.offset, 'offset'), limit: integer(values.limit, 'limit') }
  const filter = {
    ...paging,
    visibility: oneOf(values.visibility, 'visibility', ['public', 'internal', 'unknown']),
    format: oneOf(values.format, 'format', ['sfc', 'ts', 'tsx', 'js', 'jsx']),
  }

  switch (command) {
    case 'scan':
      arity(0)
      print(knowledge.scanProject(project, values.force))
      break
    case 'refresh':
      arity(0)
      print(knowledge.refreshProject(project))
      break
    case 'info':
      arity(0)
      print(knowledge.getProjectInfo(project))
      break
    case 'list':
      arity(0)
      print(knowledge.listComponents(project, filter))
      break
    case 'search':
      arity(1)
      print(knowledge.searchComponents(args[0], project, filter))
      break
    case 'show':
      arity(1)
      print(knowledge.getComponent(args[0], project))
      break
    case 'props':
    case 'events':
    case 'slots':
    case 'exposed':
      arity(1)
      print(knowledge.componentApi(args[0], command, project))
      break
    case 'type':
      arity(1)
      print(knowledge.getTypeDefinition(args[0], project, values.component))
      break
    case 'examples':
      arity(1)
      print(knowledge.listExamples(args[0], project, paging))
      break
    case 'example':
      arity(2)
      print(knowledge.getExample(args[0], args[1], project))
      break
    case 'relations':
      arity(1)
      print(knowledge.getRelations(args[0], project))
      break
    case 'diagnostics':
      arity(0, 1)
      print(knowledge.getDiagnostics(project, args[0], paging))
      break
    case 'export': {
      arity(0, 1)
      const { json } = knowledge.exportManifest(project, args[0])
      if (values.out)
        writeFileSync(values.out, json)
      else
        process.stdout.write(json)
      break
    }
    default:
      throw new Error(`Unknown command "${command}". See --help.`)
  }
}

run().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
