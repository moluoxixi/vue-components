import type { ScanJob } from '../src/shared'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, reactive } from 'vue'
import { useResource } from '../src/workbench/composables/resource'
import { createWorkbench } from '../src/workbench/composables/workbench'

const route = reactive({ params: { project: 'a' } })

function snapshot(fingerprint: string | null, status: ScanJob['status'] = 'done', id = 'next') {
  return {
    registration: { id: route.params.project },
    info: fingerprint ? { extraction: { fingerprint } } : null,
    history: fingerprint ? [{ id, status }] : [],
  }
}

let overview: ReturnType<typeof snapshot>
const read = vi.fn(async (path: string) => {
  if (path === '/projects')
    return { projects: [] }
  if (path.endsWith('/overview'))
    return structuredClone(overview)
  if (path.endsWith('/components'))
    return { items: [overview.info?.extraction.fingerprint] }
  throw new Error(path)
})
const count = (path: string) => read.mock.calls.filter(([url]) => url === path).length
vi.mock('vue-router', () => ({ useRoute: () => route }))
vi.mock('../src/workbench/services/api', () => ({
  post: async () => ({ id: 'next', status: 'running' }),
  request: (path: string) => read(path),
  errorMessage: String,
}))

let scope: ReturnType<typeof effectScope>
beforeEach(() => {
  vi.useFakeTimers()
  read.mockClear()
  route.params.project = 'a'
  scope = effectScope()
})
afterEach(() => {
  scope.stop()
  vi.useRealTimers()
})

async function openProject(fingerprint: string | null = 'before') {
  overview = snapshot(fingerprint, 'done', 'previous')
  const state = scope.run(createWorkbench)!
  const list = scope.run(() => useResource((signal) => {
    void state.revision.value
    return state.indexed.value ? state.query('components', signal) : undefined
  }))!
  await vi.advanceTimersByTimeAsync(0)
  return { ...state, list: list.value }
}

describe('workbench scan refresh', () => {
  it('loads each index once and stops polling when switching projects', async () => {
    const state = await openProject()
    overview = snapshot('before', 'running')
    await state.scan(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(state.scanBusy.value).toBe(true)
    expect(count('/projects/a/components')).toBe(1)
    route.params.project = 'b'
    overview = snapshot('other')
    await vi.advanceTimersByTimeAsync(1400)
    expect(state.list.value).toEqual({ items: ['other'] })
    expect(state.revision.value).toBe(0)
    expect(count('/projects/b/overview')).toBe(1)
    expect(count('/projects/b/components')).toBe(1)
    expect(count('/projects')).toBe(1)
  })

  it.each(['before', null])('refreshes once if the first poll returns done (prior fingerprint %s)', async (initial) => {
    const state = await openProject(initial)
    overview = snapshot('after')
    await state.scan(!initial)
    await vi.advanceTimersByTimeAsync(0)
    expect(state.list.value).toEqual({ items: ['after'] })
    state.overview.refresh()
    await vi.advanceTimersByTimeAsync(0)
    expect(state.revision.value).toBe(1)
    expect(count('/projects/a/components')).toBe(initial ? 2 : 1)
    expect(count('/projects')).toBe(2)
  })

  it.each([
    ['done', 'after', 1],
    ['done', 'before', 0],
    ['failed', 'before', 0],
  ] as const)('polls queued and running jobs, then handles %s with index %s', async (status, fingerprint, revisions) => {
    const state = await openProject()
    overview = snapshot('before', 'queued')
    await state.scan(false)
    await vi.advanceTimersByTimeAsync(0)
    overview = snapshot('before', 'running')
    await vi.advanceTimersByTimeAsync(700)
    expect(state.activeScan.value?.status).toBe('running')
    expect(state.revision.value).toBe(0)
    overview = snapshot(fingerprint, status)
    await vi.advanceTimersByTimeAsync(1400)
    expect(state.activeScan.value?.status).toBe(status)
    expect(state.list.value).toEqual({ items: [fingerprint] })
    expect(state.revision.value).toBe(revisions)
    expect(count('/projects/a/overview')).toBe(4)
    expect(count('/projects/a/components')).toBe(1 + revisions)
    expect(count('/projects')).toBe(1 + revisions)
  })
})
