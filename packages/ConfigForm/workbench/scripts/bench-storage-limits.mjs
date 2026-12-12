#!/usr/bin/env node
import { Buffer } from 'node:buffer'
import { execFileSync, fork } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { arch, platform, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { performance } from 'node:perf_hooks'
import process from 'node:process'
import { fileURLToPath, pathToFileURL } from 'node:url'

const file = fileURLToPath(import.meta.url)
const root = resolve(dirname(file), '../../../..')
const MiB = 1024 * 1024
const archiveLimit = 128 * MiB
const repositoryLimit = 24 * MiB
const sentinelKey = 'workspace-record:preferences:boundary-sentinel'
const payloadKey = 'workspace-record:preferences:boundary-payload'
const sentinelValue = 'Preserve this target-only record.'
const cases = [
  { name: 'storage-body-below', route: 'storage', scope: 'body', bytes: archiveLimit - 1, accepted: true },
  { name: 'storage-body-at', route: 'storage', scope: 'body', bytes: archiveLimit, accepted: true },
  { name: 'storage-body-above', route: 'storage', scope: 'body', bytes: archiveLimit + 1, accepted: false },
  { name: 'storage-archive-at', route: 'storage', scope: 'archive', bytes: archiveLimit, accepted: false },
  { name: 'repository-body-below', route: 'repository', scope: 'body', bytes: repositoryLimit - 1, accepted: true },
  { name: 'repository-body-at', route: 'repository', scope: 'body', bytes: repositoryLimit, accepted: true },
  { name: 'repository-body-above', route: 'repository', scope: 'body', bytes: repositoryLimit + 1, accepted: false },
]

function argument(name, fallback) {
  const index = process.argv.indexOf(name)
  return index === -1 ? fallback : process.argv[index + 1]
}

function errorDetails(error) {
  return {
    name: error?.name,
    code: error?.code,
    message: error?.message ?? String(error),
    cause: error?.cause ? { name: error.cause.name, code: error.cause.code, message: error.cause.message } : undefined,
  }
}

function assert(value, message) {
  if (!value)
    throw new Error(message)
}

function jsonBytes(value) {
  return Buffer.byteLength(JSON.stringify(value), 'utf8')
}

async function buildRuntime(directory) {
  // Resolve the already installed Vite dependency; do not fetch a second esbuild.
  const require = createRequire(join(root, 'package.json'))
  const viteRequire = createRequire(require.resolve('vite'))
  const { build } = viteRequire('esbuild')
  const output = join(directory, 'runtime.mjs')
  await build({
    absWorkingDir: root,
    stdin: {
      contents: `
        export { startLocalWorkspace } from './packages/ConfigForm/local/src/services/server.ts';
        export { sha256ContentHash, validateWorkspaceSnapshot, countWorkspaceArchive } from './packages/ConfigForm/model/index.ts';
        export { workspaceRequest, WORKSPACE_API_PATH } from './packages/ConfigForm/studio/src/client/index.ts';
      `,
      resolveDir: root,
      sourcefile: 'storage-limit-probe-entry.ts',
      loader: 'ts',
    },
    outfile: output,
    bundle: true,
    format: 'esm',
    platform: 'node',
    target: 'node24',
    conditions: ['source'],
    banner: { js: 'import { createRequire as __limitsCreateRequire } from "node:module"; const require = __limitsCreateRequire(import.meta.url);' },
    logLevel: 'warning',
  })
  return output
}

async function runProbe(testCase, runtimeFile, timeoutMs) {
  const runtime = await import(pathToFileURL(runtimeFile).href)
  const directory = await mkdtemp(join(tmpdir(), 'configform-storage-limit-case-'))
  const start = performance.now()
  let service
  let result
  try {
    service = await runtime.startLocalWorkspace({ directory, port: 0 })
    const url = `${service.url}${runtime.WORKSPACE_API_PATH}`
    const request = (route, input, fetcher = fetch) => runtime.workspaceRequest(`${url}/${route}`, input, fetcher)
    await request('storage', { action: 'write', bucket: 'preferences', records: [{ key: 'boundary-sentinel', value: sentinelValue }] })
    const before = await request('storage', { action: 'archive' })
    const setupStart = performance.now()
    let archive
    let archiveUtf8Bytes = null
    let input
    if (testCase.route === 'storage') {
      archive = {
        format: 'config-form-workspace',
        version: 1,
        records: [{ key: payloadKey, value: '' }],
        checksum: `sha256:${'0'.repeat(64)}`,
      }
      input = { action: 'import', archive, expectedTarget: before.checksum, replaceConflicts: false }
      // The payload is ASCII, so its character count equals its UTF-8 byte count.
      // Both final JSON byte counts are checked below, after the real digest is set.
      const padding = testCase.bytes - jsonBytes(testCase.scope === 'archive' ? archive : input)
      assert(padding >= 0, 'Requested boundary is smaller than its JSON envelope.')
      archive.records[0].value = 'x'.repeat(padding)
      archive.checksum = await runtime.sha256ContentHash(new TextEncoder().encode(JSON.stringify(archive.records)))
      archiveUtf8Bytes = jsonBytes(archive)
    }
    else {
      // This deliberately probes HTTP transport only. It is a valid read-only
      // repository method with an ignored ASCII padding field, not a 24 MiB project.
      input = { method: 'list', clientId: 'storage-limit-probe', args: [], padding: '' }
      input.padding = 'x'.repeat(testCase.bytes - jsonBytes(input))
    }

    let actualBodyBytes = null
    let status = null
    let responseData
    let requestError
    const setupMs = performance.now() - setupStart
    const measuredStart = performance.now()
    try {
      responseData = await request(testCase.route, input, async (requestUrl, init) => {
        assert(typeof init?.body === 'string', 'The real studio client did not send a JSON string.')
        actualBodyBytes = Buffer.byteLength(init.body, 'utf8')
        if (testCase.scope === 'body')
          assert(actualBodyBytes === testCase.bytes, `Expected ${testCase.bytes} request bytes, received ${actualBodyBytes}.`)
        else
          assert(archiveUtf8Bytes === testCase.bytes, `Expected ${testCase.bytes} archive bytes, received ${archiveUtf8Bytes}.`)
        const response = await fetch(requestUrl, { ...init, signal: AbortSignal.timeout(timeoutMs) })
        status = response.status
        return response
      })
    }
    catch (error) {
      requestError = errorDetails(error)
    }
    const requestMs = performance.now() - measuredStart
    const verifyStart = performance.now()
    const after = await request('storage', { action: 'archive' })
    // The target also holds the sentinel, so its snapshot can exceed a single import.
    await runtime.validateWorkspaceSnapshot(after)
    const targetOnly = after.records.find(entry => entry.key === sentinelKey)
    const sentinelPreserved = targetOnly?.value === sentinelValue
    const targetUnchanged = after.checksum === before.checksum
    const accepted = !requestError && status === 200
    let contentVerified = false
    if (accepted && testCase.route === 'storage') {
      contentVerified = after.records.length === 2
        && after.records.find(entry => entry.key === payloadKey)?.value === archive.records[0].value
        && after.checksum === responseData?.checksum
        && runtime.countWorkspaceArchive(after).preferences === 2
        && responseData?.counts?.preferences === 2
    }
    else if (accepted) {
      contentVerified = Array.isArray(responseData) && responseData.length === 0 && targetUnchanged
    }
    else {
      contentVerified = targetUnchanged && after.records.length === before.records.length
    }
    const exactSize = testCase.scope === 'body' ? actualBodyBytes === testCase.bytes : archiveUtf8Bytes === testCase.bytes
    const knownSocketError = ['ECONNRESET', 'EPIPE', 'UND_ERR_SOCKET'].includes(requestError?.cause?.code ?? requestError?.code)
    const cleanTooLargeResponse = status === 413 && requestError?.code === 'WORKSPACE_BODY_TOO_LARGE'
    // A socket reset proves no clean error response. Record it explicitly; do not
    // promote an arbitrary timeout or an unrelated client exception to a pass.
    const rejectionObserved = cleanTooLargeResponse || (status === null && knownSocketError)
    result = {
      case: testCase.name,
      route: testCase.route,
      sizeScope: testCase.scope,
      expectedUtf8Bytes: testCase.bytes,
      actualBodyUtf8Bytes: actualBodyBytes,
      archiveUtf8Bytes,
      envelopeBytes: archiveUtf8Bytes === null || actualBodyBytes === null ? null : actualBodyBytes - archiveUtf8Bytes,
      expected: testCase.accepted ? 'accepted' : 'body-too-large rejection without target writes',
      observed: accepted ? 'accepted' : status !== null ? 'http-rejected' : knownSocketError ? 'socket-error' : 'request-error',
      httpStatus: status,
      error: requestError ?? null,
      setupMs,
      requestMs,
      verificationMs: performance.now() - verifyStart,
      checks: {
        exactSize,
        sentinelPreserved,
        targetUnchanged,
        returnedArchiveChecksumValidated: true,
        contentVerified,
        cleanTooLargeResponse: testCase.accepted ? null : cleanTooLargeResponse,
      },
      passed: exactSize && sentinelPreserved && contentVerified && (testCase.accepted ? accepted : !accepted && targetUnchanged && rejectionObserved),
      notes: testCase.route === 'repository'
        ? 'Artificial ASCII padding on a valid read-only list request; transport limit only, not a project capacity result.'
        : testCase.scope === 'archive'
          ? 'A valid archive of exactly 128 MiB grows when wrapped by the real studio import client. This case expects the current whole-body limit to reject it.'
          : 'A valid archive with a computed SHA-256 is imported into actual SQLite, retaining the target-only preference. Accepted cases are exported again and validated.',
    }
  }
  finally {
    await service?.close()
    await rm(directory, { recursive: true, force: true })
  }
  return {
    ...result,
    caseElapsedMs: performance.now() - start,
    lifetimePeakRssBytes: process.resourceUsage().maxRSS * 1024,
    memoryScope: 'This isolated child process includes fixture creation, HTTP client, SQLite server, re-export validation and cleanup. It is a process lifetime RSS high-water mark, not an operation-only heap peak.',
    node: process.version,
  }
}

async function isolatedCase(testCase, runtimeFile, timeoutMs) {
  return await new Promise((accept) => {
    const child = fork(file, ['--child', testCase.name, '--runtime', runtimeFile, '--timeout-ms', String(timeoutMs)], {
      cwd: root,
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
    })
    let response
    let stderr = ''
    let timedOut = false
    let killTimer
    child.stderr.on('data', (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-16_384)
    })
    child.on('message', (message) => {
      response = message
    })
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      killTimer = setTimeout(() => child.kill('SIGKILL'), 1000)
    }, timeoutMs + 60_000)
    child.on('error', (error) => {
      response = { case: testCase.name, passed: false, error: errorDetails(error) }
    })
    child.on('exit', (code, signal) => {
      clearTimeout(timer)
      clearTimeout(killTimer)
      accept({
        ...(response ?? { case: testCase.name, passed: false, error: { message: timedOut ? 'Isolated case exceeded its wall-clock budget.' : 'Child exited before returning a result.' } }),
        exitCode: code,
        signal,
        stderr: stderr.trim() || undefined,
      })
    })
  })
}

