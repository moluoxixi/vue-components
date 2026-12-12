<script setup lang="ts">
import type { WorkspaceStorageMode } from '../../../storage'
import { Monitor, Server, Unplug } from '@lucide/vue'
import { computed, useTemplateRef } from 'vue'
import { useOptionalWorkspaceStorage } from '../../../storage'
import './style/index.css'

const props = defineProps<{ storage: { mode: WorkspaceStorageMode, name: string, connected: boolean }, locale?: string }>()
const workspace = useOptionalWorkspaceStorage()
const storageTooltip = useTemplateRef<{ hide: () => void, onOpen: (event?: Event) => void, onClose: (event?: Event) => void }>('storageTooltip')
const chinese = computed(() => props.locale !== 'en-US')
const label = computed(() => !props.storage.connected
  ? chinese.value ? '存储：工作区已断开' : 'Storage: disconnected'
  : props.storage.mode === 'database'
    ? chinese.value ? '存储：数据库' : 'Storage: database'
    : chinese.value ? '存储：本地 IndexedDB' : 'Storage: local IndexedDB')
const shortLabel = computed(() => {
  if (!props.storage.connected)
    return chinese.value ? '未连接' : 'Offline'
  if (props.storage.mode === 'database')
    return chinese.value ? '数据库' : 'Database'
  return chinese.value ? '本地存储' : 'Local storage'
})
const details = computed(() => {
  if (!props.storage.connected) {
    return chinese.value
      ? [`存储「${props.storage.name}」未连接。`, '恢复连接后可继续保存。点击查看工作区存储设置。']
      : [`Storage “${props.storage.name}” is disconnected.`, 'Restore the connection to resume saving. Open workspace storage settings for details.']
  }
  if (props.storage.mode === 'database') {
    return chinese.value
      ? [`数据保存在「${props.storage.name}」的数据库中。`, '点击查看迁移和备份。']
      : [`Data is stored in the “${props.storage.name}” database.`, 'Open workspace storage for transfers and backups.']
  }
  return chinese.value
    ? ['数据保存在当前浏览器的 IndexedDB。点击查看迁移和备份。']
    : ['Data stays in this browser’s IndexedDB. Open workspace storage for transfers and backups.']
})

function openDetails(event: MouseEvent): void {
  if (workspace) {
    storageTooltip.value?.hide()
    workspace.settingsOpen.value = true
    return
  }
  // Safari does not focus buttons after a tap; keep Escape and blur available.
  ;(event.currentTarget as HTMLButtonElement).focus({ preventScroll: true })
  storageTooltip.value?.onOpen(event)
}
</script>

<template>
  <ElTooltip
    ref="storageTooltip"
    effect="light"
    placement="bottom-end"
    transition="none"
    :trigger="[]"
    :trigger-keys="[]"
    :show-after="200"
    :hide-after="0"
    :enterable="false"
    :persistent="false"
    append-to="#workbench-overlays"
    popper-class="workspace-storage-tooltip"
  >
    <button
      type="button"
      class="workspace-status"
      :class="{ 'is-disconnected': !props.storage.connected }"
      :aria-label="label"
      @mouseenter="storageTooltip?.onOpen($event)"
      @mouseleave="storageTooltip?.onClose($event)"
      @focus="storageTooltip?.onOpen($event)"
      @blur="storageTooltip?.onClose($event)"
      @click="openDetails"
      @keydown.esc.stop="storageTooltip?.hide()"
    >
      <Unplug v-if="!props.storage.connected" :size="16" aria-hidden="true" />
      <Server v-else-if="props.storage.mode === 'database'" :size="16" aria-hidden="true" />
      <Monitor v-else :size="16" aria-hidden="true" />
      <span class="workspace-status__label" aria-hidden="true">{{ shortLabel }}</span>
      <span class="sr-only" role="status" aria-live="polite">{{ label }}</span>
    </button>
    <template #content>
      <div class="workspace-storage-tooltip__content">
        <strong>{{ label }}</strong>
        <p v-for="detail in details" :key="detail">
          {{ detail }}
        </p>
      </div>
    </template>
  </ElTooltip>
</template>
