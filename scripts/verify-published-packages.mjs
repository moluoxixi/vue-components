import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import process from 'node:process'
import { parseArgs } from 'node:util'
import {
  checkCliHelp,
  createBrowserBuildArgs,
  createBrowserConsumerBatches,
  createBrowserReplContractStubSource,
  createBrowserSmokeSource,
  createBrowserViteConfigSource,
  createNodeSmokeSource,
  createPackedConsumerManifest,
  createPnpmInvocation,
  createTypeSmokeSource,
  getBrowserBundleForbiddenFragments,
  getBrowserConsumerSpecifiers,
  getNodeRuntimeSpecifiers,
  getPackedBrowserApplications,
  getPublicSpecifier,
  getTypedJavaScriptEntrypoints,
} from './published-package-verifier.mjs'
import { verifyRegistryConsumer } from './registry-package-verifier.mjs'

const workspaceRoot = resolve(import.meta.dirname, '..')
const { values: { browser: browserMode, registry, only } } = parseArgs({
  options: { browser: { type: 'boolean' }, only: { type: 'string' }, registry: { type: 'boolean' } },
})
if (only !== undefined && (!registry || browserMode))
  throw new Error('--only requires --registry without --browser.')

const bundledPnpmCli = [
  resolve(dirname(process.execPath), 'node_modules/pnpm/bin/pnpm.mjs'),
  resolve(dirname(process.execPath), 'node_modules/pnpm/bin/pnpm.cjs'),
  resolve(dirname(process.execPath), 'node_modules/corepack/dist/pnpm.js'),
].find(candidate => existsSync(candidate))
const pnpmCli = process.env.npm_execpath || bundledPnpmCli

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: workspaceRoot,
    encoding: 'utf8',
    shell: false,
    stdio: options.capture ? 'pipe' : 'inherit',
    ...options,
  })
  if (result.status !== 0) {
    const diagnostics = [result.error?.message, result.signal, result.stdout, result.stderr].filter(Boolean).join('\n')
    throw new Error(`${command} ${args.join(' ')} failed${diagnostics ? `:\n${diagnostics}` : ''}`)
  }
  return result.stdout ?? ''
}

function runPnpm(args, options) {
  const { argsPrefix: pnpmPrefix, command: pnpmCommand } = createPnpmInvocation(
    process.platform,
    process.execPath,
    pnpmCli,
  )
  return run(pnpmCommand, [...pnpmPrefix, ...args], options)
}

async function serveDirectory(directory, mountPath = '/') {
  const resolvedDirectory = resolve(directory)
  const normalizedMountPath = mountPath === '/'
    ? '/'
    : `/${mountPath.split('/').filter(Boolean).join('/')}/`
  const mimeTypes = {
    '.css': 'text/css; charset=utf-8',
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
  }
  const server = createServer(async (request, response) => {
    try {
      const pathname = decodeURIComponent(new URL(request.url ?? '/', 'http://localhost').pathname)
      if (normalizedMountPath !== '/' && !pathname.startsWith(normalizedMountPath)) {
        response.writeHead(404).end('Not found')
        return
      }
      const relativePath = pathname === normalizedMountPath
        ? 'index.html'
        : pathname.slice(normalizedMountPath.length)
      const filePath = resolve(resolvedDirectory, relativePath)
      if (filePath !== resolvedDirectory && !filePath.startsWith(`${resolvedDirectory}${sep}`)) {
        response.writeHead(403).end('Forbidden')
        return
      }
      const contents = await readFile(filePath)
      response.writeHead(200, { 'Content-Type': mimeTypes[extname(filePath)] ?? 'application/octet-stream' })
      response.end(contents)
    }
    catch {
      response.writeHead(404).end('Not found')
    }
  })

  await new Promise((resolveListen, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolveListen)
  })
  const address = server.address()
  if (!address || typeof address === 'string') {
    server.close()
    throw new Error('Unable to determine packed browser consumer server address.')
  }

  return {
    close: () => new Promise((resolveClose, reject) => {
      server.close(error => error ? reject(error) : resolveClose())
    }),
    url: `http://127.0.0.1:${address.port}`,
  }
}

async function readJavaScriptOutput(directory) {
  const entries = await readdir(directory, { withFileTypes: true })
  const contents = await Promise.all(entries.map(async (entry) => {
    const entryPath = resolve(directory, entry.name)
    if (entry.isDirectory())
      return readJavaScriptOutput(entryPath)
    return /\.(?:c|m)?js$/.test(entry.name) ? readFile(entryPath, 'utf8') : ''
  }))
  return contents.join('\n')
}

