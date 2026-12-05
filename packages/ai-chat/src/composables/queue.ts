import type { ChatQueueEntry, ChatRun } from '../types'
import { ref, shallowRef, watch } from 'vue'

export function useChatQueue<Request extends ChatQueueEntry>(options: {
  blockReason: () => string | undefined
  targetReason?: (request: Request) => string | undefined
  execute: (run: ChatRun<Request>) => Promise<boolean>
  onError: (message: string) => void
}) {
  const pending = shallowRef<Request[]>([])
  const running = shallowRef<ChatRun<Request>>()
  const paused = ref(false)
  const steeringId = ref<string>()

  function enqueue(request: Request): void {
    pending.value = [...pending.value, request]
  }

  function remove(request: Request): void {
    pending.value = pending.value.filter(item => item !== request)
  }

  function replace(request: Request, updated: Request): void {
    if (steeringId.value !== request.id)
      pending.value = pending.value.map(item => item === request ? updated : item)
  }

  function move(request: Request, index: number): void {
    const current = pending.value.indexOf(request)
    if (current < 0 || current === index || index < 0 || index >= pending.value.length || steeringId.value === request.id)
      return
    const items = pending.value.slice()
    items.splice(current, 1)
    items.splice(index, 0, request)
    pending.value = items
  }

  function interrupt(cause: NonNullable<ChatRun<Request>['interruption']>): Request | undefined {
    const active = running.value
    if (!active || active.interruption)
      return undefined
    active.interruption = cause
    active.controller.abort()
    return active.request
  }

  function sendNow(request: Request): void {
    if (!pending.value.includes(request) || steeringId.value || options.blockReason() || options.targetReason?.(request))
      return
    const interrupted = interrupt('prioritized')
    pending.value = [request, ...(interrupted ? [interrupted] : []), ...pending.value.filter(item => item !== request)]
    paused.value = false
  }

  function stop(): void {
    if (steeringId.value)
      return
    const interrupted = interrupt('stopped')
    if (interrupted)
      pending.value = [interrupted, ...pending.value]
    paused.value = true
  }

  function reset(items: Request[] = []): void {
    running.value?.controller.abort()
    running.value = undefined
    pending.value = items
    paused.value = Boolean(items.length)
    steeringId.value = undefined
  }

  function snapshot(): Request[] {
    const active = running.value?.request
    return active && !pending.value.includes(active) ? [active, ...pending.value] : pending.value
  }

  async function runNext(): Promise<void> {
    const next = pending.value[0]
    if (!next || running.value || paused.value || steeringId.value || options.blockReason() || options.targetReason?.(next))
      return
    const run: ChatRun<Request> = { id: crypto.randomUUID(), request: next, controller: new AbortController() }
    running.value = run
    remove(next)
    let completed = false
    try {
      completed = await options.execute(run)
    }
    catch (cause) {
      if (running.value === run && !run.controller.signal.aborted)
        options.onError(cause instanceof Error ? cause.message : String(cause))
    }
    finally {
      if (running.value === run) {
        if (!completed && !run.interruption) {
          pending.value = [next, ...pending.value]
          paused.value = true
        }
        running.value = undefined
      }
    }
  }

  watch([pending, running, paused, steeringId, options.blockReason, () => pending.value[0] && options.targetReason?.(pending.value[0])], runNext, { flush: 'post' })
  return { pending, running, paused, steeringId, enqueue, remove, replace, move, sendNow, stop, reset, snapshot }
}
