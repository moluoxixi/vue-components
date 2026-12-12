<script setup lang="ts">
import type { DatasetReference } from '@moluoxixi/config-form-model'
import type { DesignerDropTarget } from '../../graph'
import type { DesignerDragAnnouncement, DesignerDragSource } from '../DesignerCanvas'
import type { DesignSurfaceEmits, DesignSurfaceExpose, DesignSurfaceProps, DesignSurfaceSlots } from './types'
import { Maximize2, Minimize2, PanelLeftClose, PanelLeftOpen, PanelRightClose, PanelRightOpen, X } from '@lucide/vue'
import { computed, nextTick, onBeforeUnmount, provide, reactive, useTemplateRef, watch } from 'vue'
import { useDesignerController } from '../../composables'
import { DESIGNER_EXPRESSION_EVALUATOR_KEY } from '../../expression'
import { createDesignPreviewModel, findDesignNode } from '../../graph'
import { createDesignerLocale, DESIGNER_LOCALE_KEY } from '../../locale'
import { DesignerCanvas } from '../DesignerCanvas'
import {
  createDesignerDesignSession,
  createDesignerMaterialCandidate,
  DESIGNER_SESSION_KEY,
} from '../DesignerCanvas/services'
import { DesignerCommandHint } from '../DesignerCommandHint'
import DesignerPalette from '../DesignerPalette'
import { DesignerPropertyPanel } from '../DesignerPropertyPanel'
import DesignerSelectionSpine from './components/DesignerSelectionSpine.vue'
import { useDesignSurfaceCommands, useDesignSurfaceWorkspace } from './composables'
import { useDesignPanelSizes } from './composables/use-design-panel-sizes'

const props = withDefaults(defineProps<DesignSurfaceProps>(), {
  datasets: () => [],
  readonly: false,
  resources: () => [],
  workspaceNavigation: 'internal',
})
const emit = defineEmits<DesignSurfaceEmits>()
defineSlots<DesignSurfaceSlots>()
const locale = reactive(createDesignerLocale(props.locale))
provide(DESIGNER_LOCALE_KEY, locale)
provide(DESIGNER_EXPRESSION_EVALUATOR_KEY, () => props.expressionEvaluator)
watch(
  () => props.locale,
  value => Object.assign(locale, createDesignerLocale(value)),
  { deep: true },
)

const {
  activeBreakpoint,
  activeWorkspaceView,
  canvasFocused,
  closeMediumPanel,
  handleRootFocusin,
  handleWorkspaceTabKeydown,
  isSidePanelOpen,
  isWorkspacePanelHidden,
  mediumPanel,
  openDrawer,
  propertiesOpen,
  rootRef,
  selectBreakpoint,
  selectWorkspaceView,
  toggleWorkspacePanel,
  workspaceId,
  workspaceMode,
  workspaceViews,
  workspaceWidth,
} = useDesignSurfaceWorkspace({
  navigation: () => props.workspaceNavigation,
  studio: Boolean(props.panelLayout),
  overlay: props.panelLayout?.overlay,
  panelsHidden: () => Boolean(props.panelsHidden) || props.previewMode === 'full',
  inspectorVisible: () => Boolean(props.showInspector),
})
const { widths, minimums, maximum, panelStyle, resizing, startResize, resizeWithKeyboard, resetWidth }
  = useDesignPanelSizes(Boolean(props.compactPanels), () => workspaceWidth.value, Boolean(props.panelLayout), () => Boolean(props.panelLayout?.reversed))
const frameWidth = computed(() => props.frameWidths?.[activeBreakpoint.value])
const paletteDocked = computed(() => props.panelLayout?.overlay && props.panelLayout.dockPalette && workspaceMode.value !== 'narrow')
const canvas = useTemplateRef<InstanceType<typeof DesignerCanvas>>('canvas')
const companionToggle = computed(() => {
  const name = props.panelLayout?.companionLabel
  const open = isSidePanelOpen('properties')
  if (name)
    return locale.locale === 'zh-CN' ? (open ? `收起${name}` : `展开${name}`) : (open ? `Hide ${name}` : `Show ${name}`)
  return open ? locale.t('designer.hideProperties', 'Hide properties') : locale.t('designer.showProperties', 'Show properties')
})