async function verifyBrowserConsumer(consumerDirectory, publishable, registryOptions) {
  const specifiers = registryOptions?.specifiers ?? getBrowserConsumerSpecifiers(publishable.map(({ manifest }) => manifest))
  const batches = createBrowserConsumerBatches(specifiers)
  await copyFile(resolve(import.meta.dirname, 'vite-chunks.ts'), resolve(consumerDirectory, 'vite-chunks.ts'))
  const forbiddenFragments = getBrowserBundleForbiddenFragments(
    publishable.map(({ manifest }) => manifest),
  )
  const { chromium } = await import('@playwright/test')
  let browser
  try {
    browser = await chromium.launch()
    for (const [batchIndex, batch] of batches.entries()) {
      const browserDirectory = resolve(consumerDirectory, `browser-${batchIndex}`)
      const browserSourceDirectory = resolve(browserDirectory, 'src')
      await mkdir(browserSourceDirectory, { recursive: true })
      await writeFile(resolve(browserDirectory, 'index.html'), [
        '<!doctype html>',
        '<html>',
        '<head><meta charset="UTF-8"><title>Packed browser consumer</title></head>',
        '<body><script type="module" src="/src/main.mjs"></script></body>',
        '</html>',
      ].join('\n'))
      await writeFile(
        resolve(browserSourceDirectory, 'main.mjs'),
        createBrowserSmokeSource(batch.javaScript, batch.stylesheets, registryOptions?.styleSelectors),
      )
      await writeFile(
        resolve(browserSourceDirectory, 'vue-repl-contract-stub.mjs'),
        createBrowserReplContractStubSource(),
      )
      await writeFile(
        resolve(browserDirectory, 'vite.config.mjs'),
        createBrowserViteConfigSource(batch.javaScript),
      )
      if (registryOptions)
        registryOptions.build(browserDirectory)
      else
        runPnpm(createBrowserBuildArgs(consumerDirectory, browserDirectory))
      const browserOutput = await readJavaScriptOutput(resolve(browserDirectory, 'dist'))
      const leakedFragments = forbiddenFragments.filter(fragment => browserOutput.includes(fragment))
      if (leakedFragments.length > 0) {
        throw new Error(
          `Packed browser bundle batch ${batchIndex + 1} contains server-only fragments: ${leakedFragments.join(', ')}`,
        )
      }

      const staticServer = await serveDirectory(resolve(browserDirectory, 'dist'))
      let page
      try {
        page = await browser.newPage()
        const pageErrors = []
        page.on('pageerror', error => pageErrors.push(error.message))
        await page.goto(staticServer.url)
        try {
          await page.waitForFunction(
            () => window.__PACKED_BROWSER_SMOKE__ !== undefined,
            undefined,
            { timeout: 15_000 },
          )
        }
        catch (error) {
          if (pageErrors.length > 0)
            throw new Error(`Browser errors: ${pageErrors.join('; ')}`, { cause: error })
          throw error
        }
        const result = await page.evaluate(() => window.__PACKED_BROWSER_SMOKE__)
        const failedAssertions = Object.entries(result).filter(([, passed]) => passed !== true).map(([name]) => name)
        if (pageErrors.length > 0 || failedAssertions.length > 0) {
          throw new Error([
            pageErrors.length > 0 ? `Browser errors: ${pageErrors.join('; ')}` : undefined,
            failedAssertions.length > 0 ? `Failed assertions: ${failedAssertions.join(', ')}` : undefined,
          ].filter(Boolean).join('\n'))
        }
      }
      finally {
        try {
          await page?.close()
        }
        finally {
          await staticServer.close()
        }
      }
    }

    const applications = getPackedBrowserApplications(
      publishable.map(({ manifest }) => manifest),
    )
    for (const application of applications) {
      const packageDirectory = resolve(
        consumerDirectory,
        'node_modules',
        ...application.packageName.split('/'),
        application.directory,
      )
      if (!existsSync(packageDirectory)) {
        throw new Error(
          `Packed browser application ${application.packageName}/${application.directory} is missing.`,
        )
      }
      const browserOutput = await readJavaScriptOutput(packageDirectory)
      const leakedFragments = application.forbiddenFragments
        .filter(fragment => browserOutput.includes(fragment))
      if (leakedFragments.length > 0) {
        throw new Error(
          `Packed browser application ${application.packageName} contains server-only fragments: ${leakedFragments.join(', ')}`,
        )
      }

      const staticServer = await serveDirectory(packageDirectory, application.mountPath)
      let page
      try {
        page = await browser.newPage()
        const pageErrors = []
        page.on('pageerror', error => pageErrors.push(error.message))
        await page.goto(`${staticServer.url}${application.mountPath}`)
        await page.waitForSelector(application.readySelector, { timeout: 15_000 })
        if (pageErrors.length > 0)
          throw new Error(`Browser errors: ${pageErrors.join('; ')}`)
      }
      finally {
        try {
          await page?.close()
        }
        finally {
          await staticServer.close()
        }
      }
    }
  }
  finally {
    await browser?.close()
  }

  console.log(`Verified ${specifiers.javaScript.length} browser JavaScript entries, ${specifiers.stylesheets.length} stylesheet entries, and packed browser applications from ${batches.length} batches.`)
}

