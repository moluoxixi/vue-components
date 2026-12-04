import type { DesignerMaterialDefinition } from '../../../registry'
import type { DesignerDragController } from '../../DesignerCanvas/types'
import type { DesignerPaletteMaterialBindings } from '../types'
import { computed, nextTick, onBeforeUnmount, shallowRef, watch } from 'vue'
import { createDesignerNodeId } from '../../../graph'
import { captureDesignerPointer } from '../../DesignerCanvas/services'

interface UseDesignerPaletteDragOptions {
  dragController: DesignerDragController | undefined
  materialTitle: (material: DesignerMaterialDefinition) => string
  onAddMaterial: (materialKey: string) => void
  readonly: () => boolean | undefined
  touchGrip?: () => boolean | undefined
}

export function useDesignerPaletteDrag(options: UseDesignerPaletteDragOptions) {
  let activePointerId: number | undefined
  let activePointerTarget: HTMLElement | undefined
  let dragActivated = false
  let suppressClick = false
  let keyboardStartFrame: number | undefined
  let keyboardStartToken = 0
  let keyboardStartPending = false
  const keyboardStartFailure = shallowRef<DesignerMaterialDefinition>()

  function cancelKeyboardStart(): void {
    keyboardStartToken += 1
    keyboardStartPending = false
    keyboardStartFailure.value = undefined
    window.removeEventListener('keydown', handleKeyboardStartEscape, true)
    if (keyboardStartFrame !== undefined)
      window.cancelAnimationFrame(keyboardStartFrame)
    keyboardStartFrame = undefined
  }

  function handleKeyboardStartEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape')
      return
    event.preventDefault()
    event.stopPropagation()
    cancelKeyboardStart()
  }

  function beginMaterialKeyboardDrag(material: DesignerMaterialDefinition): void {
    const dragController = options.dragController
    if (!dragController)
      return
    cancelKeyboardStart()
    keyboardStartPending = true
    window.addEventListener('keydown', handleKeyboardStartEscape, true)
    const candidateId = createDesignerNodeId('candidate')
    const token = keyboardStartToken
    let attempts = 0
    const attempt = (): void => {
      keyboardStartFrame = undefined
      if (token !== keyboardStartToken)
        return
      if (options.readonly() || dragController.session.value) {
        cancelKeyboardStart()
        return
      }
      if (dragController.beginMaterialKeyboard(material.key, candidateId)) {
        cancelKeyboardStart()
        return
      }
      if (attempts >= 30) {
        cancelKeyboardStart()
        keyboardStartFailure.value = material
        return
      }
      attempts += 1
      keyboardStartFrame = window.requestAnimationFrame(attempt)
    }
    // Canvas registers keyboard targets before paint; this bounded retry covers
    // the first compiled-page hand-off without creating a second candidate.
    void nextTick(attempt)
  }

  const keyboardDragSession = computed(() => {
    const session = options.dragController?.session.value
    return session?.active && session.input === 'keyboard' ? session : undefined
  })

  function handlePointerMove(event: PointerEvent): void {
    if (event.pointerId !== activePointerId)
      return
    dragActivated = options.dragController?.move({ x: event.clientX, y: event.clientY }) ?? false
    if (dragActivated)
      event.preventDefault()
  }

  function cleanupPointerDrag(): void {
    activePointerTarget?.removeEventListener('lostpointercapture', handlePointerLostCapture)
    if (activePointerId !== undefined && activePointerTarget?.hasPointerCapture?.(activePointerId))
      activePointerTarget.releasePointerCapture(activePointerId)
    activePointerId = undefined
    activePointerTarget = undefined
    window.removeEventListener('pointermove', handlePointerMove)
    window.removeEventListener('pointerup', handlePointerUp)
    window.removeEventListener('pointercancel', handlePointerCancel)
    window.removeEventListener('keydown', handlePointerDragEscape, true)
  }

  function handlePointerDragEscape(event: KeyboardEvent): void {
    if (event.key !== 'Escape')
      return
    event.preventDefault()
    event.stopPropagation()
    options.dragController?.cancel()
    cleanupPointerDrag()
    dragActivated = false
    // The pointer is still down; swallow the click that fires on release so
    // the cancelled drag does not add the material.
    suppressClick = true
    window.addEventListener('pointerup', () => {
      window.setTimeout(() => {
        suppressClick = false
      }, 0)
    }, { once: true })
  }

  function handlePointerLostCapture(event: PointerEvent): void {
    if (event.pointerId !== activePointerId)
      return
    options.dragController?.cancel()
    cleanupPointerDrag()
    dragActivated = false
  }

  function handlePointerUp(event: PointerEvent): void {
    if (event.pointerId !== activePointerId)
      return
    const wasActive = dragActivated
    options.dragController?.finish({ x: event.clientX, y: event.clientY })
    cleanupPointerDrag()
    dragActivated = false
    if (!wasActive)
      return
    suppressClick = true
    window.setTimeout(() => {
      suppressClick = false
    }, 0)
  }

  function handlePointerCancel(event: PointerEvent): void {
    if (event.pointerId !== activePointerId)
      return
    options.dragController?.cancel()
    cleanupPointerDrag()
    dragActivated = false
  }

  function prepareMaterialDrag(material: DesignerMaterialDefinition, event: PointerEvent): void {
    if (options.readonly() || event.button !== 0 || !options.dragController)
      return
    cancelKeyboardStart()
    if (event.pointerType !== 'touch')
      event.preventDefault()
    options.dragController.cancel()
    activePointerId = event.pointerId
    activePointerTarget = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined
    captureDesignerPointer(activePointerTarget, event.pointerId)
    activePointerTarget?.addEventListener('lostpointercapture', handlePointerLostCapture)
    dragActivated = false
    options.dragController.beginMaterial(material.key, createDesignerNodeId('candidate'), {
      x: event.clientX,
      y: event.clientY,
    })
    window.addEventListener('pointermove', handlePointerMove, { passive: false })
    window.addEventListener('pointerup', handlePointerUp)
    window.addEventListener('pointercancel', handlePointerCancel)
    window.addEventListener('keydown', handlePointerDragEscape, true)
  }

  function addMaterial(materialKey: string): void {
    if (options.readonly() || suppressClick)
      return
    cancelKeyboardStart()
    options.onAddMaterial(materialKey)
  }

  function isMaterialKeyboardDragging(materialKey: string): boolean {
    const source = keyboardDragSession.value?.source
    return source?.type === 'material' && source.materialKey === materialKey
  }

  function handleMaterialKeydown(material: DesignerMaterialDefinition, event: KeyboardEvent): void {
    if (options.readonly())
      return

    if (event.key === 'Enter') {
      event.preventDefault()
      event.stopPropagation()
      options.dragController?.cancel()
      addMaterial(material.key)
      return
    }

    const keyboardSession = keyboardDragSession.value
    if (event.key === 'Escape' && (keyboardSession || keyboardStartPending || keyboardStartFailure.value)) {
      event.preventDefault()
      event.stopPropagation()
      cancelKeyboardStart()
      options.dragController?.cancel()
      return
    }
    if (event.key.startsWith('Arrow') && keyboardSession) {
      event.preventDefault()
      event.stopPropagation()
      options.dragController?.moveKeyboard(event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 'next' : 'previous')
      return
    }
    if (event.key !== ' ' || !options.dragController)
      return

    event.preventDefault()
    event.stopPropagation()
    if (keyboardSession)
      options.dragController.finishKeyboard()
    else
      beginMaterialKeyboardDrag(material)
  }

  function getMaterialBindings(material: DesignerMaterialDefinition): DesignerPaletteMaterialBindings {
    return {
      'aria-label': options.materialTitle(material),
      'aria-pressed': isMaterialKeyboardDragging(material.key),
      'class': [
        'mx-config-form-designer__palette-command',
        {
          'is-disabled': options.readonly(),
          'is-keyboard-dragging': isMaterialKeyboardDragging(material.key),
        },
      ],
      'data-designer-draggable': true,
      'data-material-key': material.key,
      'data-material-kind': material.kind,
      'disabled': options.readonly(),
      'onClick': (event: MouseEvent) => {
        event.stopPropagation()
        addMaterial(material.key)
      },
      'onKeydown': (event: KeyboardEvent) => handleMaterialKeydown(material, event),
      'onPointerdown': (event: PointerEvent) => {
        const touchGripVisible = options.touchGrip?.() && window.matchMedia?.('(any-pointer: coarse)').matches
        if (event.pointerType !== 'touch' || !touchGripVisible)
          prepareMaterialDrag(material, event)
      },
      'title': options.materialTitle(material),
    }
  }

  onBeforeUnmount(() => {
    cancelKeyboardStart()
    options.dragController?.cancel()
    cleanupPointerDrag()
  })

  watch(options.readonly, (readonly) => {
    if (!readonly)
      return
    options.dragController?.cancel()
    cancelKeyboardStart()
    cleanupPointerDrag()
    dragActivated = false
  })
  watch(() => options.dragController?.session.value, (session) => {
    if (session)
      cancelKeyboardStart()
  }, { flush: 'sync' })

  return {
    getMaterialBindings,
    isMaterialKeyboardDragging,
    keyboardStartFailure,
    prepareMaterialDrag,
  }
}
