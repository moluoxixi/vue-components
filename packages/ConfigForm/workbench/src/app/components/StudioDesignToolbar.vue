<script setup lang="ts">
import type { DesignerLocaleOptions, DesignSurfaceToolbarScope } from '@moluoxixi/config-form-designer'
import { Columns2, Copy, Monitor, MoreHorizontal, Redo2, SlidersHorizontal, Smartphone, Tablet, Trash2, Undo2 } from '@lucide/vue'
import { createDesignerLocale } from '@moluoxixi/config-form-designer'
import { computed } from 'vue'
import WorkbenchCommandHint from '../../components/WorkbenchCommandHint/index.vue'

const props = withDefaults(defineProps<{ scope: DesignSurfaceToolbarScope, locale?: DesignerLocaleOptions, showCompare?: boolean, inspectorOpen?: boolean }>(), { showCompare: true })
const emit = defineEmits<{ compare: [], inspect: [] }>()
const locale = computed(() => createDesignerLocale(props.locale))

function runCompactCommand(command: string): void {
  if (command === 'copy' && props.scope.canEditSelection)
    props.scope.copySelection()
  else if (command === 'delete' && props.scope.canEditSelection)
    props.scope.removeSelection()
  else if (command === 'compare' && props.showCompare)
    emit('compare')
  else if (command === 'inspect')
    emit('inspect')
}
</script>