async function verifyPackedConsumer(temporaryRoot) {
  const { parse } = await import('yaml')
  const rootManifest = JSON.parse(await readFile(resolve(workspaceRoot, 'package.json'), 'utf8'))
  const workspaceManifest = parse(await readFile(resolve(workspaceRoot, 'pnpm-workspace.yaml'), 'utf8'))
  const browserBundlerVersion = browserMode ? workspaceManifest.catalogs?.dev?.vite : undefined
  if (browserMode && typeof browserBundlerVersion !== 'string')
    throw new Error('pnpm-workspace.yaml must define catalogs.dev.vite for the packed browser consumer.')
  const workspace = JSON.parse(runPnpm(['list', '-r', '--depth', '-1', '--json'], { capture: true }))
  const packages = workspace.filter(pkg => pkg.path !== workspaceRoot && pkg.name)
  const publishable = []

  for (const pkg of packages) {
    const manifest = JSON.parse(await readFile(resolve(pkg.path, 'package.json'), 'utf8'))
    if (manifest.private === true || !manifest.version)
      continue
    publishable.push({ manifest, path: pkg.path })
  }

  const packDirectory = resolve(temporaryRoot, 'packs')
  const consumerDirectory = resolve(temporaryRoot, 'consumer')

  await mkdir(packDirectory, { recursive: true })
  const packedPackages = []
  for (const pkg of publishable) {
    const output = runPnpm([
      '--config.ignore-scripts=true',
      '--dir',
      pkg.path,
      'pack',
      '--pack-destination',
      packDirectory,
      '--json',
    ], { capture: true })
    const packed = JSON.parse(output)
    const filename = Array.isArray(packed) ? packed[0]?.filename : packed.filename
    if (!filename)
      throw new Error(`pnpm pack did not report a tarball for ${pkg.manifest.name}`)
    const tarball = resolve(packDirectory, basename(filename))
    packedPackages.push({ name: pkg.manifest.name, tarball })
    runPnpm(['exec', 'publint', tarball, '--strict'], { capture: true })
    const entrypoints = getTypedJavaScriptEntrypoints(pkg.manifest)
    runPnpm([
      'exec',
      'attw',
      tarball,
      '--profile',
      'esm-only',
      '--no-emoji',
      ...(entrypoints.length > 0 ? ['--entrypoints', ...entrypoints] : []),
    ], { capture: true })
    console.log(`Verified packed exports for ${pkg.manifest.name}.`)
  }

  await mkdir(consumerDirectory, { recursive: true })
  const packedDependencies = Object.fromEntries(packedPackages.map(({ name, tarball }) => [
    name,
    `file:${tarball.replaceAll('\\', '/')}`,
  ]))
  const themeManifest = publishable.find(({ manifest }) => (
    manifest.name === '@moluoxixi/vitepress-theme-element-plus'
  ))?.manifest
  const vitepressPeerVersion = themeManifest?.peerDependencies?.vitepress
  if (typeof vitepressPeerVersion !== 'string')
    throw new Error('The documentation theme package must declare its VitePress peer dependency.')
  const consumerManifest = createPackedConsumerManifest({
    browserBundlerVersion,
    packageManager: rootManifest.packageManager,
    packedDependencies,
  })
  consumerManifest.devDependencies = {
    ...consumerManifest.devDependencies,
    vitepress: vitepressPeerVersion,
  }
  await writeFile(resolve(consumerDirectory, 'package.json'), JSON.stringify(consumerManifest))
  await writeFile(resolve(consumerDirectory, 'pnpm-workspace.yaml'), JSON.stringify({
    overrides: {
      ...packedDependencies,
      'vitepress>vite': workspaceManifest.overrides['vitepress>vite'],
    },
    trustPolicy: 'no-downgrade',
  }))
  runPnpm([
    '--dir',
    consumerDirectory,
    'install',
    '--ignore-scripts',
    '--no-lockfile',
  ])

  const consumerEntries = publishable.flatMap(({ manifest }) => (
    getTypedJavaScriptEntrypoints(manifest)
      .filter(subpath => !subpath.includes('*'))
      .map(subpath => getPublicSpecifier(manifest.name, subpath))
  ))
  const runtimeEntries = [
    ...publishable.map(({ manifest }) => manifest.name),
    ...getNodeRuntimeSpecifiers(publishable.map(({ manifest }) => manifest)),
  ]
  await writeFile(resolve(consumerDirectory, 'smoke.mjs'), createNodeSmokeSource(runtimeEntries, consumerEntries))
  await writeFile(resolve(consumerDirectory, 'smoke.mts'), createTypeSmokeSource(consumerEntries))
  await writeFile(resolve(consumerDirectory, 'tsconfig.json'), JSON.stringify({
    compilerOptions: {
      module: 'NodeNext',
      moduleResolution: 'NodeNext',
      noEmit: true,
      skipLibCheck: true,
      target: 'ESNext',
    },
    files: ['smoke.mts'],
  }))

  if (browserMode) {
    await verifyBrowserConsumer(consumerDirectory, publishable)
  }
  else {
    run(process.execPath, [resolve(consumerDirectory, 'smoke.mjs')])
    runPnpm(['--dir', consumerDirectory, 'exec', 'element-plus-docs', '--help'])
    checkCliHelp('i18n-tool', runPnpm(['--dir', consumerDirectory, 'exec', 'i18n-tool', '--help'], { capture: true }))
    // pnpm often generates a shell wrapper. npm on POSIX installs a symbolic link instead.
    if (process.platform !== 'win32') {
      const directory = resolve(consumerDirectory, 'node_modules/@moluoxixi/i18n-tool')
      const installed = JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8'))
      const link = resolve(consumerDirectory, 'i18n-tool-link')
      await symlink(resolve(directory, installed.bin['i18n-tool']), link)
      checkCliHelp('i18n-tool', run(process.execPath, [link, '--help'], { capture: true, cwd: consumerDirectory }))
    }
    else {
      console.log('Skipping POSIX i18n-tool symlink check on Windows.')
    }
    await writeFile(resolve(consumerDirectory, 'fixture.txt'), 'packed CLI fixture\n')
    await mkdir(resolve(consumerDirectory, 'content'), { recursive: true })
    await writeFile(resolve(consumerDirectory, 'content/index.md'), '# Packed documentation\n')
    await writeFile(resolve(consumerDirectory, 'element-plus-docs.config.mjs'), `
import {
  defineComponentPackage,
  defineElementPlusDocsProject,
} from '@moluoxixi/vitepress-theme-element-plus'

export default defineElementPlusDocsProject({
  documentation: {
    componentsRoute: 'components',
    defaultLocale: 'en-US',
    locales: {
      'en-US': {
        label: 'English',
        pathPrefix: '',
        sourceDirectory: 'content',
        sourceDoc: 'docs/index.md',
      },
    },
  },
  repository: { provider: 'local' },
  packages: {
    components: defineComponentPackage({
      name: '@fixture/components',
      root: 'packages/components',
      componentSource: name => \`packages/components/src/\${name}\`,
      load: async () => ({}),
      loadPlaygroundManifest: async () => ({
        imports: {
          '@fixture/components/FixtureComponent': {
            dependencies: { '@fixture/components': 'latest' },
            exports: ['FixtureComponent'],
            styleImports: ['@fixture/components/styles'],
          },
        },
        packageName: '@fixture/components',
      }),
    }),
  },
  components: [],
})
`)
    run('git', ['init', '-b', 'main'], { capture: true, cwd: consumerDirectory })
    run('git', ['config', 'user.name', 'Packed Fixture'], { capture: true, cwd: consumerDirectory })
    run('git', ['config', 'user.email', 'packed-fixture@example.test'], { capture: true, cwd: consumerDirectory })
    run('git', ['remote', 'add', 'origin', 'https://example.test/packed-fixture'], { capture: true, cwd: consumerDirectory })
    run('git', ['add', 'fixture.txt', 'content/index.md', 'element-plus-docs.config.mjs'], { capture: true, cwd: consumerDirectory })
    run('git', ['commit', '-m', 'fixture'], { capture: true, cwd: consumerDirectory })
    runPnpm(['--dir', consumerDirectory, 'exec', 'element-plus-docs', 'prepare'])
    if (!existsSync(resolve(consumerDirectory, '.generated/repository/local.json')))
      throw new Error('Packed element-plus-docs CLI did not generate the local provider snapshot.')
    if (!existsSync(resolve(consumerDirectory, '.generated/markdown/playground-manifests.json')))
      throw new Error('Packed element-plus-docs CLI did not generate the Playground manifest snapshot.')
    if (!existsSync(resolve(consumerDirectory, '.generated/content/content/index.md')))
      throw new Error('Packed element-plus-docs CLI did not project the documentation runtime content.')
    await writeFile(resolve(consumerDirectory, 'markdown-smoke.mjs'), `
import { Buffer } from 'node:buffer'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { elementPlusDocsProjectMarkdownPlugin } from '@moluoxixi/vitepress-theme-element-plus/markdown'
import { createMarkdownRenderer } from 'vitepress'
import project from './element-plus-docs.config.mjs'

const manifestsPath = resolve('.generated/markdown/playground-manifests.json')
const snapshot = JSON.parse(await readFile(manifestsPath, 'utf8'))
const entry = snapshot.packages?.components?.imports?.['@fixture/components/FixtureComponent']
if (snapshot.schemaVersion !== 1 || snapshot.packages?.components?.packageName !== '@fixture/components')
  throw new Error('Packed Playground manifest snapshot has an invalid project contract.')
if (!entry || entry.dependencies?.['@fixture/components'] !== 'latest' || !entry.exports?.includes('FixtureComponent'))
  throw new Error('Packed Playground manifest snapshot has an invalid component entry.')

const md = await createMarkdownRenderer(process.cwd())
md.use(elementPlusDocsProjectMarkdownPlugin, {
  dependencyRoot: process.cwd(),
  playgroundManifestsPath: manifestsPath,
  project,
  projectRoot: process.cwd(),
  providerOverride: 'local',
})
const html = md.render(\`:::demo Packed fixture
\\\`\\\`\\\`vue
<script setup>
import { FixtureComponent } from '@fixture/components'
</script>

<template><FixtureComponent /></template>
\\\`\\\`\\\`
:::
\`, { relativePath: 'components/fixture-component.md' })
const encodedProject = /external-project-code="([^"]+)"/.exec(html)?.[1]
const encodedJavaScriptProject = /external-project-js-code="([^"]+)"/.exec(html)?.[1]
if (!encodedProject || !encodedJavaScriptProject)
  throw new Error('Packed Markdown plugin did not render both external project variants.')
const externalProject = JSON.parse(Buffer.from(encodedProject, 'base64').toString('utf8'))
if (!externalProject.source.includes("from '@fixture/components/FixtureComponent'"))
  throw new Error('Packed Markdown plugin did not rewrite the component root import.')
if (externalProject.dependencies?.['@fixture/components'] !== 'latest')
  throw new Error('Packed Markdown plugin omitted the component dependency.')
if (!externalProject.styleImports?.includes('@fixture/components/styles'))
  throw new Error('Packed Markdown plugin omitted the component style import.')
`)
    run(process.execPath, [resolve(consumerDirectory, 'markdown-smoke.mjs')], { cwd: consumerDirectory })
    runPnpm(['--dir', consumerDirectory, 'exec', 'tsc', '-p', resolve(consumerDirectory, 'tsconfig.json')])
    console.log(`Verified ${publishable.length} packed packages and ${consumerEntries.length} public JavaScript entries.`)
  }
}

const temporaryRoot = await mkdtemp(join(tmpdir(), 'moluoxixi-packages-'))
try {
  if (registry)
    await verifyRegistryConsumer(temporaryRoot, { only, run, verifyBrowser: browserMode ? verifyBrowserConsumer : undefined })
  else
    await verifyPackedConsumer(temporaryRoot)
}
finally {
  await rm(temporaryRoot, { force: true, maxRetries: 3, recursive: true, retryDelay: 100 })
}
