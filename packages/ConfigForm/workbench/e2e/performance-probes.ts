import type { Page } from '@playwright/test'

export const canvas = 'iframe[data-design-runtime-variant="canvas"]'
export const preview = 'iframe[data-preview-runtime-host]'
export const node = '[data-config-node-id]'
export const viewer = '.source-pane .config-form-source-viewer__text-viewer[aria-busy="false"] .monaco-editor .view-line'

type Probe
  = | { kind: 'candidate' | 'drop', id: string }
    | { kind: 'zoom' }
    | { kind: 'insert', size: number }
    | { kind: 'edit', text: string }
    | { kind: 'preview', size: number, text: string }
    | { kind: 'handoff' }

export async function coldStart(page: Page, url: string, size?: number) {
  await page.addInitScript(({ preview, node, size }) => {
    if (window !== window.top)
      return
    performance.setResourceTimingBufferSize(4096)
    const ready = () => {
      if (size) {
        const frame = document.querySelector<HTMLIFrameElement>(preview)
        const doc = frame?.contentDocument
        return !!frame?.getBoundingClientRect().width && getComputedStyle(frame).visibility === 'visible'
          && doc?.querySelectorAll(node).length === size && doc.querySelector(node)?.textContent?.trim() === 'Title 0'
      }
      const button = document.querySelector<HTMLButtonElement>('[data-create-trigger="project-manager-import"]')
      return !!button && !button.disabled && button.getBoundingClientRect().width > 0
        && getComputedStyle(button).visibility === 'visible'
    }
    let seen = false
    const check = () => {
      const visible = ready()
      if (seen && visible)
        performance.mark('cf:ready')
      else
        requestAnimationFrame(check)
      seen = visible
    }
    requestAnimationFrame(check)
  }, { preview, node, size })
  await page.goto(url)
  await page.waitForFunction(() => performance.getEntriesByName('cf:ready').length > 0, undefined, { timeout: 60_000 })
  return page.evaluate(() => performance.getEntriesByName('cf:ready')[0]!.startTime)
}

