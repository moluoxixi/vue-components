<script setup lang="ts">
import type { PreviewViewport } from '../../studio'
import type { WorkbenchExportCommand, WorkbenchTopbarProps } from '../types'
import { BookmarkPlus, ChevronDown, CircleCheck, Code2, Columns2, Files, FolderKanban, History, Languages, Maximize2, Minimize2, Monitor, MoreHorizontal, MousePointer2, PanelsTopLeft, Play, Redo2, Scan, Search, Settings2, SlidersHorizontal, Smartphone, Sparkles, Tablet, Undo2, ZoomIn } from '@lucide/vue'
import { createDesignerLocale } from '@moluoxixi/config-form-designer'
import { computed, nextTick, useTemplateRef } from 'vue'
import WorkbenchCommandHint from '../../components/WorkbenchCommandHint/index.vue'
import { STUDIO_FRAME_WIDTHS } from '../../studio'
import WorkspaceStatus from './WorkspaceStatus/index.vue'

const props = defineProps<WorkbenchTopbarProps>()
const emit = defineEmits<{
  export: [command: WorkbenchExportCommand]
  openAppearance: []
  openProjects: []
  openSurfaces: []
  openVersions: []
  openCommands: []
  createCheckpoint: []
  showDesign: []
  toggleCanvasFocus: []
  toggleFullscreen: []
  toggleInspector: []
  toggleLocale: []
  togglePreview: []
  compare: []
  showHistory: []
  showIssues: []
  resetPreview: []
  inspectPreview: []
  viewport: [size: PreviewViewport]
  zoom: [scale: number | undefined]
}>()

const menuTrigger = useTemplateRef<HTMLButtonElement>('menuTrigger')
const locale = computed(() => createDesignerLocale(props.locale))
const chinese = computed(() => locale.value.locale === 'zh-CN')
const designing = computed(() => Boolean(props.controls) && !props.previewOpen && !props.sourceOpen)
const showCanvasControls = computed(() => Boolean(props.viewport) && !props.sourceOpen)
const devices = computed(() => [
  { id: 'desktop' as const, icon: Monitor, label: locale.value.t('canvas.desktop', 'Desktop') },
  { id: 'tablet' as const, icon: Tablet, label: locale.value.t('canvas.tablet', 'Tablet') },
  { id: 'mobile' as const, icon: Smartphone, label: locale.value.t('canvas.mobile', 'Mobile') },
])
const device = computed(() => devices.value.find(item => item.id === props.viewport) ?? devices.value[0]!)
const deviceLabel = computed(() => chinese.value ? '设备尺寸' : 'Device size')
const deviceDescription = computed(() => `${deviceLabel.value} · ${device.value.label} ${STUDIO_FRAME_WIDTHS[device.value.id]} px`)
const zoomLabel = computed(() => chinese.value ? '缩放' : 'Zoom')
const fitLabel = computed(() => chinese.value ? '适应画布' : 'Fit canvas')
const zoomPercent = computed(() => typeof props.zoom === 'number' ? `${Math.round(props.zoom * 100)}%` : undefined)
const fullscreenLabel = computed(() => props.fullPreview
  ? (chinese.value ? '退出全屏' : 'Exit full screen')
  : (chinese.value ? '全屏预览' : 'Full-screen preview'))
const inspectorLabel = computed(() => chinese.value ? '属性检查器' : 'Properties inspector')
const draftLabel = computed(() => chinese.value ? 'Agent 草稿预览' : 'Agent draft preview')
const focusLabel = computed(() => props.canvasFocused
  ? (chinese.value ? '退出画布专注' : 'Exit canvas focus')
  : locale.value.t('designer.focusCanvas', 'Focus canvas'))
const historyUnavailableReason = computed(() => props.configError
  || (props.busy ? locale.value.t('action.busyUnavailable', 'Wait for the current operation to finish') : undefined))
const draftResetReason = computed(() => props.draftPreview
  ? (chinese.value ? '应用或放弃提案后可重置体验。' : 'Apply or discard the proposal to reset the experience.')
  : undefined)
