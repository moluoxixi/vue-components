import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import process from 'node:process'
import {
  checkCliHelp,
  createNodeSmokeSource,
  createTypeSmokeSource,
  getPublicSpecifier,
  getTypedJavaScriptEntrypoints,
} from './published-package-verifier.mjs'

// https://github.com/moluoxixi/vue-components/actions/runs/48984189605/job/150663759688
// SHA-512 of the public tarballs, not local pnpm pack output or a mutable dist-tag.
const release = {
  'config-form-local': {
    version: '0.1.5',
    integrity: 'sha512-0s8bZjXPkJU/zU7KZxjugdnKXxBs0F41Ffg19iviipkBh1b7gTpsYU55Of7Vp/ocAnrulakrZprlGyOvEgeIAw==',
    entries: ['.', './mcp'],
    symbol: 'startLocalWorkspace',
    bin: 'config-form',
  },
  'config-form-prototype-runtime': {
    version: '0.2.6',
    integrity: 'sha512-EFcJzZ2neI4KXnDuBb3GI+E75uRS5sLHcMiKD8kW6hrvamrgiBh52AFX1NbiwgthBBAh7fYSlaELStpKQ/NHUQ==',
    entries: ['.', './session', './vue'],
    symbol: 'PROTOTYPE_SESSION_VERSION',
    browser: ['.', './session', './vue'],
    style: './vue/style',
    selector: '.mx-prototype-host',
  },
  'config-form-source': {
    version: '0.1.6',
    integrity: 'sha512-FL98EXXRZoQ/w0P/sQ1fA1l9g+GeJWV4GqZsstJwnHh/7b/WbYIvHtS3Mtps72I9k4gFayVXyrnXvwxKTKGEfw==',
    entries: ['.', './generator', './viewer'],
    symbol: 'generateVueSource',
    browser: ['.', './generator', './viewer'],
    style: './viewer/style',
    selector: '.config-form-source-viewer',
  },
  'config-form-studio': {
    version: '0.1.5',
    integrity: 'sha512-oQVgL+aU3U4PO7aD4qf6FaNV6FUN4lu/MexElAgr1Dkq+5GNnPQ3LpHuDm1cJvG7MyGk0ZiRO6Id8NMdGqqiVA==',
    entries: ['.', './client'],
    symbol: 'generateProjectSource',
    browser: ['.', './client'],
  },
  'i18n-tool': {
    version: '1.0.2',
    integrity: 'sha512-R7+qchiPCSu4HDS1/TRK/iyffnrEu4Dm27gYw1OsiI2h8hjg31QWKa1GHstMWgs4JcthEpnYWJiLHlJMfnnHvg==',
    entries: ['.', './config', './core', './protocol', './server'],
    symbol: 'analyzeTranslationGaps',
    browser: ['./protocol'],
    bin: 'i18n-tool',
  },
  'ai-chat': {
    version: '0.1.1',
    integrity: 'sha512-tjOFtdfM5KLQuTgBe8VE3XQBv5E0uEDW8Jp5bdqIz80xVvXFgg3bHIs9eK3zN1Rh1n6WT4m9cyXoWK91VQNd/g==',
    entries: ['.', './protocol', './server'],
    symbol: 'ChatWorkspace',
    browser: ['.', './protocol'],
    style: './style.css',
    selector: '.ai-chat-workspace',
  },
  'ai-doc-assistant': {
    version: '2.0.3',
    integrity: 'sha512-TtBMl5vjGXuZr5FKOo7fYIN3/OF+UVBwyQDukOrs9IwjO0OtMfA4qMnxFp9SV2k6XXzxbwpQgTq75h/wkh9LRA==',
    entries: ['.', './api-contract', './documentation', './mcp'],
    symbol: 'discoverComponentSources',
    browser: ['./api-contract'],
    bin: 'component-intelligence',
  },
}

const registry = 'https://registry.npmjs.org/'