let lastAcceptedCommandId: string | undefined
const controller = useDesignerController({
  execute: (command) => {
    const result = props.commandControl.execute(command)
    if (result.changed)
      lastAcceptedCommandId = command.id
    return result
  },
  graph: () => props.graph,
  datasets: () => props.datasets,
  surfaceId: () => props.surfaceId,
  registry: () => props.registry,
  readonly: () => props.readonly,
  onDiagnostics: diagnostics => emit('diagnostics', diagnostics),
  onSelectionChange: (nodeId, nodeIds) => {
    emit('selectionChange', nodeId)
    emit('selectionSetChange', nodeIds, nodeId)
  },
})

watch(controller.selectedId, (nodeId) => {
  if (!props.panelLayout && nodeId && workspaceMode.value === 'desktop' && !canvasFocused.value)
    propertiesOpen.value = true
})

const designSession = createDesignerDesignSession(controller, {
  commitMaterial: (source, target) => {
    const candidate = createDesignerMaterialCandidate(props.registry, source.materialKey, source.candidateId)
    if (
      !candidate
      || !controller.dispatch({
        id: `drop-${source.candidateId}`,
        label: 'Insert component',
        actions: [
          {
            type: 'operation.apply',
            operations: [
              {
                type: 'node.insert',
                surfaceId: props.surfaceId,
                subgraph: candidate.subgraph,
                target,
              },
            ],
          },
        ],
      })
    ) {
      return
    }
    controller.select(candidate.node.id)
    // A docked palette must not resize the canvas between pickup and placement.
    if (paletteDocked.value)
      return
    if (props.panelLayout)
      closeResourceDrawer()
    else if (workspaceMode.value === 'narrow')
      activeWorkspaceView.value = 'canvas'
    else if (workspaceMode.value === 'medium')
      mediumPanel.value = 'properties'
  },
  commitNode: commitNodeMove,
})
const dragController = designSession.drag
provide(DESIGNER_SESSION_KEY, designSession)
onBeforeUnmount(designSession.dispose)

function closeResourceDrawer(): void {
  if (openDrawer.value === 'palette')
    dismissDrawer('palette')
}

function dismissDrawer(view: 'palette' | 'properties'): void {
  if (openDrawer.value === view)
    emit('drawerClose')
  closeMediumPanel(view)
}

// Double clicking a canvas node promotes it into the inspector: narrow and
// medium layouts reveal the properties panel, and the first property control
// receives focus so editing can start immediately.
async function handleCanvasInspect(nodeId: string, path?: readonly (string | number)[]): Promise<void> {
  canvasFocused.value = false
  controller.select(nodeId)
  if (props.panelLayout?.overlay)
    selectWorkspaceView('properties')
  else if (workspaceMode.value === 'narrow')
    activeWorkspaceView.value = 'properties'
  else if (workspaceMode.value === 'medium')
    mediumPanel.value = 'properties'
  else if (!isSidePanelOpen('properties'))
    toggleWorkspacePanel('properties')
  emit('inspect')
  await nextTick()
  const tab = path?.some(key => ['required', 'requiredMessage', 'validation', 'validateOn'].includes(String(key)))
    ? 'validation'
    : path?.includes('interactions')
      ? 'interactions'
      : 'properties'
  rootRef.value?.querySelector<HTMLButtonElement>(`[data-property-tab="${tab}"]`)?.click()
  await nextTick()
  const panel = rootRef.value?.querySelector(`[data-property-panel="${tab}"]`)
  const fields = panel?.querySelectorAll<HTMLElement>('input:not([disabled], [type="hidden"]), textarea:not([disabled]), select:not([disabled]), [role="combobox"]:not([aria-disabled="true"])')
  const field = Array.from(fields ?? []).find(control => control.getClientRects().length)
  const focusTarget = field ?? rootRef.value?.querySelector<HTMLElement>(`[data-property-tab="${tab}"]`)
  focusTarget?.focus()
}

function dragSourceLabel(source: DesignerDragSource): string {
  if (source.type === 'material') {
    const material = props.registry.getMaterial(source.materialKey)
    return material ? locale.materialTitle(material) : source.materialKey
  }
  const node = findDesignNode(controller.graph.value, source.nodeId)?.node
  if (!node)
    return source.nodeId
  if (node.kind === 'field')
    return node.label || node.field
  const material = props.registry.getMaterial(node.component)
  return material ? locale.materialTitle(material) : node.component
}