const historyTools = computed(() => [
  { id: 'undo', icon: Undo2, label: locale.value.t('action.undo', 'Undo'), shortcut: 'Ctrl / ⌘ Z', reason: props.controls?.canUndo ? undefined : locale.value.t('action.undoUnavailable', 'No operation to undo'), run: () => props.controls?.undo() },
  { id: 'redo', icon: Redo2, label: locale.value.t('action.redo', 'Redo'), shortcut: 'Ctrl / ⌘ Shift Z', reason: props.controls?.canRedo ? undefined : locale.value.t('action.redoUnavailable', 'No operation to redo'), run: () => props.controls?.redo() },
])

const actions = {
  openAppearance: () => emit('openAppearance'),
  openCommands: () => emit('openCommands'),
  openProjects: () => emit('openProjects'),
  openSurfaces: () => emit('openSurfaces'),
  toggleLocale: () => emit('toggleLocale'),
  createCheckpoint: () => emit('createCheckpoint'),
  openVersions: () => emit('openVersions'),
  inspector: () => emit('toggleInspector'),
  focus: () => emit('toggleCanvasFocus'),
  fullscreen: () => emit('toggleFullscreen'),
  source: () => emit('export', 'source'),
  compare: () => emit('compare'),
  history: () => emit('showHistory'),
  issues: () => emit('showIssues'),
  resetPreview: () => emit('resetPreview'),
  inspectPreview: () => emit('inspectPreview'),
  fit: () => emit('zoom', undefined),
  normalZoom: () => emit('zoom', 1),
  undo: () => props.controls?.undo(),
  redo: () => props.controls?.redo(),
}
type MoreAction = keyof typeof actions
let pendingAction: MoreAction | undefined

function selectAction(action: MoreAction): void {
  pendingAction = action
}
function handleMenuVisibility(visible: boolean): void {
  if (visible || !pendingAction)
    return
  const action = pendingAction
  pendingAction = undefined
  void nextTick(() => {
    menuTrigger.value?.focus()
    actions[action]()
  })
}
</script>