export function getRegistryTargets(only) {
  if (only !== undefined && !Object.hasOwn(release, only))
    throw new Error(`Unknown registry package: ${only}. Choose one of: ${Object.keys(release).join(', ')}.`)
  return Object.entries(release)
    .filter(([id]) => only === undefined || id === only)
    .map(([id, target]) => ({ name: `@moluoxixi/${id}`, ...target }))
}

export function checkRegistryLock(packages, targets) {
  for (const [key, pkg] of Object.entries(packages)) {
    if (key && !pkg.inBundle && (pkg.link || !pkg.resolved?.startsWith(registry) || !pkg.integrity))
      throw new Error(`Non-registry or unverified dependency: ${key}`)
  }
  for (const { name, version, integrity } of targets) {
    const item = packages[`node_modules/${name}`]
    if (item?.version !== version || item.integrity !== integrity)
      throw new Error(`Wrong version or SHA-512 for ${name}@${version}`)
  }
}

export function checkRegistryManifest(target, manifest, directory) {
  const { name, version, entries, style, bin } = target
  if (manifest.name !== name || manifest.version !== version)
    throw new Error(`Unexpected installed manifest for ${name}@${version}`)
  const typed = getTypedJavaScriptEntrypoints(manifest)
  for (const entry of entries) {
    const value = manifest.exports?.[entry]
    if (!typed.includes(entry) || !existsSync(resolve(directory, value.import)) || !existsSync(resolve(directory, value.types)))
      throw new Error(`Missing JS or declarations for ${getPublicSpecifier(name, entry)}`)
  }
  if (style) {
    const value = manifest.exports[style]
    const file = typeof value === 'string' ? value : value?.default
    if (!file || !existsSync(resolve(directory, file)))
      throw new Error(`Missing stylesheet for ${getPublicSpecifier(name, style)}`)
  }
  if (bin && (!manifest.bin?.[bin] || !existsSync(resolve(directory, manifest.bin[bin]))))
    throw new Error(`Missing bin: ${bin}`)
  for (const field of ['dependencies', 'optionalDependencies', 'peerDependencies']) {
    for (const [dependency, spec] of Object.entries(manifest[field] ?? {})) {
      if (/^(?:workspace|catalog|link|file):/.test(spec))
        throw new Error(`Non-portable ${name} ${field}.${dependency}: ${spec}`)
    }
  }
}

export function registryEnvironment(home, env = process.env) {
  // Preserve connectivity, not user npmrc, credentials, NODE_PATH or inherited npm options.
  const allowed = /^(?:path|pathext|systemroot|comspec|windir|https?_proxy|no_proxy|node_extra_ca_certs|node_use_env_proxy|ssl_cert_file)$/i
  return {
    ...Object.fromEntries(Object.entries(env).filter(([key]) => allowed.test(key))),
    HOME: home,
    USERPROFILE: home,
    APPDATA: home,
    LOCALAPPDATA: home,
    TEMP: home,
    TMP: home,
    TMPDIR: home,
    npm_config_cache: resolve(home, 'cache'),
    npm_config_userconfig: resolve(home, 'user.npmrc'),
    npm_config_globalconfig: resolve(home, 'global.npmrc'),
    npm_config_registry: registry,
    npm_config_ignore_scripts: 'true',
    npm_config_audit: 'false',
    npm_config_fund: 'false',
    npm_config_maxsockets: '4',
  }
}

