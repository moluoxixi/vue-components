<script setup lang="ts">
import type { ChatModelChoice, ChatModelProfile, ChatReasoning } from '../types'
import { ChevronDown, RefreshCw } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'

const props = defineProps<{
  profiles: readonly ChatModelProfile[]
  choice?: ChatModelChoice
  chinese?: boolean
  loading?: boolean
}>()
const emit = defineEmits<{ change: [choice: ChatModelChoice], refresh: [] }>()
const host = useTemplateRef<HTMLDetailsElement>('host')
const profileId = useId()
const modelId = useId()
const reasoningId = useId()
const profile = computed(() => props.profiles.find(item => item.id === props.choice?.profile) ?? props.profiles[0])
const model = computed(() => profile.value?.models.find(item => item.id === props.choice?.model) ?? profile.value?.models[0])
const effort = computed(() => props.choice?.reasoning ?? '')
function effortLabel(level: ChatReasoning): string {
  return props.chinese ? { low: '低', medium: '中', high: '高' }[level] : level
}
function chooseProfile(event: Event): void {
  const selected = props.profiles.find(item => item.id === (event.target as HTMLSelectElement).value)
  if (selected?.models.length)
    emit('change', { profile: selected.id, model: selected.models[0]!.id })
}
function chooseModel(event: Event): void {
  if (profile.value)
    emit('change', { profile: profile.value.id, model: (event.target as HTMLSelectElement).value })
}
function chooseEffort(event: Event): void {
  if (profile.value && model.value) {
    const level = (event.target as HTMLSelectElement).value
    emit('change', { profile: profile.value.id, model: model.value.id, ...(level ? { reasoning: level as ChatReasoning } : {}) })
  }
}
function outside(event: PointerEvent): void {
  if (host.value?.open && event.target instanceof Node && !host.value.contains(event.target))
    host.value.open = false
}
function escape(): void {
  if (host.value?.open) {
    host.value.open = false
    host.value.querySelector('summary')?.focus()
  }
}
onMounted(() => document.addEventListener('pointerdown', outside))
onBeforeUnmount(() => document.removeEventListener('pointerdown', outside))
</script>

<template>
  <details v-if="profile && model" ref="host" class="ai-chat-model" @keydown.esc.stop="escape">
    <summary :aria-label="props.chinese ? '选择模型' : 'Choose model'" :title="model.label ?? model.id">
      <span>{{ model.label ?? model.id }}</span><small v-if="effort">{{ effort }}</small><ChevronDown :size="14" aria-hidden="true" />
    </summary>
    <div class="ai-chat-popover ai-chat-model__panel">
      <label :for="profileId">{{ props.chinese ? '服务商' : 'Provider' }}</label>
      <select :id="profileId" :value="profile.id" @change="chooseProfile">
        <option v-for="item in props.profiles" :key="item.id" :value="item.id">
          {{ item.provider }}
        </option>
      </select>
      <p v-if="profile.baseURL" class="ai-chat-endpoint" :title="profile.baseURL">
        {{ profile.baseURL }}
      </p>
      <label :for="modelId">{{ props.chinese ? '模型' : 'Model' }}</label>
      <select :id="modelId" :value="model.id" @change="chooseModel">
        <option v-for="item in profile.models" :key="item.id" :value="item.id">
          {{ item.label ?? item.id }}
        </option>
      </select>
      <template v-if="model.reasoning.length">
        <label :for="reasoningId">{{ props.chinese ? '思考强度' : 'Reasoning effort' }}</label>
        <select :id="reasoningId" :value="effort" @change="chooseEffort">
          <option value="">
            {{ props.chinese ? '模型默认' : 'Model default' }}
          </option>
          <option v-for="level in model.reasoning" :key="level" :value="level">
            {{ effortLabel(level) }}
          </option>
        </select>
      </template>
      <p class="ai-chat-model__capabilities">
        {{ [model.images ? (props.chinese ? '支持图片' : 'Image input') : '', model.tools ? (props.chinese ? '支持工具' : 'Tool use') : ''].filter(Boolean).join(' · ') }}
      </p>
      <p v-if="profile.discovery === 'unavailable'" class="ai-chat-endpoint">
        {{ props.chinese ? '服务商模型列表暂不可用，当前使用服务端配置的模型。' : 'The provider list is unavailable. Models configured on the server are shown.' }}
      </p>
      <button v-if="profile.discovery" type="button" class="ai-chat-text-button" :aria-disabled="props.loading" :title="props.loading ? (props.chinese ? '正在刷新模型' : 'Refreshing models') : undefined" @click="!props.loading && emit('refresh')">
        <RefreshCw :size="13" aria-hidden="true" />{{ props.chinese ? '刷新模型' : 'Refresh models' }}
      </button>
    </div>
  </details>
</template>