function dragTargetLabel(target: DesignerDropTarget | undefined): string {
  if (!target)
    return locale.t('drag.targetUnavailable', 'an unavailable position')
  const position = (target.index ?? 0) + 1
  if (target.parentId === null)
    return locale.t('drag.targetPage', 'at page position {position}', { position })
  const parent = findDesignNode(controller.graph.value, target.parentId)?.node
  const parentMaterial = parent ? props.registry.getMaterial(parent.component) : undefined
  const parentLabel = parentMaterial ? locale.materialTitle(parentMaterial) : target.parentId
  const slot
    = target.slot && parentMaterial
      ? locale.materialSlotTitle(parentMaterial, target.slot, target.slot)
      : (target.slot ?? locale.t('drag.defaultSlot', 'default slot'))
  return locale.t('drag.targetSlot', 'in {parent}, {slot}, position {position}', {
    parent: parentLabel,
    slot,
    position,
  })
}

function formatDragAnnouncement(announcement: DesignerDragAnnouncement): string {
  const item = dragSourceLabel(announcement.source)
  const target = dragTargetLabel(announcement.target)
  if (announcement.type === 'picked-up') {
    return locale.t(
      'drag.pickedUp',
      'Picked up {item}, currently {target}. Use arrow keys to choose a destination, Space to drop, or Escape to cancel.',
      { item, target },
    )
  }
  if (announcement.type === 'target')
    return locale.t('drag.targetChanged', '{item} will be placed {target}.', { item, target })
  if (announcement.type === 'dropped')
    return locale.t('drag.dropped', 'Dropped {item} {target}.', { item, target })
  return locale.t('drag.cancelled', 'Cancelled dragging {item}.', { item })
}

const dragAnnouncement = computed(() => {
  const announcement = dragController.announcement.value
  return announcement ? formatDragAnnouncement(announcement) : ''
})
const dragFeedback = computed(() => {
  const session = dragController.session.value
  if (!session?.active)
    return ''
  return session.target
    ? formatDragAnnouncement({ type: 'target', source: session.source, target: session.target })
    : locale.t('drag.chooseTarget', 'Move over the canvas to place this component')
})
const selectionAnnouncement = computed(() => {
  const ids = controller.selectedIds.value
  if (ids.length > 1)
    return locale.t('property.selectedCount', '{count} selected', { count: ids.length })
  if (!ids.length)
    return ''
  const node = findDesignNode(controller.graph.value, ids[0]!)?.node
  const material = node ? props.registry.getMaterial(node.component) : undefined
  const label
    = node?.kind === 'field'
      ? node.label || node.field
      : material
        ? locale.materialTitle(material)
        : (node?.component ?? ids[0]!)
  return locale.t('node.selected', 'Selected {label}', { label })
})
const runtimeProjection = computed(() => ({
  values: createDesignPreviewModel(controller.graph.value),
}))

function emitDatasetBinding(nodeId: string, bindingKey: string, reference: DatasetReference | undefined): void {
  emit('updateDatasetBinding', nodeId, bindingKey, reference)
}

function emitResourceBinding(nodeId: string, bindingKey: string, resourceId: string | undefined): void {
  emit('updateResourceBinding', nodeId, bindingKey, resourceId)
}

function emitSaveOptionsAsDataset(nodeId: string, bindingKey: string, name: string): void {
  emit('saveOptionsAsDataset', nodeId, bindingKey, name)
}