export async function verifyRegistryConsumer(root, { only, run, verifyBrowser }) {
  const targets = getRegistryTargets(only)
  const cwd = resolve(root, 'consumer')
  await mkdir(cwd)
  const options = { cwd, env: registryEnvironment(root) }
  const node = (args, extra) => run(process.execPath, args, { ...options, ...extra })
  const npmCli = resolve(dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js')
  const npm = (args, extra) => process.platform === 'win32'
    ? node([npmCli, ...args], extra)
    : run('npm', args, { ...options, ...extra })

  const bins = targets.map(item => item.bin).filter(Boolean)
  const consumer = {
    private: true,
    type: 'module',
    dependencies: Object.fromEntries(targets.map(({ name, version }) => [name, version])),
    devDependencies: verifyBrowser ? { sass: '1.89.2', vite: '6.4.6' } : { typescript: '5.9.3' },
    scripts: Object.fromEntries(bins.map(bin => [`check:${bin}`, `${bin} --help`])),
  }
  await writeFile(resolve(cwd, 'package.json'), JSON.stringify(consumer))
  const installFlags = ['--ignore-scripts', '--strict-peer-deps', '--workspaces=false']
  npm(['install', '--package-lock-only', ...installFlags])
  const lock = JSON.parse(await readFile(resolve(cwd, 'package-lock.json'), 'utf8'))
  checkRegistryLock(lock.packages, targets)
  // npm ci verifies downloaded bytes against the checked lock, before any smoke imports.
  npm(['ci', ...installFlags])
  npm(['ls', '--all'], { stdio: ['ignore', 'ignore', 'inherit'] })
  const publishable = []
  for (const target of targets) {
    const directory = resolve(cwd, 'node_modules', target.name)
    const manifest = JSON.parse(await readFile(resolve(directory, 'package.json'), 'utf8'))
    checkRegistryManifest(target, manifest, directory)
    publishable.push({ manifest })
    console.log(`Installed ${target.name}@${target.version}: SHA-512, dependencies and export files verified.`)
  }

  if (verifyBrowser) {
    const styles = targets.filter(item => item.style)
    await verifyBrowser(cwd, publishable, {
      specifiers: {
        javaScript: targets.flatMap(target => (target.browser ?? []).map(path => getPublicSpecifier(target.name, path))),
        stylesheets: styles.map(target => getPublicSpecifier(target.name, target.style)),
      },
      styleSelectors: styles.map(item => item.selector),
      build: directory => node(['node_modules/vite/bin/vite.js', 'build', directory]),
    })
    return
  }

  const publicEntries = targets.flatMap(target => target.entries.map(path => getPublicSpecifier(target.name, path)))
  const runtimeEntries = publicEntries.filter(entry => !entry.endsWith('/vue') && !entry.endsWith('/viewer'))
  const rootChecks = targets.map(({ name, symbol }) => (
    `if (!Object.hasOwn(await import('${name}'), '${symbol}')) throw new Error('Missing ${name}: ${symbol}')`
  ))
  await writeFile(resolve(cwd, 'smoke.mjs'), [createNodeSmokeSource(runtimeEntries, publicEntries), ...rootChecks].join('\n'))
  const imports = targets.map(({ name, symbol }, index) => `import { ${symbol} as api${index} } from '${name}'`)
  await writeFile(resolve(cwd, 'smoke.mts'), [createTypeSmokeSource(publicEntries), ...imports].join('\n'))

  const failures = []
  function check(label, verify) {
    try {
      verify()
      console.log(`Verified ${label}.`)
    }
    catch (error) {
      failures.push(error)
    }
  }
  check(`${runtimeEntries.length} Node imports and ${targets.length} root APIs`, () => node(['smoke.mjs']))
  check(`TypeScript resolution of ${publicEntries.length} public entries`, () => node([
    'node_modules/typescript/bin/tsc',
    '--module',
    'NodeNext',
    '--target',
    'ESNext',
    '--noEmit',
    '--strict',
    '--skipLibCheck',
    '--noUncheckedSideEffectImports',
    'smoke.mts',
  ]))
  for (const bin of bins) {
    check(`npm bin: ${bin} --help`, () => {
      const shim = resolve(cwd, 'node_modules/.bin', process.platform === 'win32' ? `${bin}.cmd` : bin)
      if (!existsSync(shim))
        throw new Error(`Missing npm bin: ${bin}`)
      checkCliHelp(bin, npm(['run', '--silent', `check:${bin}`], { capture: true, timeout: 30_000 }))
    })
  }
  if (failures.length)
    throw new AggregateError(failures, 'Public npm consumer checks failed.')
}
