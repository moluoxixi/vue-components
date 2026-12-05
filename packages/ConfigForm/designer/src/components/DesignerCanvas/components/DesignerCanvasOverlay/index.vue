<script setup lang="ts">
import type { Component, CSSProperties } from 'vue'
import type { DesignerNodeAction } from '../../../DesignSurface/types'
import type { DesignerCanvasDesignPolicySpot, DesignerCanvasOverlayBox, DesignerOverlayMode } from '../../types'
import type { DesignerCanvasSlots } from '../../types/slots'
import { TriangleAlert } from '@lucide/vue'
import { useDesignerLocale } from '../../../../locale'
import { DesignerCommandHint } from '../../../DesignerCommandHint'
import { DesignerCanvasNodeToolbar } from './components'

const props = defineProps<{
  boxes: DesignerCanvasOverlayBox[]
  canResize: (nodeId: string) => boolean
  collapsedCandidateIndicator?: CSSProperties
  commandHint?: Component
  designPolicySpots: DesignerCanvasDesignPolicySpot[]
  isNodeKeyboardDragging: (nodeId: string) => boolean
  menuId: string
  menuNodeId?: string
  nodeLabel: (nodeId: string) => string
  overlayMode: DesignerOverlayMode
  readonly: boolean
  resizingNodeId?: string
}>()

const emit = defineEmits<{
  action: [action: DesignerNodeAction, nodeId: string]
  beginDrag: [event: PointerEvent, nodeId: string]
  beginResize: [event: PointerEvent, nodeId: string]
  dragKeydown: [event: KeyboardEvent, nodeId: string]
  menuAction: [action: DesignerNodeAction, nodeId: string]
  menuKeydown: [event: KeyboardEvent]
  resizeByKeyboard: [nodeId: string, delta: number]
  toggleMenu: [nodeId: string]
  toolbarKeydown: [event: KeyboardEvent]
}>()
defineSlots<Pick<DesignerCanvasSlots, 'nodeActions'>>()

const locale = useDesignerLocale()

function handleResizeKeydown(event: KeyboardEvent, nodeId: string): void {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')
    return
  event.preventDefault()
  event.stopPropagation()
  emit('resizeByKeyboard', nodeId, event.key === 'ArrowRight' ? 1 : -1)
}
</script>

<template>
  <div class="mx-config-form-designer__editor-overlay">
    <div
      v-if="props.collapsedCandidateIndicator"
      class="mx-config-form-designer__collapsed-drop-indicator"
      :style="props.collapsedCandidateIndicator"
    />
    <div
      v-for="box in props.boxes"
      :key="box.id"
      class="mx-config-form-designer__selection-box"
      :class="{ 'is-primary': box.primary, 'is-resizing': props.overlayMode === 'resizing' && box.id === props.resizingNodeId }"
      :style="box.style"
      :aria-label="box.primary ? locale.t('node.select', 'Select {label}', { label: props.nodeLabel(box.id) }) : undefined"
      :data-editor-focus-node-id="box.primary ? box.id : undefined"
      :role="box.primary ? 'group' : undefined"
      :tabindex="box.primary ? -1 : undefined"
    >
      <DesignerCanvasNodeToolbar
        v-if="box.primary"
        :node-id="box.id"
        :readonly="props.readonly"
        :command-hint="props.commandHint"
        :keyboard-dragging="props.isNodeKeyboardDragging(box.id)"
        :menu-id="props.menuId"
        :menu-open="props.menuNodeId === box.id"
        @action="emit('action', $event, box.id)"
        @begin-drag="emit('beginDrag', $event, box.id)"
        @drag-keydown="emit('dragKeydown', $event, box.id)"
        @menu-action="emit('menuAction', $event, box.id)"
        @menu-keydown="emit('menuKeydown', $event)"
        @toggle-menu="emit('toggleMenu', box.id)"
        @toolbar-keydown="emit('toolbarKeydown', $event)"
      >
        <slot name="nodeActions" :node-id="box.id" />
      </DesignerCanvasNodeToolbar>
      <DesignerCommandHint v-if="box.primary && props.canResize(box.id)" :renderer="props.commandHint" :label="locale.t('node.resize', 'Resize node')">
        <button
          type="button"
          class="mx-config-form-designer__resize-handle"
          :aria-label="locale.t('node.resize', 'Resize node')"
          :title="locale.t('node.resize', 'Resize node')"
          aria-keyshortcuts="ArrowLeft ArrowRight"
          aria-hidden="false"
          data-designer-editor-control
          @pointerdown="emit('beginResize', $event, box.id)"
          @keydown="handleResizeKeydown($event, box.id)"
        />
      </DesignerCommandHint>
    </div>
    <span
      v-for="spot in props.designPolicySpots"
      :key="`design-policy-${spot.id}`"
      class="mx-config-form-designer__design-policy-spot"
      :style="spot.style"
      :title="spot.message"
      :aria-label="spot.message"
      data-designer-editor-control
      role="img"
    >
      <TriangleAlert :size="13" aria-hidden="true" />
    </span>
  </div>
</template>
