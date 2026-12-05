<script setup lang="ts" generic="Mode extends string">
import type { Component } from 'vue'
import { Check, ShieldAlert, ShieldCheck } from '@lucide/vue'
import { computed, onBeforeUnmount, onMounted, useId, useTemplateRef } from 'vue'

const props = defineProps<{
  label: string
  modelValue: Mode
  options: readonly {
    value: Mode
    label: string
    description: string
    icon?: Component
    tone?: 'warning'
  }[]
}>()
const emit = defineEmits<{ 'update:modelValue': [value: Mode] }>()
const host = useTemplateRef<HTMLDetailsElement>('host')
const panel = useTemplateRef<HTMLElement>('panel')
const optionId = useId()
const current = computed(() => props.options.find(option => option.value === props.modelValue))
const triggerLabel = computed(() => current.value ? `${props.label} · ${current.value.label}` : props.label)

function optionIcon(option?: (typeof props.options)[number]): Component {
  return option?.icon ?? (option?.tone === 'warning' ? ShieldAlert : ShieldCheck)
}

function close(): void {
  if (host.value?.open) {
    host.value.open = false
    host.value.querySelector('summary')?.focus()
  }
}

function escape(event: KeyboardEvent): void {
  if (host.value?.open) {
    event.stopPropagation()
    close()
  }
}

function outside(event: PointerEvent): void {
  if (host.value?.open && event.target instanceof Node && !host.value.contains(event.target))
    host.value.open = false
}

function choose(value: Mode): void {
  emit('update:modelValue', value)
  close()
}

function positionPanel(): void {
  if (!host.value?.open || !panel.value)
    return
  const { left } = host.value.getBoundingClientRect()
  const composer = host.value.closest('.ai-chat-composer')?.getBoundingClientRect()
  const start = Math.max(0, composer?.left ?? 0) + 8
  const end = Math.min(window.innerWidth, composer?.right ?? window.innerWidth) - 8
  panel.value.style.maxWidth = `${Math.max(0, end - start)}px`
  const visibleLeft = Math.max(start, Math.min(left, end - panel.value.offsetWidth))
  panel.value.style.left = `${visibleLeft - left}px`
}

onMounted(() => {
  document.addEventListener('pointerdown', outside)
  window.addEventListener('resize', positionPanel)
})
onBeforeUnmount(() => {
  document.removeEventListener('pointerdown', outside)
  window.removeEventListener('resize', positionPanel)
})
</script>

<template>
  <details ref="host" class="ai-chat-approval" @toggle="positionPanel" @keydown.esc="escape">
    <summary class="ai-chat-text-button" :data-tone="current?.tone" :aria-label="triggerLabel" :title="triggerLabel">
      <component :is="optionIcon(current)" :size="16" aria-hidden="true" />
      <span>{{ current?.label ?? props.label }}</span>
    </summary>
    <div ref="panel" class="ai-chat-popover ai-chat-approval__panel" role="group" :aria-label="props.label">
      <strong>{{ props.label }}</strong>
      <button
        v-for="option in props.options" :key="option.value" type="button"
        class="ai-chat-text-button" :data-tone="option.tone" :aria-label="option.label" :aria-pressed="option.value === props.modelValue"
        :aria-describedby="`${optionId}-${option.value}`" @click="choose(option.value)"
      >
        <component :is="optionIcon(option)" :size="16" aria-hidden="true" />
        <span>{{ option.label }}<small :id="`${optionId}-${option.value}`">{{ option.description }}</small></span>
        <Check v-if="option.value === props.modelValue" :size="16" aria-hidden="true" />
      </button>
    </div>
  </details>
</template>
