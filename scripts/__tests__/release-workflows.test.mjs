import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { resolve } from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { parse } from 'yaml'

const workflowDirectory = resolve(import.meta.dirname, '../../.github/workflows')
const ciWorkflow = readFileSync(resolve(workflowDirectory, 'ci.yml'), 'utf8')
const pagesWorkflow = readFileSync(resolve(workflowDirectory, 'pages.yml'), 'utf8')
const releaseWorkflow = readFileSync(resolve(workflowDirectory, 'release.yml'), 'utf8')
const pnpmLockfile = readFileSync(resolve(import.meta.dirname, '../../pnpm-lock.yaml'), 'utf8')
const workflowValidator = readFileSync(resolve(import.meta.dirname, '../validate-workflows.mjs'), 'utf8')
const pagesBuilder = readFileSync(resolve(import.meta.dirname, '../build-pages.mjs'), 'utf8')
const changesetConfig = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../.changeset/config.json'), 'utf8'))
const rootManifest = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'))
const githubTokenEnvironment = ['GITHUB_TOKEN: $', '{{ github.token }}'].join('')
const aiDocAssistantManifest = JSON.parse(readFileSync(
  resolve(import.meta.dirname, '../../packages/ai-doc-assistant/package.json'),
  'utf8',
))
const viteConfigManifest = JSON.parse(readFileSync(
  resolve(import.meta.dirname, '../../packages/vite-config/package.json'),
  'utf8',
))