<template>
  <div
    class="mx-config-form-designer__toolbar-actions"
    role="toolbar"
    :aria-label="locale.t('designer.commands', 'Designer commands')"
  >
    <WorkbenchCommandHint
      :label="locale.t('action.undo', 'Undo')"
      shortcut="Ctrl/Cmd+Z"
      :disabled-reason="!props.scope.canUndo ? locale.t('action.undoUnavailable', 'No operation to undo') : undefined"
    >
      <button
        type="button"
        class="mx-config-form-designer__icon-button"
        :aria-disabled="!props.scope.canUndo ? 'true' : undefined"
        :title="locale.t('action.undoShortcut', 'Undo (Ctrl/Cmd+Z)')"
        :aria-label="locale.t('action.undo', 'Undo')"
        aria-keyshortcuts="Control+Z Meta+Z"
        @click="props.scope.canUndo && props.scope.undo()"
      >
        <Undo2 :size="17" aria-hidden="true" />
      </button>
    </WorkbenchCommandHint>
    <WorkbenchCommandHint
      :label="locale.t('action.redo', 'Redo')"
      shortcut="Ctrl/Cmd+Shift+Z"
      :disabled-reason="!props.scope.canRedo ? locale.t('action.redoUnavailable', 'No operation to redo') : undefined"
    >
      <button
        type="button"
        class="mx-config-form-designer__icon-button"
        :aria-disabled="!props.scope.canRedo ? 'true' : undefined"
        :title="locale.t('action.redoShortcut', 'Redo (Ctrl/Cmd+Shift+Z)')"
        :aria-label="locale.t('action.redo', 'Redo')"
        aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y"
        @click="props.scope.canRedo && props.scope.redo()"
      >
        <Redo2 :size="17" aria-hidden="true" />
      </button>
    </WorkbenchCommandHint>
    <WorkbenchCommandHint v-if="props.inspectorOpen !== undefined" :label="locale.locale === 'zh-CN' ? '检查布局、样式和交互' : 'Inspect layout, style and interactions'">
      <button
        type="button"
        class="mx-config-form-designer__icon-button studio-inspector-command"
        :aria-pressed="props.inspectorOpen"
        :aria-label="locale.locale === 'zh-CN' ? '属性检查器' : 'Properties inspector'"
        @click="emit('inspect')"
      >
        <SlidersHorizontal :size="16" aria-hidden="true" />
      </button>
    </WorkbenchCommandHint>
    <span class="mx-config-form-designer__toolbar-separator" aria-hidden="true" />
    <WorkbenchCommandHint
      :label="locale.t('node.copySelection', 'Copy selection')"
      shortcut="Ctrl/Cmd+D"
      :disabled-reason="
        !props.scope.canEditSelection ? locale.t('node.selectionRequired', 'Select a component first') : undefined
      "
    >
      <button
        type="button"
        class="mx-config-form-designer__icon-button studio-selection-command"
        :aria-disabled="!props.scope.canEditSelection ? 'true' : undefined"
        :title="locale.t('node.copySelectionShortcut', 'Copy selection (Ctrl/Cmd+D)')"
        :aria-label="locale.t('node.copySelection', 'Copy selection')"
        aria-keyshortcuts="Control+D Meta+D"
        @click="props.scope.canEditSelection && props.scope.copySelection()"
      >
        <Copy :size="16" aria-hidden="true" />
      </button>
    </WorkbenchCommandHint>
    <WorkbenchCommandHint
      :label="locale.t('node.deleteSelection', 'Delete selection')"
      shortcut="Delete"
      :disabled-reason="
        !props.scope.canEditSelection ? locale.t('node.selectionRequired', 'Select a component first') : undefined
      "
    >
      <button
        type="button"
        class="mx-config-form-designer__icon-button is-danger studio-selection-command"
        :aria-disabled="!props.scope.canEditSelection ? 'true' : undefined"
        :title="locale.t('node.deleteSelectionShortcut', 'Delete selection (Delete)')"
        :aria-label="locale.t('node.deleteSelection', 'Delete selection')"
        aria-keyshortcuts="Delete Backspace"
        @click="props.scope.canEditSelection && props.scope.removeSelection()"
      >
        <Trash2 :size="16" aria-hidden="true" />
      </button>
    </WorkbenchCommandHint>
    <span class="mx-config-form-designer__toolbar-separator" aria-hidden="true" />
    <div
      class="mx-config-form-designer__segmented"
      role="group"
      :aria-label="locale.t('canvas.viewport', 'Canvas viewport')"
    >
      <WorkbenchCommandHint :label="locale.t('canvas.desktop', 'Desktop')">
        <button
          type="button"
          :class="{ 'is-active': props.scope.breakpoint === 'desktop' }"
          :aria-pressed="props.scope.breakpoint === 'desktop'"
          :title="locale.t('canvas.desktop', 'Desktop')"
          :aria-label="locale.t('canvas.desktop', 'Desktop')"
          @click="props.scope.selectBreakpoint('desktop')"
        >
          <Monitor :size="15" aria-hidden="true" />
        </button>
      </WorkbenchCommandHint>
      <WorkbenchCommandHint :label="locale.t('canvas.tablet', 'Tablet')">
        <button
          type="button"
          :class="{ 'is-active': props.scope.breakpoint === 'tablet' }"
          :aria-pressed="props.scope.breakpoint === 'tablet'"
          :title="locale.t('canvas.tablet', 'Tablet')"
          :aria-label="locale.t('canvas.tablet', 'Tablet')"
          @click="props.scope.selectBreakpoint('tablet')"
        >
          <Tablet :size="15" aria-hidden="true" />
        </button>
      </WorkbenchCommandHint>
      <WorkbenchCommandHint :label="locale.t('canvas.mobile', 'Mobile')">
        <button
          type="button"
          :class="{ 'is-active': props.scope.breakpoint === 'mobile' }"
          :aria-pressed="props.scope.breakpoint === 'mobile'"
          :title="locale.t('canvas.mobile', 'Mobile')"
          :aria-label="locale.t('canvas.mobile', 'Mobile')"
          @click="props.scope.selectBreakpoint('mobile')"
        >
          <Smartphone :size="15" aria-hidden="true" />
        </button>
      </WorkbenchCommandHint>
    </div>
    <WorkbenchCommandHint v-if="props.showCompare" :label="locale.locale === 'zh-CN' ? '同时查看桌面、平板和手机布局' : 'Compare desktop, tablet and mobile layouts side by side'">
      <button
        type="button"
        class="mx-config-form-designer__icon-button studio-compare-command"
        :aria-label="locale.locale === 'zh-CN' ? '响应式对照' : 'Compare responsive layouts'"
        @click="emit('compare')"
      >
        <Columns2 :size="16" />
      </button>
    </WorkbenchCommandHint>
    <WorkbenchCommandHint detached anchor-class="studio-compact-canvas-actions" :label="locale.t('designer.commands', 'Designer commands')">
      <ElDropdown trigger="click" append-to="#workbench-overlays" @command="runCompactCommand">
        <button type="button" class="mx-config-form-designer__icon-button" :aria-label="locale.t('designer.commands', 'Designer commands')">
          <MoreHorizontal :size="17" aria-hidden="true" />
        </button>
        <template #dropdown>
          <ElDropdownMenu>
            <ElDropdownItem v-if="props.inspectorOpen !== undefined" command="inspect">
              <SlidersHorizontal :size="15" aria-hidden="true" />{{ locale.locale === 'zh-CN' ? '属性检查器' : 'Properties inspector' }}
            </ElDropdownItem>
            <ElDropdownItem command="copy" :disabled="!props.scope.canEditSelection">
              <WorkbenchCommandHint :label="locale.t('node.copySelection', 'Copy selection')" :disabled-reason="!props.scope.canEditSelection ? locale.t('node.selectionRequired', 'Select a component first') : undefined">
                <span class="menu-command-content">
                  <Copy :size="15" aria-hidden="true" />{{ locale.t('node.copySelection', 'Copy selection') }}
                </span>
              </WorkbenchCommandHint>
            </ElDropdownItem>
            <ElDropdownItem command="delete" :disabled="!props.scope.canEditSelection">
              <WorkbenchCommandHint :label="locale.t('node.deleteSelection', 'Delete selection')" :disabled-reason="!props.scope.canEditSelection ? locale.t('node.selectionRequired', 'Select a component first') : undefined">
                <span class="menu-command-content">
                  <Trash2 :size="15" aria-hidden="true" />{{ locale.t('node.deleteSelection', 'Delete selection') }}
                </span>
              </WorkbenchCommandHint>
            </ElDropdownItem>
            <ElDropdownItem v-if="props.showCompare" command="compare">
              <Columns2 :size="15" aria-hidden="true" />{{ locale.locale === 'zh-CN' ? '响应式对照' : 'Compare responsive layouts' }}
            </ElDropdownItem>
          </ElDropdownMenu>
        </template>
      </ElDropdown>
    </WorkbenchCommandHint>
  </div>
</template>
