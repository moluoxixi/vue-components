<script setup lang="ts">
import type {
  AgentApprovalMode,
  WorkbenchAppearanceDrawerEmits,
  WorkbenchAppearanceDrawerProps,
} from '../types'
import { Database, X } from '@lucide/vue'
import { createDesignerLocale } from '@moluoxixi/config-form-designer'
import { computed, nextTick, watch } from 'vue'
import { useOptionalWorkspaceStorage } from '../../storage'
import { agentApprovalChoices, resolveAgentApprovalMode } from '../services/agent-approval'
import WorkbenchAppearancePanel from './WorkbenchAppearancePanel.vue'

const props = withDefaults(defineProps<WorkbenchAppearanceDrawerProps & { agentApprovalMode?: AgentApprovalMode }>(), { agentApprovalMode: 'review' })
const emit = defineEmits<WorkbenchAppearanceDrawerEmits & { setAgentApprovalMode: [mode: AgentApprovalMode] }>()
const locale = computed(() => createDesignerLocale(props.locale))
const approvalChoices = computed(() => agentApprovalChoices(locale.value.locale === 'zh-CN'))
const approvalDescription = computed(() => approvalChoices.value.options.find(option => option.value === props.agentApprovalMode)?.description)
const storage = useOptionalWorkspaceStorage()
let returnFocus: HTMLElement | undefined

async function openStorage(): Promise<void> {
  emit('close')
  await nextTick()
  if (storage)
    storage.settingsOpen.value = true
}

watch(() => props.open, (open, wasOpen) => {
  if (open) {
    returnFocus = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : undefined
    return
  }
  const target = returnFocus
  returnFocus = undefined
  if (wasOpen && target?.isConnected)
    void nextTick(() => target.focus())
})
</script>

<template>
  <ElDrawer
    v-if="props.open"
    class="appearance-drawer-shell"
    modal-class="appearance-drawer-overlay"
    :model-value="props.open"
    direction="rtl"
    size="min(92vw, 380px)"
    append-to="#workbench-overlays"
    destroy-on-close
    :lock-scroll="true"
    :trap-focus="true"
    :close-on-click-modal="true"
    :close-on-press-escape="true"
    :show-close="true"
    :with-header="false"
    :aria-label="locale.t('settings.title', 'Workbench settings')"
    @close="emit('close')"
  >
    <WorkbenchAppearancePanel
      :title="locale.t('settings.title', 'Workbench settings')"
      :locale="props.locale"
      :palette-family="props.paletteFamily"
      :theme-preference="props.themePreference"
      @set-palette-family="emit('setPaletteFamily', $event)"
      @set-theme-preference="emit('setThemePreference', $event)"
    >
      <template #header-action>
        <ElButton
          class="appearance-drawer-close"
          native-type="button"
          text
          circle
          :title="locale.t('action.close', 'Close')"
          :aria-label="locale.t('action.close', 'Close')"
          @click="emit('close')"
        >
          <X :size="18" aria-hidden="true" />
        </ElButton>
      </template>
    </WorkbenchAppearancePanel>
    <section class="appearance-field agent-approval-settings" :aria-label="approvalChoices.label">
      <h3 class="appearance-field__label m-0">
        {{ approvalChoices.label }}
      </h3>
      <ElSelect :model-value="props.agentApprovalMode" :aria-label="approvalChoices.label" @update:model-value="emit('setAgentApprovalMode', resolveAgentApprovalMode($event))">
        <ElOption v-for="option in approvalChoices.options" :key="option.value" :label="option.label" :value="option.value" />
      </ElSelect>
      <p class="agent-approval-settings__description m-0">
        {{ approvalDescription }}
      </p>
    </section>
    <ElButton v-if="storage" class="m-4" @click="openStorage">
      <Database :size="15" aria-hidden="true" />
      {{ props.locale?.locale === 'en-US' ? 'Workspace storage' : '工作区存储' }}
    </ElButton>
  </ElDrawer>
</template>
