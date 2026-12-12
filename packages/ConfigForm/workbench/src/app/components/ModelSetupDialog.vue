<script setup lang="ts">
import { ShieldCheck } from '@lucide/vue'
import { nextTick, ref, useTemplateRef } from 'vue'
import WorkbenchCommandHint from '../../components/WorkbenchCommandHint/index.vue'

const props = defineProps<{ chinese: boolean, check: () => Promise<boolean> }>()
const emit = defineEmits<{ close: [] }>()
const checking = ref(false)
const unavailable = ref(false)
const errorMessage = useTemplateRef<HTMLElement>('errorMessage')

async function retry(): Promise<void> {
  if (checking.value)
    return
  checking.value = true
  unavailable.value = false
  try {
    if (await props.check()) {
      emit('close')
    }
    else {
      unavailable.value = true
      await nextTick()
      errorMessage.value?.scrollIntoView({ block: 'nearest' })
    }
  }
  finally {
    checking.value = false
  }
}
</script>

<template>
  <ElDialog
    :model-value="true"
    :title="props.chinese ? '配置 AI 模型' : 'Set up an AI model'"
    width="min(35rem, calc(100vw - 2rem))"
    align-center
    append-to="#workbench-overlays"
    @close="emit('close')"
  >
    <section class="model-setup">
      <p>{{ props.chinese ? '设计、预览和导出都可以照常使用。要开启对话，请在运行 ConfigForm 的服务端设置以下环境变量。' : 'Design, preview and export work without AI. To enable chat, set these environment variables on the ConfigForm server.' }}</p>
      <dl>
        <dt>CONFIG_FORM_AI_API_FORMAT</dt>
        <dd>{{ props.chinese ? '接口协议，例如 openai-responses' : 'API format, for example openai-responses' }}</dd>
        <dt>CONFIG_FORM_AI_MODEL</dt>
        <dd>{{ props.chinese ? '支持工具调用的模型 ID' : 'A model ID with tool support' }}</dd>
        <dt>CONFIG_FORM_AI_API_KEY</dt>
        <dd class="model-setup__secret">
          <ShieldCheck :size="15" aria-hidden="true" />
          {{ props.chinese ? '密钥仅填在服务端，请勿发到对话中' : 'Keep the key on the server, never in chat' }}
        </dd>
        <dt>CONFIG_FORM_AI_BASE_URL</dt>
        <dd>{{ props.chinese ? '可选，使用自定义网关时填写' : 'Optional URL for a custom gateway' }}</dd>
      </dl>
      <p>{{ props.chinese ? '保存工作，重启原工作区服务，再点“重新检查”。' : 'Save your work, restart the same workspace service and check again.' }}</p>
      <p v-if="unavailable" ref="errorMessage" class="model-setup__status" role="alert">
        {{ props.chinese ? '仍未检测到可用模型。请检查服务是否已启动，以及模型配置是否生效。' : 'No model detected. Check that the server is running with the updated configuration.' }}
      </p>
    </section>
    <template #footer>
      <div class="flex flex-wrap items-center justify-end gap-2">
        <ElButton @click="emit('close')">
          {{ props.chinese ? '稍后配置' : 'Set up later' }}
        </ElButton>
        <WorkbenchCommandHint
          detached
          :label="props.chinese ? '检查模型配置' : 'Check model configuration'"
          :disabled-reason="checking ? (props.chinese ? '检查完成后可重试' : 'Wait for the check to finish') : undefined"
        >
          <ElButton type="primary" :loading="checking" @click="retry">
            {{ props.chinese ? '重新检查' : 'Check again' }}
          </ElButton>
        </WorkbenchCommandHint>
      </div>
    </template>
  </ElDialog>
</template>

<style scoped>
@reference "../../styles/tailwind.css";

.model-setup { display: grid; @apply gap-4; max-height: min(60dvh, calc(var(--wb-viewport-height) - 168px)); overflow-y: auto; line-height: 1.65; }
.model-setup p, .model-setup dl, .model-setup dd { @apply m-0; }
.model-setup dl {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  background: var(--wb-workspace-bg);
  border-radius: 10px;
  @apply p-4 gap-4;
}
.model-setup dt { font: 550 12px/1.8 var(--wb-font-code); color: var(--wb-text-strong); overflow-wrap: anywhere; user-select: all; }
.model-setup dd { color: var(--wb-muted); font-size: 13px; overflow-wrap: anywhere; }
.model-setup .model-setup__secret { display: flex; @apply gap-1; color: var(--wb-accent-text); }
.model-setup__secret svg { flex: none; @apply mt-1; }
.model-setup__status { color: var(--wb-warning); }
@media (max-width: 560px) {
  .model-setup dl { grid-template-columns: minmax(0, 1fr); @apply gap-1; }
  .model-setup dt:not(:first-child) { @apply mt-2; }
}
</style>