async function main() {
  if (process.argv.includes('--help')) {
    process.stdout.write(`Usage: node packages/ConfigForm/workbench/scripts/bench-storage-limits.mjs [options]\n\nOptions:\n  --case NAME[,NAME...]  Select cases (default: all seven, sequential isolated processes)\n  --out FILE            Write complete JSON results, including errors\n  --timeout-ms NUMBER   Per-request budget (default: 300000); child has 60000 ms extra\n  --build-only          Compile real source modules without running capacity probes\n  --list                List case names\n\nCases:\n${cases.map(item => `  ${item.name}`).join('\n')}\n\nRequires Node 24 and the installed workspace dependencies. These are synthetic boundary probes, not latency percentile benchmarks. The browser file picker is not exercised.\n`)
    return
  }
  if (process.argv.includes('--list')) {
    process.stdout.write(`${cases.map(item => item.name).join('\n')}\n`)
    return
  }
  const timeoutMs = Number(argument('--timeout-ms', '300000'))
  assert(Number.isSafeInteger(timeoutMs) && timeoutMs > 0, '--timeout-ms must be a positive integer.')
  const childCase = argument('--child')
  if (childCase) {
    try {
      const testCase = cases.find(item => item.name === childCase)
      assert(testCase, `Unknown case: ${childCase}`)
      const runtime = argument('--runtime')
      assert(runtime, 'Missing compiled runtime.')
      process.send?.(await runProbe(testCase, runtime, timeoutMs))
    }
    catch (error) {
      process.send?.({ case: childCase, passed: false, error: errorDetails(error), lifetimePeakRssBytes: process.resourceUsage().maxRSS * 1024 })
      process.exitCode = 1
    }
    finally {
      process.disconnect?.()
    }
    return
  }

  const selection = argument('--case')?.split(',') ?? cases.map(item => item.name)
  assert(selection.length > 0 && new Set(selection).size === selection.length, 'Choose one or more unique case names.')
  assert(selection.every(name => cases.some(item => item.name === name)), 'Unknown --case; use --list.')
  const temporary = await mkdtemp(join(tmpdir(), 'configform-storage-limit-runtime-'))
  const started = new Date().toISOString()
  const output = argument('--out')
  const sourcePaths = [
    'packages/ConfigForm/model/src/storage/services/workspace-archive.ts',
    'packages/ConfigForm/local/src/services/server.ts',
    'packages/ConfigForm/studio/src/services/client.ts',
  ]
  try {
    const runtime = await buildRuntime(temporary)
    // Compilation alone cannot detect a banner/module binding collision.
    // Importing initializes the real exports but starts no HTTP server or probe.
    await import(pathToFileURL(runtime).href)
    const sourceSha256 = Object.fromEntries(await Promise.all(sourcePaths.map(async path => [path, createHash('sha256').update(await readFile(join(root, path))).digest('hex')])))
    const report = {
      format: 'config-form-storage-boundaries-v1',
      startedAt: started,
      commit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
      sourceSha256,
      runtimeSha256: createHash('sha256').update(await readFile(runtime)).digest('hex'),
      environment: { node: process.version, platform: platform(), arch: arch() },
      requestedCases: selection,
      buildOnly: process.argv.includes('--build-only'),
      methodology: {
        bytes: 'Actual serialized UTF-8 bytes; no compressed transport; real model, studio HTTP client and local SQLite service compiled with the source export condition.',
        isolation: 'Fresh Node process and fresh temporary SQLite workspace per case; cases run sequentially.',
        requestTime: 'Includes the real client JSON serialization, HTTP transfer, server import/list and parsing the response; excludes fixture construction and post-operation integrity checks.',
        memory: 'Per-child lifecycle RSS high-water mark, including setup and validation. Not a browser measurement and not a precise operation heap peak.',
        limitations: 'No browser upload/file-picker test, no P50/P95 inference from single boundary probes, no full-size project save inferred from the padded repository/list request.',
        uiGuard: { path: 'packages/ConfigForm/workbench/src/app/components/WorkspaceStorageDialog/index.vue', observation: 'Static inspection only: file.size > 128 * 1024 * 1024 is rejected before file.text()/JSON.parse.' },
      },
      cases: [],
    }
    if (!report.buildOnly) {
      for (const name of selection) {
        process.stderr.write(`Running ${name}\n`)
        const testCase = cases.find(item => item.name === name)
        report.cases.push(await isolatedCase(testCase, runtime, timeoutMs))
        if (output) {
          const path = resolve(output)
          await mkdir(dirname(path), { recursive: true })
          await writeFile(path, `${JSON.stringify(report, null, 2)}\n`)
        }
      }
    }
    report.finishedAt = new Date().toISOString()
    report.passed = report.buildOnly ? null : report.cases.every(item => item.passed)
    if (output) {
      const path = resolve(output)
      await mkdir(dirname(path), { recursive: true })
      await writeFile(path, `${JSON.stringify(report, null, 2)}\n`)
    }
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
    if (report.passed === false)
      process.exitCode = 1
  }
  finally {
    await rm(temporary, { recursive: true, force: true })
  }
}

await main()
