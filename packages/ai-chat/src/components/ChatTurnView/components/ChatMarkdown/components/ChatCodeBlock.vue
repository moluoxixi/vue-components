<script setup lang="ts">
import { Check, Copy } from '@lucide/vue'
import { computed, ref, shallowRef, watch } from 'vue'
import { highlightCode } from '../services/highlight'

const props = defineProps<{ node: { code?: string, language?: string, loading?: boolean } }>()
const language = computed(() => props.node.language?.split(/\s/)[0] || 'text')
const code = computed(() => props.node.code ?? '')
const formatted = shallowRef<string>()
const copied = ref(false)

watch([code, language, () => props.node.loading], async ([text, syntax, loading], _, onCleanup) => {
  formatted.value = undefined
  if (loading || text.length >= 60_000)
    return
  let active = true
  onCleanup(() => {
    active = false
  })
  try {
    const highlighted = await highlightCode(text, syntax)
    if (active)
      formatted.value = highlighted
  }
  catch { /* The plain code stays readable when a syntax chunk cannot load. */ }
}, { immediate: true })

watch(code, () => {
  copied.value = false
})
async function copy(): Promise<void> {
  const value = code.value
  try {
    await navigator.clipboard.writeText(value)
    copied.value = code.value === value
  }
  catch { copied.value = false }
}
</script>

<template>
  <div class="ai-chat-code">
    <header>
      <span>{{ language }}</span>
      <button type="button" class="ai-chat-icon" :aria-label="copied ? 'Copied' : 'Copy code'" :title="copied ? 'Copied' : 'Copy code'" @click="copy">
        <Check v-if="copied" :size="14" aria-hidden="true" />
        <Copy v-else :size="14" aria-hidden="true" />
      </button>
    </header>
    <pre v-if="formatted"><!-- eslint-disable-next-line vue/no-v-html -->
      <code v-html="formatted" />
    </pre>
    <pre v-else><code>{{ code }}</code></pre>
  </div>
</template>
