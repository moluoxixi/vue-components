<script setup lang="ts">
const props = defineProps<{ kind: 'form' | 'library' | 'assistant' }>()
</script>

<template>
  <svg viewBox="0 0 132 104" width="132" height="104" class="project-start-art" fill="none" aria-hidden="true">
    <g v-if="props.kind === 'form'" transform="rotate(9 76 62)">
      <rect x="29" y="22" width="74" height="91" rx="8" fill="currentColor" opacity=".16" transform="rotate(-20 66 65)" />
      <rect x="37" y="14" width="76" height="94" rx="8" fill="white" stroke="currentColor" stroke-opacity=".48" />
      <rect x="48" y="27" width="34" height="6" rx="3" fill="currentColor" />
      <path d="M48 44h55M48 63h55" stroke="currentColor" stroke-width="10" opacity=".1" />
      <rect x="48" y="39" width="55" height="10" rx="2" stroke="currentColor" stroke-opacity=".4" />
      <rect x="48" y="58" width="55" height="10" rx="2" stroke="currentColor" stroke-opacity=".4" />
      <rect x="48" y="77" width="27" height="10" rx="3" fill="currentColor" />
      <path d="m87 58 27 14-12 4-5 12z" stroke="white" stroke-linejoin="round" stroke-width="3" fill="currentColor" />
    </g>
    <g v-else-if="props.kind === 'library'" transform="rotate(-9 70 56)">
      <rect x="34" y="17" width="75" height="62" rx="7" fill="currentColor" transform="rotate(23 71 48)" opacity=".26" />
      <rect x="27" y="25" width="81" height="65" rx="7" stroke="currentColor" stroke-opacity=".6" fill="white" />
      <path d="M27 38h81" stroke="currentColor" opacity=".3" />
      <path d="M36 32h.1m5 0h.1m5 0h.1" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" />
      <rect x="35" y="46" width="18" height="36" rx="3" fill="currentColor" />
      <rect x="59" y="46" width="41" height="13" rx="3" fill="currentColor" opacity=".28" />
      <path d="M60 67h35m-35 6h26m-26 6h16" stroke="currentColor" stroke-width="2" opacity=".42" stroke-linecap="round" />
    </g>
    <g v-else transform="rotate(7 64 51)">
      <path d="M35 28h58a9 9 0 0 1 9 9v37a9 9 0 0 1-9 9H56L40 95V83h-5a9 9 0 0 1-9-9V37a9 9 0 0 1 9-9Z" fill="white" stroke="currentColor" stroke-opacity=".5" />
      <path d="M42 48h19M42 58h42M42 68h28" stroke="currentColor" stroke-width="4" stroke-linecap="round" opacity=".35" />
      <path d="M87 7c3 15 7 19 22 22-15 3-19 7-22 22-3-15-7-19-22-22C80 26 84 22 87 7Z" fill="currentColor" />
      <path d="M110 39c1 7 3 9 10 10-7 2-9 4-10 11-2-7-4-9-11-11 7-1 9-3 11-10Z" fill="currentColor" opacity=".55" />
    </g>
  </svg>
</template>