function emitMaterializeOptionsSnapshot(nodeId: string, bindingKey: string): void {
  emit('materializeOptionsSnapshot', nodeId, bindingKey)
}
const selectedComponentDefinition = computed(() => {
  const component = controller.selectedNode.value?.component
  return component ? props.componentRegistry.get(component) : undefined
})
const {
  addMaterial,
  handleAction,
  handleAddMaterial,
  handleCanvasSelect,
  handleMove,
  handleRedo,
  handleResize,
  handleRootKeydown,
  handleUndo,
  handleUpdateForm,
  handleUpdateInteractions,
  handleUpdatePath,
  handleUpdatePaths,
  moveNodeRelative,
  toolbarScope,
} = useDesignSurfaceCommands({
  activeBreakpoint,
  activeWorkspaceView,
  closeMediumPanel: dismissDrawer,
  controller,
  deletedNotice: () => locale.t('node.deletedUndo', 'Deleted. Undo to restore.'),
  historyControl: () => props.historyControl,
  lastAcceptedCommandId: () => lastAcceptedCommandId,
  mediumPanel,
  openDrawer,
  onNotice: (message, action) => emit('notice', message, action),
  optionDefaultsClearedNotice: count => locale.t(
    'options.defaultCleared',
    'Options updated. {count} invalid default values were cleared. Undo to restore.',
    { count },
  ),
  surfaceId: () => props.surfaceId,
  readonly: () => props.readonly,
  rootRef,
  selectBreakpoint,
  showCanvasAfterInsert: closeResourceDrawer,
  studio: Boolean(props.panelLayout),
  workspaceMode,
})

function commitNodeMove(nodeId: string, target: DesignerDropTarget): void {
  handleMove(nodeId, target)
}

defineExpose<DesignSurfaceExpose>({
  cameraControls: () => canvas.value?.cameraControls(),
  closeCompanion() {
    if (isSidePanelOpen('properties'))
      closeMediumPanel('properties')
  },
  closeDrawer() {
    if (openDrawer.value)
      dismissDrawer(openDrawer.value)
  },
  companionVisible: () => !isWorkspacePanelHidden('properties'),
  visibleDrawer: () => openDrawer.value,
  currentBreakpoint: () => activeBreakpoint.value,
  addMaterial,
  inspect: handleCanvasInspect,
  moveNodeRelative,
  performNodeAction: controller.performNodeAction,
  redo: handleRedo,
  select: controller.select,
  selectBreakpoint,
  selectWorkspaceView,
  toggleCanvasFocus() {
    canvasFocused.value = !canvasFocused.value
  },
  toggleWorkspacePanel,
  toolbarControls: () => toolbarScope.value,
  undo: handleUndo,
  workspaceChrome: () => ({
    id: workspaceId,
    resourcesOpen: isSidePanelOpen('palette'),
    companionOpen: isSidePanelOpen('properties'),
    canvasFocused: canvasFocused.value,
  }),
})
</script>