// Both endpoints use the top window's performance clock. Read same-origin
// runtime DOM, not Playwright's auto-wait duration or the time to click.
export async function response(page: Page, probe: Probe, act: () => Promise<void>) {
  const meter = await page.evaluateHandle(({ canvas, preview, node, viewer, probe }) => {
    const visible = (element: Element | null) => !!element && element.getBoundingClientRect().width > 0
      && element.getBoundingClientRect().height > 0 && getComputedStyle(element).visibility === 'visible'
    const sheet = document.querySelector('.mx-config-form-designer__canvas-sheet')
    const width = sheet?.getBoundingClientRect().width
    const ready = () => {
      if (probe.kind === 'handoff')
        return visible(document.querySelector(viewer))
      if (probe.kind === 'zoom') {
        return !!width && !!sheet && sheet.getBoundingClientRect().width < width
          && document.querySelector('[data-camera-scale]')?.getAttribute('data-camera-scale') === '0.8'
      }
      const frame = document.querySelector<HTMLIFrameElement>(probe.kind === 'preview' ? preview : canvas)
      const doc = frame?.contentDocument
      if (!doc || !visible(frame))
        return false
      const first = doc.querySelector(node)
      if (probe.kind === 'edit')
        return visible(first) && first?.textContent?.trim() === probe.text
      const nodes = doc.querySelectorAll<HTMLElement>(node)
      if (probe.kind === 'preview')
        return nodes.length === probe.size && visible(first) && first?.textContent?.trim() === probe.text
      if (probe.kind === 'insert')
        return nodes.length === probe.size + 1 && [...nodes].some(el => el.textContent?.trim() === 'Heading' && visible(el))
      const moved = nodes[2]
      if (!moved || moved.dataset.configNodeId !== probe.id || !visible(moved))
        return false
      const overlay = visible(document.querySelector('[data-designer-drag-overlay]'))
      if (probe.kind === 'candidate')
        return overlay && moved.matches('[data-config-node-state~="candidate"]')
      return !overlay && !doc.querySelector('[data-config-node-state~="candidate"]')
    }
    if (ready())
      throw new Error(`${probe.kind}: expected transition already happened`)
    const event = {
      candidate: 'pointermove',
      drop: 'pointerup',
      zoom: 'keydown',
      edit: 'keydown',
      insert: 'click',
      preview: 'click',
      handoff: 'click',
    }[probe.kind]
    // A drag can start on the parent toolbar and finish inside the same-origin canvas.
    const child = probe.kind === 'candidate' || probe.kind === 'drop'
      ? document.querySelector<HTMLIFrameElement>(canvas)?.contentWindow
      : undefined
    const listeners = new AbortController()
    const options = { capture: true, signal: listeners.signal }
    let raf = 0
    let timeout = 0
    const stop = () => {
      listeners.abort()
      clearTimeout(timeout)
      cancelAnimationFrame(raf)
    }
    const result = new Promise<{ start: number, ms: number }>((resolve, reject) => {
      const start = (input: Event) => {
        if (!input.isTrusted || (probe.kind === 'candidate' && !((input as PointerEvent).buttons & 1)))
          return
        const source = input.currentTarget as Window
        const timestamp = input.timeStamp + (source.performance.timeOrigin - performance.timeOrigin)
        // Some automated WebKit events use a native clock. Only fall back to
        // trusted event capture if the timestamp is outside the page lifetime.
        const captured = performance.now()
        const at = timestamp >= 0 && timestamp <= captured ? timestamp : captured
        listeners.abort()
        let seen = false
        const check = () => {
          const current = ready()
          if (seen && current) {
            clearTimeout(timeout)
            resolve({ start: at, ms: performance.now() - at })
          }
          else {
            seen = current
            raf = requestAnimationFrame(check)
          }
        }
        raf = requestAnimationFrame(check)
      }
      window.addEventListener(event, start, options)
      child?.addEventListener(event, start, options)
      timeout = window.setTimeout(() => {
        stop()
        reject(new Error(`${probe.kind}: missing trusted ${event} or runtime transition`))
      }, 60_000)
    })
    return { result, stop }
  }, { canvas, preview, node, viewer, probe })
  try {
    await act()
    return await meter.evaluate(({ result }) => result)
  }
  catch (error) {
    await meter.evaluate(({ stop }) => stop())
    throw error
  }
  finally {
    await meter.dispose()
  }
}

// Sample only a continuous pointer sweep. The gap spent waiting for the
// candidate, the mouse-up assertion and Playwright calls outside it are excluded.
export async function dragFrames(page: Page, move: () => Promise<void>) {
  const meter = await page.evaluateHandle((canvas) => {
    const child = document.querySelector<HTMLIFrameElement>(canvas)?.contentWindow
    const listeners = new AbortController()
    const options = { capture: true, signal: listeners.signal }
    const frames: number[] = []
    const moves: number[] = []
    const onMove = (event: PointerEvent) => {
      if (event.isTrusted && (event.buttons & 1))
        moves.push(performance.now())
    }
    let raf = 0
    const tick = (time: number) => {
      frames.push(time)
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    window.addEventListener('pointermove', onMove, options)
    child?.addEventListener('pointermove', onMove, options)
    return {
      finish() {
        cancelAnimationFrame(raf)
        listeners.abort()
        const active = frames.filter(time => time >= moves[0]! && time <= moves.at(-1)!)
        return { moves: moves.length, intervals: active.slice(1).map((time, index) => time - active[index]!) }
      },
    }
  }, canvas)
  try {
    await move()
    return await meter.evaluate(meter => meter.finish())
  }
  catch (error) {
    await meter.evaluate(meter => meter.finish())
    throw error
  }
  finally {
    await meter.dispose()
  }
}