<template>
  <header class="workbench-topbar" :data-full="props.fullPreview || undefined">
    <div class="topbar-start">
      <div v-if="props.project && !props.fullPreview" class="workspace-context" role="group" :aria-label="locale.t('workbench.context', 'Current project and page')">
        <WorkbenchCommandHint :label="locale.t('pages.manage', 'Manage pages')">
          <button type="button" class="workspace-context__current" :aria-label="locale.t('pages.manage', 'Manage pages')" :title="props.currentSurface?.name ?? props.project.name" @click="emit('openSurfaces')">
            <span v-if="props.currentSurface && props.currentSurface.name !== props.project.name" class="workspace-context__project">
              <span>{{ props.project.name }}</span>
              <span aria-hidden="true">/</span>
            </span>
            <strong>{{ props.currentSurface?.name ?? props.project.name }}</strong>
            <ChevronDown :size="12" aria-hidden="true" />
          </button>
        </WorkbenchCommandHint>
        <WorkspaceStatus v-if="props.storageInfo" :storage="props.storageInfo" :locale="props.localeId" />
      </div>
      <div v-else-if="!props.fullPreview" class="brand-lockup">
        <PanelsTopLeft :size="16" aria-hidden="true" />
        <strong>ConfigForm</strong>
      </div>
    </div>

    <div class="topbar-actions">
      <template v-if="designing">
        <WorkbenchCommandHint v-for="item in historyTools" :key="item.id" :label="item.label" :shortcut="item.shortcut" :disabled-reason="item.reason">
          <button type="button" class="topbar-icon topbar-extra" :aria-label="item.label" :aria-disabled="Boolean(item.reason)" @click="!item.reason && item.run()">
            <component :is="item.icon" :size="16" aria-hidden="true" />
          </button>
        </WorkbenchCommandHint>
      </template>
      <span v-if="props.project && !props.fullPreview" class="revision-state" :class="{ 'is-dirty': props.dirty }" :data-repository-revision="props.repositoryRevision" role="status" aria-live="polite">
        <CircleCheck v-if="!props.dirty && !props.busy && !props.configError" :size="14" aria-hidden="true" />
        <span>{{ props.statusLabel }}</span>
      </span>
      <span v-if="props.draftPreview" class="preview-draft-indicator" role="status" :aria-label="draftLabel" :title="draftLabel">
        <Sparkles :size="15" aria-hidden="true" />
      </span>
      <template v-if="showCanvasControls">
        <WorkbenchCommandHint detached :label="deviceDescription">
          <ElDropdown placement="bottom-end" trigger="click" :show-timeout="0" append-to="#workbench-overlays" @command="emit('viewport', $event)">
            <button type="button" class="topbar-field" :aria-label="deviceLabel">
              <component :is="device.icon" :size="16" aria-hidden="true" />
              <span>{{ STUDIO_FRAME_WIDTHS[device.id] }}</span>
              <ChevronDown :size="12" aria-hidden="true" />
            </button>
            <template #dropdown>
              <ElDropdownMenu>
                <ElDropdownItem v-for="item in devices" :key="item.id" :command="item.id">
                  <component :is="item.icon" :size="15" aria-hidden="true" />
                  {{ item.label }} · {{ STUDIO_FRAME_WIDTHS[item.id] }} px
                </ElDropdownItem>
              </ElDropdownMenu>
            </template>
          </ElDropdown>
        </WorkbenchCommandHint>
        <WorkbenchCommandHint detached anchor-class="topbar-extra" :label="`${zoomLabel} · ${zoomPercent ?? fitLabel}`">
          <ElDropdown placement="bottom-end" trigger="click" :show-timeout="0" append-to="#workbench-overlays" @command="emit('zoom', $event === 'fit' ? undefined : $event)">
            <button type="button" class="topbar-field" :aria-label="zoomLabel">
              <ZoomIn :size="16" aria-hidden="true" />
              <span>{{ zoomPercent ?? fitLabel }}</span>
              <ChevronDown :size="12" aria-hidden="true" />
            </button>
            <template #dropdown>
              <ElDropdownMenu>
                <ElDropdownItem command="fit">
                  {{ fitLabel }}
                </ElDropdownItem>
                <ElDropdownItem v-for="scale in [0.5, 0.75, 1, 1.25, 1.5]" :key="scale" :command="scale">
                  {{ Math.round(scale * 100) }}%
                </ElDropdownItem>
              </ElDropdownMenu>
            </template>
          </ElDropdown>
        </WorkbenchCommandHint>
      </template>
      <div v-if="props.project && !props.fullPreview" class="workbench-view-switch" role="group" :aria-label="locale.t('workbench.views', 'Workspace view')">
        <WorkbenchCommandHint :label="chinese ? '设计 · 添加组件，编辑布局和交互' : 'Design · add fields and edit layout and interactions'">
          <button
            type="button"
            class="topbar-icon"
            :aria-label="locale.t('workbench.design', 'Design')"
            :aria-pressed="!props.previewOpen && !props.sourceOpen"
            @click="emit('showDesign')"
          >
            <MousePointer2 :size="16" aria-hidden="true" />
          </button>
        </WorkbenchCommandHint>
        <WorkbenchCommandHint :label="props.previewOpen ? locale.t('preview.hide', 'Hide preview') : (chinese ? '预览 · 验证表单和交互' : 'Preview · try validation and interactions')">
          <button
            type="button"
            class="topbar-icon"
            :aria-pressed="props.previewOpen === true"
            :aria-label="props.previewOpen ? locale.t('preview.hide', 'Hide preview') : locale.t('preview.show', 'Show preview')"
            @click="emit('togglePreview')"
          >
            <Play :size="16" aria-hidden="true" />
          </button>
        </WorkbenchCommandHint>
      </div>
      <WorkbenchCommandHint v-if="designing" :label="inspectorLabel">
        <button type="button" class="topbar-icon topbar-extra" :aria-label="inspectorLabel" :aria-expanded="Boolean(props.inspectorOpen)" :aria-controls="props.inspectorPanelId" data-sidebar-trigger="properties" @click="emit('toggleInspector')">
          <SlidersHorizontal :size="16" aria-hidden="true" />
        </button>
      </WorkbenchCommandHint>
      <WorkbenchCommandHint v-if="designing" :label="focusLabel">
        <button type="button" class="topbar-icon topbar-extra" :aria-label="focusLabel" :aria-pressed="Boolean(props.canvasFocused)" @click="emit('toggleCanvasFocus')">
          <Scan :size="16" aria-hidden="true" />
        </button>
      </WorkbenchCommandHint>
      <WorkbenchCommandHint v-if="showCanvasControls" :label="fullscreenLabel">
        <button type="button" class="topbar-icon" :class="{ 'topbar-extra': !props.fullPreview }" :aria-label="fullscreenLabel" @click="emit('toggleFullscreen')">
          <Minimize2 v-if="props.fullPreview" :size="17" aria-hidden="true" />
          <Maximize2 v-else :size="17" aria-hidden="true" />
        </button>
      </WorkbenchCommandHint>
      <WorkbenchCommandHint v-if="props.project && !props.fullPreview" :label="chinese ? '源码交付 · 查看、复制或下载源码' : 'Handoff · inspect, copy or download source code'">
        <button type="button" class="topbar-icon topbar-extra" :aria-label="locale.t('workbench.code', 'Handoff')" :aria-pressed="props.sourceOpen === true" @click="emit('export', 'source')">
          <Code2 :size="17" aria-hidden="true" />
        </button>
      </WorkbenchCommandHint>
      <WorkbenchCommandHint detached :label="chinese ? '更多操作 · 命令中心、版本和设置' : 'More actions · commands, versions and settings'">
        <ElDropdown
          trigger="click"
          placement="bottom-end"
          :show-timeout="0"
          :hide-timeout="0"
          append-to="#workbench-overlays"
          @command="selectAction"
          @visible-change="handleMenuVisibility"
        >
          <button ref="menuTrigger" type="button" class="topbar-icon" :aria-label="locale.t('workbench.moreActions', 'More actions')" data-create-trigger="topbar-mobile-menu">
            <MoreHorizontal :size="18" aria-hidden="true" />
          </button>
          <template #dropdown>
            <div v-if="props.project" class="topbar-status-item" role="status" data-mobile-action-status>
              v{{ props.repositoryRevision ?? 0 }} · {{ props.statusLabel }}
            </div>
            <ElDropdownMenu class="mobile-action-popover" data-mobile-action-menu>
              <template v-if="designing">
                <ElDropdownItem v-for="item in historyTools" :key="item.id" class="topbar-small-menu-item" :command="item.id" :disabled="Boolean(item.reason)">
                  <WorkbenchCommandHint :label="item.label" :disabled-reason="item.reason">
                    <span class="menu-command-content"><component :is="item.icon" :size="15" aria-hidden="true" />{{ item.label }}</span>
                  </WorkbenchCommandHint>
                </ElDropdownItem>
                <ElDropdownItem command="inspector" class="topbar-small-menu-item">
                  <SlidersHorizontal :size="15" aria-hidden="true" />{{ inspectorLabel }}
                </ElDropdownItem>
                <ElDropdownItem command="focus" class="topbar-small-menu-item">
                  <Scan :size="15" aria-hidden="true" />{{ focusLabel }}
                </ElDropdownItem>
                <ElDropdownItem command="compare">
                  <Columns2 :size="15" aria-hidden="true" />{{ chinese ? '响应式对照' : 'Compare responsive layouts' }}
                </ElDropdownItem>
                <ElDropdownItem command="history">
                  <History :size="15" aria-hidden="true" />{{ locale.t('designer.view.history', 'History') }}
                </ElDropdownItem>
                <ElDropdownItem command="issues">
                  {{ chinese ? '查看设计问题' : 'Show design issues' }}
                </ElDropdownItem>
              </template>
              <template v-if="props.previewOpen">
                <ElDropdownItem command="resetPreview" :disabled="Boolean(draftResetReason)">
                  <WorkbenchCommandHint :label="chinese ? '重置体验' : 'Reset experience'" :disabled-reason="draftResetReason">
                    <span>{{ chinese ? '重置体验' : 'Reset experience' }}</span>
                  </WorkbenchCommandHint>
                </ElDropdownItem>
                <ElDropdownItem v-if="!props.draftPreview" command="inspectPreview">
                  {{ chinese ? '体验状态' : 'Experience state' }}
                </ElDropdownItem>
              </template>
              <template v-if="showCanvasControls">
                <ElDropdownItem command="fit" class="topbar-small-menu-item">
                  {{ fitLabel }}
                </ElDropdownItem>
                <ElDropdownItem command="normalZoom" class="topbar-small-menu-item">
                  {{ chinese ? '实际大小' : 'Actual size' }} · 100%
                </ElDropdownItem>
                <ElDropdownItem v-if="!props.fullPreview" command="fullscreen" class="topbar-small-menu-item">
                  <Maximize2 :size="15" aria-hidden="true" />{{ fullscreenLabel }}
                </ElDropdownItem>
              </template>
              <template v-if="!props.fullPreview">
                <ElDropdownItem v-if="props.project" command="source" class="topbar-small-menu-item">
                  <Code2 :size="15" aria-hidden="true" />{{ locale.t('workbench.code', 'Handoff') }}
                </ElDropdownItem>
                <ElDropdownItem v-if="props.project" command="openCommands" aria-keyshortcuts="Control+K Meta+K">
                  <Search :size="15" aria-hidden="true" /><span>{{ locale.t('studio.commands', 'Command center') }}</span><kbd aria-hidden="true">Ctrl / ⌘ K</kbd>
                </ElDropdownItem>
                <ElDropdownItem v-if="props.project" command="openSurfaces">
                  <Files :size="15" aria-hidden="true" />{{ locale.t('pages.manage', 'Manage pages') }}
                </ElDropdownItem>
                <ElDropdownItem command="openProjects">
                  <FolderKanban :size="15" aria-hidden="true" />{{ locale.t('projects.back', 'Back to projects') }}
                </ElDropdownItem>
                <ElDropdownItem v-if="props.project" command="createCheckpoint" divided :disabled="Boolean(historyUnavailableReason)">
                  <WorkbenchCommandHint :label="locale.t('save.checkpoint', 'Create named checkpoint')" :disabled-reason="historyUnavailableReason">
                    <span class="menu-command-content"><BookmarkPlus :size="15" aria-hidden="true" />{{ locale.t('save.checkpoint', 'Create named checkpoint') }}</span>
                  </WorkbenchCommandHint>
                </ElDropdownItem>
                <ElDropdownItem v-if="props.project" command="openVersions" :disabled="Boolean(historyUnavailableReason)">
                  <WorkbenchCommandHint :label="locale.t('save.history', 'Version history')" :disabled-reason="historyUnavailableReason">
                    <span class="menu-command-content"><History :size="15" aria-hidden="true" />{{ locale.t('save.history', 'Version history') }}</span>
                  </WorkbenchCommandHint>
                </ElDropdownItem>
                <ElDropdownItem command="openAppearance" divided>
                  <Settings2 :size="15" aria-hidden="true" />{{ locale.t('settings.title', 'Workbench settings') }}
                </ElDropdownItem>
                <ElDropdownItem command="toggleLocale">
                  <Languages :size="15" aria-hidden="true" />{{
                    props.localeId === 'zh-CN'
                      ? locale.t('locale.switchToEnglish', 'Switch to English')
                      : locale.t('locale.switchToChinese', 'Switch to Chinese')
                  }}
                </ElDropdownItem>
              </template>
            </ElDropdownMenu>
          </template>
        </ElDropdown>
      </WorkbenchCommandHint>
    </div>
  </header>
</template>