<template>
  <div
    ref="rootRef"
    class="mx-config-form-designer mx-config-form-design-surface"
    :style="panelStyle"
    :data-active-view="activeWorkspaceView"
    :data-palette-open="isSidePanelOpen('palette')"
    :data-palette-docked="paletteDocked"
    :data-properties-open="isSidePanelOpen('properties')"
    :data-workspace-navigation="props.workspaceNavigation"
    :data-workspace-mode="workspaceMode"
    :data-studio-panels="Boolean(props.panelLayout)"
    :data-overlay-panels="props.panelLayout?.overlay"
    :data-reversed-panels="props.panelLayout?.reversed"
    :data-resizing-panels="resizing"
    :data-dragging-material="dragController.session.value?.active && dragController.session.value?.source.type === 'material'"
    :data-preview-mode="props.previewMode"
    @focusin="handleRootFocusin"
    @keydown="!props.previewMode && handleRootKeydown($event)"
  >
    <header
      v-if="!props.panelLayout?.externalControls"
      v-show="!props.previewMode || (props.previewMode === 'inline' && (!props.panelLayout || workspaceMode !== 'narrow'))"
      class="mx-config-form-designer__toolbar"
    >
      <DesignerSelectionSpine
        :graph="controller.graph.value"
        :registry="props.registry"
        :selected-ids="controller.selectedIds.value"
        :surface-name="props.surface?.name ?? locale.t('property.form', 'Form')"
        :breakpoint="activeBreakpoint"
        @select="controller.select($event)"
      />
      <div class="mx-config-form-designer__toolbar-controls">
        <div
          v-if="workspaceMode !== 'narrow'"
          class="mx-config-form-designer__sidebar-actions"
          role="group"
          :aria-label="locale.t('designer.sidebars', 'Designer sidebars')"
        >
          <button
            type="button"
            class="mx-config-form-designer__icon-button"
            data-sidebar-trigger="palette"
            :aria-controls="`${workspaceId}-palette-panel`"
            :aria-expanded="isSidePanelOpen('palette')"
            :aria-label="
              isSidePanelOpen('palette')
                ? locale.t('designer.hidePalette', 'Hide materials')
                : locale.t('designer.showPalette', 'Show materials')
            "
            :title="
              isSidePanelOpen('palette')
                ? locale.t('designer.hidePalette', 'Hide materials')
                : locale.t('designer.showPalette', 'Show materials')
            "
            @click="toggleWorkspacePanel('palette')"
          >
            <PanelLeftClose v-if="isSidePanelOpen('palette')" :size="17" aria-hidden="true" />
            <PanelLeftOpen v-else :size="17" aria-hidden="true" />
            <span class="mx-config-form-designer__sidebar-label">{{
              locale.t('designer.view.palette', 'Components')
            }}</span>
          </button>
          <button type="button" class="mx-config-form-designer__icon-button" data-canvas-focus :aria-pressed="canvasFocused" :aria-label="locale.t('designer.focusCanvas', 'Focus canvas')" :title="locale.t('designer.focusCanvas', 'Focus canvas')" @click="canvasFocused = !canvasFocused">
            <Minimize2 v-if="canvasFocused" :size="17" aria-hidden="true" /><Maximize2 v-else :size="17" aria-hidden="true" />
            <span class="mx-config-form-designer__focus-label">{{ locale.t('designer.focus', 'Focus') }}</span>
          </button>
          <button
            type="button"
            class="mx-config-form-designer__icon-button"
            data-sidebar-trigger="properties"
            :aria-controls="`${workspaceId}-properties-panel`"
            :aria-expanded="isSidePanelOpen('properties')"
            :aria-label="companionToggle"
            :title="companionToggle"
            @click="toggleWorkspacePanel('properties')"
          >
            <PanelRightClose v-if="isSidePanelOpen('properties')" :size="17" aria-hidden="true" />
            <PanelRightOpen v-else :size="17" aria-hidden="true" />
            <span class="mx-config-form-designer__sidebar-label">{{
              props.panelLayout?.companionLabel ?? locale.t('designer.view.properties', 'Properties')
            }}</span>
          </button>
        </div>
        <slot v-if="!props.previewMode" name="toolbar" v-bind="toolbarScope" />
      </div>
    </header>

    <div class="mx-config-form-designer__workspace">
      <nav
        v-if="workspaceMode === 'narrow' && props.workspaceNavigation === 'internal'"
        class="mx-config-form-designer__workspace-tabs"
        role="tablist"
        :aria-label="locale.t('designer.workspaceViews', 'Designer views')"
      >
        <button
          v-for="view in workspaceViews"
          :id="`${workspaceId}-${view.id}-tab`"
          :key="view.id"
          type="button"
          role="tab"
          :aria-controls="`${workspaceId}-${view.id}-panel`"
          :aria-selected="activeWorkspaceView === view.id"
          :data-workspace-tab="view.id"
          :tabindex="activeWorkspaceView === view.id ? 0 : -1"
          @click="activeWorkspaceView = view.id"
          @keydown="handleWorkspaceTabKeydown($event, view.id)"
        >
          {{ locale.t(`designer.view.${view.id}`, view.label) }}
        </button>
      </nav>

      <section
        :id="`${workspaceId}-palette-panel`"
        class="mx-config-form-designer__workspace-panel is-palette"
        data-workspace-panel="palette"
        :hidden="isWorkspacePanelHidden('palette')"
        :inert="isWorkspacePanelHidden('palette') ? true : undefined"
        :role="workspaceMode === 'narrow' && !props.panelLayout ? 'tabpanel' : 'region'"
        :aria-label="props.panelLayout?.overlay
          ? (locale.locale === 'zh-CN' ? '资源抽屉' : 'Resources drawer')
          : props.panelLayout ? locale.t('designer.view.palette', 'Resources') : undefined"
      >
        <div
          v-if="workspaceMode === 'desktop' || workspaceMode === 'dock' || (props.panelLayout && workspaceMode === 'medium')"
          class="mx-config-form-designer__panel-resizer is-palette"
          role="separator"
          tabindex="0"
          aria-orientation="vertical"
          :aria-label="locale.t('panel.resizeNavigator', 'Resize navigator')"
          :aria-valuenow="widths.palette"
          :aria-valuemin="minimums.palette"
          :aria-valuemax="maximum"
          @pointerdown="startResize($event, 'palette')"
          @dblclick="resetWidth('palette')"
          @keydown="resizeWithKeyboard($event, 'palette')"
        />
        <div v-if="!props.panelLayout?.overlay && (workspaceMode === 'medium' || workspaceMode === 'dock' || (props.panelLayout && workspaceMode === 'narrow'))" class="mx-config-form-designer__drawer-header">
          <strong>{{ props.panelLayout ? (locale.locale === 'zh-CN' ? '设计资源' : 'Resources') : locale.t('palette.materials', 'Materials') }}</strong>
          <DesignerCommandHint :renderer="props.commandHint" :label="props.panelLayout ? (locale.locale === 'zh-CN' ? '关闭资源' : 'Close resources') : locale.t('action.close', 'Close')">
            <button
              type="button"
              class="mx-config-form-designer__icon-button"
              data-drawer-control="palette"
              :aria-label="props.panelLayout ? (locale.locale === 'zh-CN' ? '关闭资源' : 'Close resources') : locale.t('action.close', 'Close')"
              :title="locale.t('action.close', 'Close')"
              @click="dismissDrawer('palette')"
            >
              <X :size="17" aria-hidden="true" />
            </button>
          </DesignerCommandHint>
        </div>
        <slot
          name="palette"
          :materials="props.registry.listMaterials()"
          :add-material="addMaterial"
          :readonly="props.readonly"
          :form="controller.graph.value.form"
        >
          <DesignerPalette
            :materials="props.registry.listMaterials()"
            :registry="props.registry"
            :form="controller.graph.value.form"
            :readonly="props.readonly"
            @add-material="addMaterial"
          />
        </slot>
      </section>

      <section
        :id="`${workspaceId}-canvas-panel`"
        class="mx-config-form-designer__workspace-panel is-canvas"
        data-workspace-panel="canvas"
        tabindex="-1"
        :hidden="isWorkspacePanelHidden('canvas')"
        :inert="isWorkspacePanelHidden('canvas') ? true : undefined"
        :role="workspaceMode === 'narrow' && !props.panelLayout ? 'tabpanel' : undefined"
      >
        <DesignerCanvas
          ref="canvas"
          :external-camera-controls="props.panelLayout?.externalControls"
          :inert="Boolean(props.previewMode)"
          :aria-hidden="props.previewMode ? true : undefined"
          :frame-width="frameWidth"
          :command-hint="props.commandHint"
          :graph="controller.graph.value"
          :surface-id="props.surfaceId"
          :registry="props.registry"
          :selected-id="controller.selectedId.value"
          :selected-ids="controller.selectedIds.value"
          :readonly="props.readonly"
          :breakpoint="activeBreakpoint"
          :frame-name="props.compactPanels ? props.surface?.name : undefined"
          :candidate-preview="props.commandControl.preview"
          :interactive="false"
          :paste-available="controller.pasteAvailable.value"
          :model="runtimeProjection.values"
          @select="handleCanvasSelect"
          @inspect="handleCanvasInspect"
          @move="handleMove"
          @add-material="handleAddMaterial"
          @action="handleAction"
          @resize="handleResize"
        >
          <template v-if="$slots.emptyCanvas" #empty>
            <slot name="emptyCanvas" />
          </template>
          <template v-if="$slots.nodeActions" #nodeActions="scope">
            <slot name="nodeActions" v-bind="scope" />
          </template>
          <template #runtime="scope">
            <slot name="runtime" v-bind="scope" />
          </template>
          <template #dragVisual="scope">
            <slot name="dragVisual" v-bind="scope" />
          </template>
        </DesignerCanvas>
        <div v-if="props.compactPanels && dragFeedback" class="mx-config-form-designer__drag-feedback" aria-hidden="true">
          {{ dragFeedback }}
        </div>
        <slot name="canvasOverlay" />
      </section>

      <section
        :id="`${workspaceId}-properties-panel`"
        class="mx-config-form-designer__workspace-panel is-properties"
        data-workspace-panel="properties"
        :hidden="isWorkspacePanelHidden('properties')"
        :inert="isWorkspacePanelHidden('properties') ? true : undefined"
        :role="workspaceMode === 'narrow' && !props.panelLayout ? 'tabpanel' : workspaceMode === 'medium' ? 'region' : undefined"
      >
        <div
          v-if="workspaceMode === 'desktop' || workspaceMode === 'dock' || (props.panelLayout && workspaceMode === 'medium')"
          class="mx-config-form-designer__panel-resizer is-properties"
          role="separator"
          tabindex="0"
          aria-orientation="vertical"
          :aria-label="props.panelLayout
            ? (locale.locale === 'zh-CN' ? `调整${props.panelLayout.companionLabel}宽度` : `Resize ${props.panelLayout.companionLabel}`)
            : locale.t('panel.resizeInspector', 'Resize inspector')"
          :aria-valuenow="widths.properties"
          :aria-valuemin="minimums.properties"
          :aria-valuemax="maximum"
          @pointerdown="startResize($event, 'properties')"
          @dblclick="resetWidth('properties')"
          @keydown="resizeWithKeyboard($event, 'properties')"
        />
        <div v-if="props.panelLayout?.overlay || (!props.panelLayout && workspaceMode === 'medium') || (props.showInspector && (workspaceMode === 'medium' || workspaceMode === 'narrow'))" class="mx-config-form-designer__drawer-header">
          <strong>{{ locale.t('property.properties', 'Properties') }}</strong>
          <DesignerCommandHint :renderer="props.commandHint" :label="locale.t('action.close', 'Close')">
            <button
              type="button"
              class="mx-config-form-designer__icon-button"
              data-drawer-control="properties"
              :aria-label="locale.t('action.close', 'Close')"
              :title="locale.t('action.close', 'Close')"
              @click="dismissDrawer('properties')"
            >
              <X :size="17" aria-hidden="true" />
            </button>
          </DesignerCommandHint>
        </div>
        <div v-if="props.panelLayout" v-show="!props.showInspector" class="mx-config-form-designer__companion">
          <slot name="companion" />
        </div>
        <div v-if="!props.panelLayout || props.showInspector" class="mx-config-form-designer__inspector-body">
          <slot name="inspectorHeader" />
          <slot
            name="properties"
            :graph="controller.graph.value"
            :node="controller.selectedNode.value"
            :nodes="controller.selectedNodes.value"
            :material="controller.selectedMaterial.value"
            :diagnostics="controller.diagnostics.value"
            :component-definition="selectedComponentDefinition"
          >
            <DesignerPropertyPanel
              :graph="controller.graph.value"
              :node="controller.selectedNode.value"
              :nodes="controller.selectedNodes.value"
              :material="controller.selectedMaterial.value"
              :diagnostics="controller.diagnostics.value"
              :datasets="props.datasets"
              :component-definition="selectedComponentDefinition"
              :get-material="props.registry.getMaterial"
              :get-component-definition="props.componentRegistry.get"
              :breakpoint="activeBreakpoint"
              :components="props.registry.components"
              :property-controls="props.registry.propertyControls"
              :readonly="props.readonly"
              :renderer="props.renderer"
              :resources="props.resources"
              :interactions="props.surface?.interactions"
              :surface-id="props.surfaceId"
              :surfaces="props.surfaces"
              @update-path="handleUpdatePath"
              @update-paths="handleUpdatePaths"
              @update-form="handleUpdateForm"
              @update-interactions="handleUpdateInteractions"
              @update-dataset-binding="emitDatasetBinding"
              @update-resource-binding="emitResourceBinding"
              @save-options-as-dataset="emitSaveOptionsAsDataset"
              @materialize-options-snapshot="emitMaterializeOptionsSnapshot"
            />
          </slot>
        </div>
      </section>
    </div>

    <span class="mx-config-form-designer__screen-reader" role="status" aria-live="polite" aria-atomic="true">{{
      dragAnnouncement
    }}</span>
    <span class="mx-config-form-designer__screen-reader" role="status" aria-live="polite" aria-atomic="true">{{
      selectionAnnouncement
    }}</span>
    <footer class="mx-config-form-designer__status" aria-live="polite">
      <span v-if="controller.diagnostics.value.length">{{ locale.t('status.issues', '{count} issues', { count: controller.diagnostics.value.length }) }} ·
        {{ controller.diagnostics.value[0]?.message }}</span>
      <span v-else>{{ locale.t('status.ready', 'Ready') }}</span>
    </footer>
  </div>
</template>