describe('release workflow topology', () => {
  it('pins the same Node 24 actions across CI, Pages and release without overriding the project runtime', () => {
    const actions = { 'actions/checkout': 7, 'pnpm/action-setup': 6, 'actions/setup-node': 7 }
    for (const [action, major] of Object.entries(actions)) {
      const pins = [ciWorkflow, pagesWorkflow, releaseWorkflow].flatMap(workflow =>
        workflow.split('\n').map(line => line.trim()).filter(line => line.startsWith(`uses: ${action}@`)),
      )
      expect(pins).toHaveLength(4)
      expect(new Set(pins).size).toBe(1)
      expect(pins[0]).toMatch(new RegExp(`@[a-f0-9]{40} # v${major}\\.`))
    }
    for (const workflow of [ciWorkflow, pagesWorkflow, releaseWorkflow]) {
      expect(workflow).toContain('node-version-file: .node-version')
      expect(workflow).not.toContain('FORCE_JAVASCRIPT_ACTIONS_TO_NODE24')
    }
    expect(pagesWorkflow).toMatch(/actions\/upload-pages-artifact@[a-f0-9]{40} # v5\./)
    expect(pagesWorkflow).toMatch(/actions\/deploy-pages@[a-f0-9]{40} # v5\./)
  })

  it('keeps CI, Pages, and package publishing in separate workflows', () => {
    expect(ciWorkflow).toContain('name: CI')
    expect(ciWorkflow).not.toContain('changeset publish')
    expect(ciWorkflow).not.toContain('Deploy GitHub Pages')
    expect(pagesWorkflow).toContain('name: Pages')
    expect(releaseWorkflow).toContain('name: Release packages')
  })

  it('runs core browser suites for pull requests, main, and nightly with diagnostics', () => {
    const workflow = parse(ciWorkflow)
    expect(ciWorkflow).toContain('cron: \'0 18 * * *\'')
    expect(workflow.on.push).toEqual({ branches: ['**'] })
    expect(workflow.concurrency.group).toContain('github.event_name')
    expect(ciWorkflow).toMatch(/cancel-in-progress: \$\{\{ github\.event_name == 'pull_request' \}\}/)
    expect(ciWorkflow).toContain('name: Browser tests')
    const playwrightImage = ciWorkflow.match(/mcr\.microsoft\.com\/playwright:v([^@]+)-noble@sha256:([a-f0-9]{64})/)
    expect(playwrightImage?.[1]).toBe('1.60.0')
    expect(playwrightImage?.[2]).toBe('83192064c7510f7ee73dd63dc5f22a5e01a92c81a2e6a9c715d9e3fe55471fd9')
    expect(pnpmLockfile).toContain(`'@playwright/test@${playwrightImage?.[1]}':`)
    expect(ciWorkflow).toContain('options: --ipc=host')
    expect(workflow.jobs.browser['timeout-minutes']).toBe(40)
    expect(ciWorkflow).not.toContain('playwright install --with-deps chromium')
    expect(ciWorkflow).toContain('pnpm test:pack:browser')
    expect(ciWorkflow).toContain('pnpm -C packages/ConfigForm/playground test:e2e')
    expect(ciWorkflow).toContain('pnpm -C playgrounds/components-playground test:e2e')
    expect(ciWorkflow).toContain('if: failure()')
    expect(ciWorkflow).toContain('actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9')
    expect(ciWorkflow).toContain('packages/ConfigForm/playground/dist/playwright-report/config-form-playground')
    expect(ciWorkflow).toContain('playgrounds/components-playground/dist/test-results/components-playground')
    expect(ciWorkflow).toContain('pnpm --filter @moluoxixi/ai-doc-assistant test:mcp')
  })

  it('synchronizes only production GitHub metadata during documentation builds', () => {
    expect(ciWorkflow).not.toContain('validate-repository-metadata')
    expect(ciWorkflow).toContain(githubTokenEnvironment)
    expect(ciWorkflow).toContain('issues: read')
    expect(pagesWorkflow).toContain(githubTokenEnvironment)
    expect(pagesWorkflow).toContain('issues: read')
    expect(releaseWorkflow).not.toContain('sync-github-metadata')
    expect(releaseWorkflow).not.toContain('build:docs')
    expect(rootManifest.scripts.release).not.toContain('build:docs')
  })

  it('checks out complete history before running local Git metadata consumers', () => {
    expect(ciWorkflow).toMatch(/verify:[\s\S]*?- name: Checkout[\s\S]*?fetch-depth: 0[\s\S]*?- name: Setup pnpm/)
    expect(ciWorkflow.match(/node scripts\/prepare-local-git-metadata\.mjs/g)).toHaveLength(2)
    expect(ciWorkflow.match(/REPOSITORY_DEFAULT_BRANCH: \$\{\{ github\.event\.repository\.default_branch \}\}/g)).toHaveLength(2)
    expect(ciWorkflow).toContain('node --test scripts/__tests__/prepare-local-git-metadata.node-test.mjs')
    expect(ciWorkflow.match(/node scripts\/inspect-local-git-metadata\.mjs/g)).toHaveLength(3)
  })

  it.each([
    'packages/i18n-tool/playwright.config.ts',
    'packages/ConfigForm/local/playwright.config.ts',
    'packages/vite-config/playwright.config.ts',
    'packages/ConfigForm/playground/playwright.config.ts',
    'packages/ConfigForm/workbench/playwright.config.ts',
    'playgrounds/components-playground/playwright.config.ts',
    'packages/vitepress-theme-element-plus/playwright.config.ts',
  ])('keeps report diff capture from truncating Git history in %s', (path) => {
    const config = readFileSync(resolve(import.meta.dirname, '../../', path), 'utf8')
    expect(config).toMatch(/captureGitInfo:\s*\{\s*diff:\s*false\s*\}/)
  })

  it('limits concurrency around resource-heavy integration tests', () => {
    expect(rootManifest.scripts.test).toContain('--concurrency=1')
    expect(rootManifest.scripts.test).not.toContain('--concurrency=2')
    expect(rootManifest.scripts.test).toContain('--filter=!@moluoxixi/vite-config')
    expect(rootManifest.scripts.test).toContain('turbo run test --filter=@moluoxixi/vite-config --concurrency=1')
    expect(aiDocAssistantManifest.scripts.test).toContain('--no-file-parallelism --maxWorkers=1')
    expect(viteConfigManifest.scripts.test).toContain('--no-file-parallelism --maxWorkers=1')
    expect(rootManifest.scripts['test:coverage']).toContain('--concurrency=2')
    expect(rootManifest.scripts['test:coverage']).toContain('turbo run test:coverage --filter=@moluoxixi/vite-config --concurrency=1')
    expect(aiDocAssistantManifest.scripts['test:coverage']).toContain('--no-file-parallelism --maxWorkers=1')
    expect(viteConfigManifest.scripts['test:coverage']).toContain('--no-file-parallelism --maxWorkers=1')
  })

  it('runs a pinned official actionlint binary after checksum verification', () => {
    expect(workflowValidator).toContain('const actionlintVersion = \'1.7.12\'')
    expect(workflowValidator).toContain('github.com/rhysd/actionlint/releases/download')
    expect(workflowValidator).toContain('createHash(\'sha256\')')
    expect(workflowValidator).toContain('8aca8db96f1b94770f1b0d72b6dddcb1ebb8123cb3712530b08cc387b349a3d8')
    expect(workflowValidator).toContain('run(actionlint, workflowFiles.map')
  })

  it('starts release after successful trusted main CI runs', () => {
    expect(releaseWorkflow).toContain('workflow_run:')
    expect(releaseWorkflow).toContain('- CI')
    expect(releaseWorkflow).toContain('github.event.workflow_run.conclusion == \'success\'')
    expect(releaseWorkflow).toContain('github.event.workflow_run.event == \'push\'')
    expect(releaseWorkflow).not.toContain('schedule')
    expect(releaseWorkflow).not.toContain('workflow_dispatch')
    expect(Object.keys(parse(releaseWorkflow).on)).toEqual(['workflow_run'])
    expect(releaseWorkflow).toContain('github.event.workflow_run.head_branch == \'main\'')
    expect(releaseWorkflow).toContain('id: freshness')
    expect(releaseWorkflow).toContain('contents: write')
    expect(releaseWorkflow).toContain('id-token: write')
    expect(releaseWorkflow).toContain('NPM_CONFIG_PROVENANCE: true')
    expect(releaseWorkflow).toContain('name: Setup npm for Trusted Publishing')
    expect(releaseWorkflow).toContain('npm install --global npm@11')
    expect(releaseWorkflow).not.toContain('npm install --global npm@latest')
    expect(releaseWorkflow).toContain('npm --version')
    expect(releaseWorkflow).not.toContain('registry-url: https://registry.npmjs.org')
    expect(releaseWorkflow).not.toContain('NODE_AUTH_TOKEN:')
    expect(releaseWorkflow).not.toContain('NPM_TOKEN')
  })

  it('pins Pages to the verified revision and rejects unverified successors', () => {
    expect(pagesWorkflow).toContain('github.event.workflow_run.conclusion == \'success\'')
    expect(pagesWorkflow).toContain('contains(fromJSON(\'["push", "schedule", "workflow_dispatch"]\'), github.event.workflow_run.event)')
    expect(pagesWorkflow).toContain('github.event.workflow_run.head_branch == \'main\'')
    expect(pagesWorkflow).toContain('id: freshness')
    expect(pagesWorkflow).not.toContain('grep -v')
    expect(parse(pagesWorkflow).jobs['build-pages'].steps[0].with.ref).toBe(['$', '{{ github.event.workflow_run.head_sha }}'].join(''))
    expect(pagesWorkflow).toContain('if: needs.build-pages.outputs.deploy == \'true\'')
  })

  it('publishes the current ConfigForm Workbench as the only remote designer', () => {
    expect(pagesBuilder).toContain('runPnpm([\'--filter\', \'@moluoxixi/components-playground\', \'build\']')
    expect(pagesBuilder).not.toContain('runPnpm([\'--filter\', \'@config-form/components-playground\', \'build\']')
    expect(pagesBuilder).toContain(`runPnpm(['--filter', '@config-form/workbench', 'build']`)
    expect(pagesBuilder).toContain('CONFIG_FORM_WORKBENCH_BASE: configFormPlaygroundBase')
    expect(pagesBuilder).not.toContain(`runPnpm(['--filter', '@config-form/playground', 'build']`)
    expect(pagesBuilder).toContain(`resolve(repositoryRoot, 'packages/ConfigForm/workbench/dist')`)
    expect(pagesBuilder).toContain(`resolve(configFormPlaygroundOutput, 'designer.html')`)
    expect(pagesBuilder).toContain(`'config-form-playground/runtime-host.html'`)
    expect(pagesBuilder).toContain('ConfigForm designer entry is not the current Workbench build.')
  })

  it('versions and publishes changed packages without a release PR', () => {
    const orderedSteps = [
      '- name: Create patch changesets for changed packages',
      '- name: Detect pending changesets',
      '- name: Setup npm for Trusted Publishing',
      '- name: Version packages',
      '- name: Commit release metadata',
      '- name: Publish packages',
      '- name: Push release tags',
    ]

    let previousIndex = -1
    for (const step of orderedSteps) {
      const currentIndex = releaseWorkflow.indexOf(step)
      expect(currentIndex).toBeGreaterThan(previousIndex)
      previousIndex = currentIndex
    }

    expect(releaseWorkflow).not.toContain('changesets/action')
    expect(releaseWorkflow).toContain('find .changeset -maxdepth 1 -type f -name \'*.md\' ! -name \'README.md\' -print -quit')
    const pendingReleaseCondition = 'if: steps.freshness.outputs.release == \'true\' && steps.changesets.outputs.release == \'true\''
    expect(releaseWorkflow.split(pendingReleaseCondition)).toHaveLength(3)
    const steps = parse(releaseWorkflow).jobs.release.steps
    for (const name of ['Setup npm for Trusted Publishing', 'Publish packages', 'Push release tags'])
      expect(steps.find(step => step.name === name).if).toBe('steps.freshness.outputs.release == \'true\'')
  })

  it.each([
    ['release.yml', 'release', ['push']],
    ['pages.yml', 'build-pages', ['push', 'schedule', 'workflow_dispatch']],
  ])(
    'gates %s by its allowed CI events and successful same-repository main CI',
    (file, job, allowedEvents) => {
      const workflow = parse(readFileSync(resolve(workflowDirectory, file), 'utf8'))
      // Evaluate the actual declarative job condition, not a duplicate policy.
      const github = {
        repository: 'moluoxixi/vue-components',
        event_name: 'workflow_run',
        ref: 'refs/heads/main',
        event: {
          workflow_run: {
            conclusion: 'success',
            event: 'push',
            head_branch: 'main',
            head_repository: { full_name: 'moluoxixi/vue-components' },
          },
        },
      }
      const allowed = () => runInNewContext(workflow.jobs[job].if, { github, contains: (values, value) => values.includes(value), fromJSON: JSON.parse })
      for (const event of ['push', 'schedule', 'workflow_dispatch']) {
        github.event.workflow_run.event = event
        expect(allowed()).toBe(allowedEvents.includes(event))
      }
      for (const event of ['pull_request', 'pull_request_target']) {
        github.event.workflow_run.event = event
        expect(allowed()).toBe(false)
      }
      github.event.workflow_run.event = 'push'
      for (const conclusion of ['failure', 'cancelled', 'skipped', 'timed_out']) {
        github.event.workflow_run.conclusion = conclusion
        expect(allowed()).toBe(false)
      }
      github.event.workflow_run.conclusion = 'success'
      github.event.workflow_run.head_branch = 'feature/example'
      expect(allowed()).toBe(false)
      github.event.workflow_run.head_branch = 'main'
      github.event.workflow_run.head_repository.full_name = 'outsider/vue-components'
      expect(allowed()).toBe(false)
      github.event_name = 'workflow_dispatch'
      expect(allowed()).toBe(false)
      expect(workflow.on.workflow_dispatch).toBeUndefined()
      expect(Object.hasOwn(parse(ciWorkflow).on, 'workflow_dispatch')).toBe(true)
      expect(parse(ciWorkflow).on.schedule).toBeDefined()
      github.ref = 'refs/heads/feature/example'
      expect(allowed()).toBe(false)
    },
  )

  it.each([['release.yml', 'release', 'release'], ['pages.yml', 'build-pages', 'deploy']])(
    'executes %s freshness gate against current, missing, stale and skip-ci revisions',
    (file, job, output) => {
      const directory = mkdtempSync(resolve(tmpdir(), 'release-gate-'))
      const git = (...args) => {
        const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8' })
        expect(result.status, result.stderr).toBe(0)
        return result.stdout.trim()
      }
      const workflow = parse(readFileSync(resolve(workflowDirectory, file), 'utf8'))
      const script = workflow.jobs[job].steps.find(step => step.id === 'freshness').run
      const gate = (sha) => {
        const resultFile = resolve(directory, 'output')
        writeFileSync(resultFile, '')
        const result = spawnSync('bash', ['-e', '-c', script], {
          cwd: directory,
          env: { ...process.env, VERIFIED_SHA: sha, GITHUB_OUTPUT: resultFile },
          encoding: 'utf8',
        })
        expect(result.status, result.stderr).toBe(0)
        return readFileSync(resultFile, 'utf8').trim()
      }
      try {
        git('init', '-b', 'main')
        git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '--allow-empty', '-m', 'verified')
        const verified = git('rev-parse', 'HEAD')
        git('update-ref', 'refs/remotes/origin/main', verified)
        expect(gate(verified)).toBe(`${output}=true`)
        expect(gate('')).toBe(`${output}=false`)
        // A skip marker is not proof that a commit only changes release metadata.
        writeFileSync(resolve(directory, 'source.js'), 'export default 42')
        git('add', 'source.js')
        git('-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-m', 'source change [skip ci]')
        const successor = git('rev-parse', 'HEAD')
        git('update-ref', 'refs/remotes/origin/main', successor)
        expect(gate(verified)).toBe(`${output}=false`)
        // A newer CI run can validate this successor; the job-level event gate
        // separately controls whether the run may publish or deploy.
        expect(gate(successor)).toBe(`${output}=true`)
        if (file === 'pages.yml') {
          git('checkout', '--detach', verified)
          expect(gate(verified)).toBe(`${output}=false`)
        }
      }
      finally {
        rmSync(directory, { recursive: true, force: true })
      }
    },
  )

  it('keeps Changesets ignore entries aligned with current workspace packages', () => {
    expect(changesetConfig.ignore).toEqual(['@config-form/playground'])
    expect(changesetConfig.ignore).not.toContain('@config-form/components-playground')
  })
})
