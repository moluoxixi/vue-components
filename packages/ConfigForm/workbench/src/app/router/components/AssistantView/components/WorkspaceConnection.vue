<script setup lang="ts">
import { ArrowRight, Check, ChevronDown, Copy, Monitor, Sparkles } from '@lucide/vue'
import { computed, ref, useTemplateRef } from 'vue'
import { useWorkbenchController } from '../../../../composables'

const locale = useWorkbenchController().workbenchLocale
const command = 'config-form serve --workspace ./config-form-workspace'
const copyState = ref<'idle' | 'copied' | 'failed'>('idle')
const workspaceLink = useTemplateRef<HTMLAnchorElement>('workspaceLink')
const serviceAddress = ref('http://127.0.0.1:4332')
const serviceLink = computed(() => {
  try {
    const url = new URL(serviceAddress.value)
    return url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname) && !url.username && !url.password ? `${url.origin}/#/assistant/new` : undefined
  }
  catch { return undefined }
})

function openFromAddress(event: Event): void {
  if (!(event instanceof KeyboardEvent) || event.isComposing || event.keyCode === 229 || !serviceLink.value)
    return
  event.preventDefault()
  workspaceLink.value?.click()
}

async function copyCommand(): Promise<void> {
  try {
    await navigator.clipboard.writeText(command)
    copyState.value = 'copied'
  }
  catch {
    copyState.value = 'failed'
  }
}
</script>

<template>
  <section class="assistant-connect" aria-labelledby="assistant-connect-title">
    <div class="assistant-connect__panel">
      <div class="assistant-connect__art">
        <Sparkles :size="23" aria-hidden="true" />
      </div>
      <h2 id="assistant-connect-title">
        {{ locale.t('assistant.connect', 'Open your AI workspace') }}
      </h2>
      <p>{{ locale.t('assistant.connectHint', 'Start the local service on this computer, then open its address to describe and preview a form.') }}</p>
      <label for="assistant-service">{{ locale.t('assistant.address', 'Local service address') }}</label>
      <ElInput
        id="assistant-service"
        v-model="serviceAddress"
        :aria-invalid="!serviceLink"
        placeholder="http://127.0.0.1:4332"
        @keydown.enter="openFromAddress"
      >
        <template #prefix>
          <Monitor :size="16" aria-hidden="true" />
        </template>
      </ElInput>
      <a v-if="serviceLink" ref="workspaceLink" :href="serviceLink" class="assistant-connect-link">
        {{ locale.t('assistant.open', 'Open workspace') }} <ArrowRight :size="16" aria-hidden="true" />
      </a>
      <p v-else role="alert">
        {{ locale.t('assistant.invalidAddress', 'Enter an HTTP address on localhost or 127.0.0.1.') }}
      </p>
      <details @toggle="copyState = 'idle'">
        <summary>
          {{ locale.t('assistant.startHelp', 'How do I start the local service?') }}
          <ChevronDown :size="16" aria-hidden="true" />
        </summary>
        <p>{{ locale.t('assistant.commandHint', 'Run this in a terminal with configForm installed. Keep it open and paste the address it prints into the field above.') }}</p>
        <div class="assistant-connect__command">
          <code>{{ command }}</code>
          <button type="button" aria-live="polite" @click="copyCommand">
            <Check v-if="copyState === 'copied'" :size="15" aria-hidden="true" />
            <Copy v-else :size="15" aria-hidden="true" />
            {{ copyState === 'copied' ? locale.t('assistant.copied', 'Copied') : locale.t('action.copy', 'Copy') }}
          </button>
        </div>
        <p v-if="copyState === 'failed'" role="alert">
          {{ locale.t('assistant.manualCopy', 'Select the command and copy it manually.') }}
        </p>
        <p>{{ locale.t('assistant.storageHint', 'AI and MCP share the workspace folder. The local service manages model keys. To bring over a browser project, export its JSON and import it into the workspace.') }}</p>
      </details>
    </div>
  </section>
</template>

<style scoped>
@reference "../../../../../styles/tailwind.css";
.assistant-connect {
  @apply flex flex-1 min-h-0 overflow-y-auto p-4;
  background: var(--wb-workspace-bg);
}
.assistant-connect__panel {
  @apply min-w-0 m-auto p-4;
  width: min(100%, 510px);
  border: 1px solid var(--wb-separator);
  border-radius: 16px;
  background: var(--wb-surface);
  color: var(--wb-text-strong);
  box-shadow: 0 6px 24px rgb(27 39 81 / 5%);
}
.assistant-connect__art {
  @apply grid place-items-center size-12 rounded-2xl;
  color: var(--wb-accent-text);
  background: var(--wb-accent-soft);
}
.assistant-connect h2 { @apply m-0 mt-4 mb-2 text-2xl font-semibold; letter-spacing: -.025em; }
.assistant-connect p { @apply m-0 text-sm leading-relaxed; color: var(--wb-muted); }
.assistant-connect h2 + p { text-wrap: balance; }
.assistant-connect p[role='alert'] { @apply mt-3; color: var(--wb-danger); }
.assistant-connect label { @apply block mt-4 mb-2 text-sm font-medium; }
.assistant-connect :deep(.el-input__wrapper) { @apply min-h-10 rounded-lg; }
.assistant-connect-link {
  @apply flex items-center justify-center gap-2 mt-3 min-h-10 rounded-lg text-sm font-medium no-underline;
  color: var(--wb-action-text);
  background: var(--wb-action-bg);
}
.assistant-connect-link:hover { background: color-mix(in srgb, var(--wb-action-bg) 88%, var(--wb-surface)); }
.assistant-connect details { @apply mt-4 pt-3; border-top: 1px solid var(--wb-separator); }
.assistant-connect summary { @apply flex justify-between items-center gap-2 cursor-pointer list-none py-2 text-sm; }
.assistant-connect summary::-webkit-details-marker { display: none; }
.assistant-connect summary svg { flex: none; color: var(--wb-muted); }
.assistant-connect details[open] summary svg { transform: rotate(180deg); }
.assistant-connect details p { font-size: 13px; }
.assistant-connect__command {
  @apply flex flex-wrap items-center gap-2 my-3 p-3 rounded-lg;
  background: var(--wb-control-bg);
}
.assistant-connect code { @apply text-xs leading-relaxed; overflow-wrap: anywhere; user-select: all; }
.assistant-connect button {
  @apply inline-flex items-center gap-1 ml-auto border-0 cursor-pointer text-xs min-h-7;
  color: var(--wb-accent-text);
  background: transparent;
}
.assistant-connect :focus-visible { outline: 2px solid var(--wb-focus); outline-offset: 2px; }
@media (width < 540px), (height < 650px) {
  .assistant-connect__panel { @apply mt-0; }
}
</style>
