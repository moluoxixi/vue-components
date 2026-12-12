<script setup lang="ts">
import type { DiagnosticEntry } from '../../shared'
import { computed } from 'vue'
import { diagnosticTitle } from '../../shared'
import { diagnosticHint } from '../services/api'

const props = defineProps<{ issue: DiagnosticEntry }>()
const title = computed(() => diagnosticTitle(props.issue.code))
</script>

<template>
  <div class="issue-message">
    <strong>{{ title ?? props.issue.message }}</strong>
    <span v-if="props.issue.declaration">定位到 <code>{{ props.issue.declaration }}</code></span>
    <p>{{ diagnosticHint(props.issue.code) }}</p>
    <details v-if="title">
      <summary>查看原始诊断</summary>
      <code>{{ props.issue.message }}</code>
    </details>
  </div>
</template>

<style scoped>
.issue-message { display: grid; gap: 5px; line-height: 1.55; overflow-wrap: anywhere; }
.issue-message strong { font-size: 14px; font-weight: 600; }
.issue-message p, .issue-message details { font-size: 13px; color: var(--muted); }
.issue-message span { font-size: 13px; color: var(--muted); }
.issue-message span code { color: var(--accent-strong); font-size: 12px; }
.issue-message details code { display: block; margin-top: 6px; font-size: 12px; }
</style>
