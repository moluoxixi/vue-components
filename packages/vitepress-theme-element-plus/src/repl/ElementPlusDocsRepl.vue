<script setup lang="ts">
import type { ElementPlusDocsReplProps, ElementPlusDocsReplVersionKey } from './types'
import { Check, Copy, GitBranch, Moon, RefreshCw, RotateCcw, Sun } from '@lucide/vue'
import { Repl as VueRepl } from '@vue/repl'
import { computed, onMounted, ref, shallowRef, watchEffect } from 'vue'
import { fetchElementPlusDocsPackageVersions } from './dependency'
import { createElementPlusDocsReplStore } from './store'

const props = withDefaults(defineProps<ElementPlusDocsReplProps>(), {
  elementPlusVersion: '2.9.1',
  repositoryUrl: undefined,
  serializedState: undefined,
  typescriptVersion: '5.9.2',
  vueVersion: '3.5.33',
})

const Monaco = shallowRef<typeof import('@vue/repl/monaco-editor').default>()
const editorLoadFailed = ref(false)
const loading = ref(true)
const dark = ref(new URLSearchParams(location.search).get('theme') === 'dark')
const copied = ref(false)
const replRef = ref<InstanceType<typeof VueRepl>>()
const vueVersions = ref<string[]>([props.vueVersion])
const elementPlusVersions = ref<string[]>([props.elementPlusVersion])
const store = createElementPlusDocsReplStore({
  componentPackage: props.componentPackage,
  elementPlusVersion: props.elementPlusVersion,
  initialized: () => {
    loading.value = false
  },
  serializedState: props.serializedState ?? location.hash.slice(1),
  starterSource: props.starterSource,
  typescriptVersion: props.typescriptVersion,
  vueVersion: props.vueVersion,
})

const previewHead = computed(() => props.componentPackage.styleUrls
  ?.map(url => url.replaceAll('#ELEMENT_PLUS_VERSION#', store.versions.elementPlus))
  .map(url => `<link rel="stylesheet" href="${url.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">`)
  .join('\n') ?? '')

async function setVersion(key: ElementPlusDocsReplVersionKey, event: Event): Promise<void> {
  const version = (event.target as HTMLSelectElement).value
  loading.value = key === 'vue'
  try {
    await store.setVersion(key, version)
    replRef.value?.reload()
  }
  finally {
    loading.value = false
  }
}

function resetFiles(): void {
  store.resetFiles()
  replRef.value?.reload()
}

async function copyLink(): Promise<void> {
  await navigator.clipboard.writeText(location.href)
  copied.value = true
  window.setTimeout(() => {
    copied.value = false
  }, 1600)
}

function toggleTheme(): void {
  dark.value = !dark.value
  document.documentElement.classList.toggle('dark', dark.value)
}

async function loadEditor(): Promise<void> {
  editorLoadFailed.value = false
  try {
    // The REPL mounts the sandbox and editor together and expects a ready editor.
    Monaco.value = (await import('@vue/repl/monaco-editor')).default
  }
  catch {
    editorLoadFailed.value = true
  }
}

watchEffect(() => {
  const hash = store.serialize()
  history.replaceState({}, '', `${location.pathname}${location.search}#${hash}`)
})

onMounted(loadEditor)
onMounted(async () => {
  document.documentElement.classList.toggle('dark', dark.value)
  const [vue, elementPlus] = await Promise.allSettled([
    fetchElementPlusDocsPackageVersions('vue'),
    fetchElementPlusDocsPackageVersions('element-plus'),
  ])
  if (vue.status === 'fulfilled')
    vueVersions.value = vue.value
  if (elementPlus.status === 'fulfilled')
    elementPlusVersions.value = elementPlus.value
})
</script>

<template>
  <main class="mx-repl" :class="{ 'is-loading': loading }">
    <header class="mx-repl__header">
      <div class="mx-repl__brand">
        <span class="mx-repl__mark" aria-hidden="true">MX</span>
        <div>
          <strong>{{ props.title }}</strong>
          <small>{{ props.componentPackage.name }}{{ props.componentPackage.version ? ` v${props.componentPackage.version}` : '' }}</small>
        </div>
      </div>

      <div class="mx-repl__versions" aria-label="Runtime versions">
        <label>
          <span>Vue</span>
          <select :value="store.versions.vue" @change="setVersion('vue', $event)">
            <option v-for="version in vueVersions" :key="version" :value="version">{{ version }}</option>
          </select>
        </label>
        <label>
          <span>Element Plus</span>
          <select :value="store.versions.elementPlus" @change="setVersion('elementPlus', $event)">
            <option v-for="version in elementPlusVersions" :key="version" :value="version">{{ version }}</option>
          </select>
        </label>
      </div>

      <nav class="mx-repl__actions" aria-label="Playground actions">
        <button type="button" title="Reset files" aria-label="Reset files" @click="resetFiles">
          <RotateCcw :size="18" />
        </button>
        <button type="button" title="Refresh preview" aria-label="Refresh preview" @click="replRef?.reload()">
          <RefreshCw :size="18" />
        </button>
        <button type="button" title="Copy share link" aria-label="Copy share link" @click="copyLink">
          <Check v-if="copied" :size="18" />
          <Copy v-else :size="18" />
        </button>
        <button type="button" title="Toggle theme" aria-label="Toggle theme" @click="toggleTheme">
          <Sun v-if="dark" :size="18" />
          <Moon v-else :size="18" />
        </button>
        <a v-if="props.repositoryUrl" :href="props.repositoryUrl" target="_blank" rel="noreferrer" title="View repository" aria-label="View repository">
          <GitBranch :size="18" />
        </a>
      </nav>
    </header>

    <div v-if="editorLoadFailed" class="mx-repl__loading" role="alert">
      <div>
        Could not load the code editor.
        <button type="button" @click="loadEditor">
          Retry
        </button>
      </div>
    </div>
    <div v-else-if="loading || !Monaco" class="mx-repl__loading" role="status">
      Loading playground…
    </div>
    <VueRepl
      v-else
      ref="replRef"
      :editor="Monaco"
      :store="store"
      :theme="dark ? 'dark' : 'light'"
      :preview-theme="true"
      :preview-options="{ headHTML: previewHead, showRuntimeError: true, showRuntimeWarning: true }"
      :editor-options="{ autoSaveText: 'Auto save', showErrorText: 'Show errors' }"
      auto-resize
      clear-console
      show-import-map
      show-ts-config
    />
  </main>
</template>
