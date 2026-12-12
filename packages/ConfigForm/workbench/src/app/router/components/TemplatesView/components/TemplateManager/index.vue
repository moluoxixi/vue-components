<script setup lang="ts">
import type { DesignerLocaleOptions } from '@moluoxixi/config-form-designer'
import type { ProjectTemplateCatalogEntry } from '../../../../../../project'
import type { WorkspaceStorageMode } from '../../../../../../storage'
import { ArrowRight, Copy, Download, Eye, File, Info, LibraryBig, PanelRight, PanelsTopLeft, Pencil, Plus, RotateCcw, Search, Trash2, Upload } from '@lucide/vue'
import { createDesignerLocale } from '@moluoxixi/config-form-designer'
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import BrowseViewToggle from '../../../../../../components/BrowseViewToggle.vue'
import { useBrowseView } from '../../../../../../components/composables/use-browse-view'
import WorkbenchCommandHint from '../../../../../../components/WorkbenchCommandHint/index.vue'
import { createPagePreviewDataUrl } from '../../../../../../features/pages'
import { templateCardTitle } from '../../../../../../features/templates'

const props = defineProps<{
  templates: readonly ProjectTemplateCatalogEntry[]
  storage: { mode: WorkspaceStorageMode, connected: boolean }
  locale?: DesignerLocaleOptions
  loading: boolean
  busy: boolean
  error: string
  notice?: string
}>()
const emit = defineEmits<{
  create: []
  edit: [entry: ProjectTemplateCatalogEntry]
  preview: [entry: ProjectTemplateCatalogEntry]
  use: [entry: ProjectTemplateCatalogEntry]
  duplicate: [entry: ProjectTemplateCatalogEntry]
  delete: [entry: ProjectTemplateCatalogEntry]
  retry: []
  import: [file: File]
  export: [entry?: ProjectTemplateCatalogEntry]
}>()
const locale = computed(() => createDesignerLocale(props.locale))
const busyReason = computed(() => props.busy ? locale.value.t('library.busyReason', 'A template operation is in progress. Try again when it finishes.') : undefined)
const createDisabledReason = computed(() => props.loading ? locale.value.t('library.loadingReason', 'Templates are loading. You can create a template when loading finishes.') : busyReason.value)
const importInput = useTemplateRef<HTMLInputElement>('importInput')

function importFile(event: Event): void {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (file && !props.busy && !props.loading)
    emit('import', file)
}

const exportDisabledReason = computed(() => createDisabledReason.value || (!props.templates.some(entry => entry.providerId === 'personal') ? locale.value.t('library.exportEmpty', 'Create or import a personal template before exporting.') : undefined))
const query = ref('')
const storageDetailsOpen = ref(false)
const browseView = useBrowseView('templates', 'cards')
const adapter = ref('all')
const source = ref('all')
const kind = ref('all')
const searchInput = useTemplateRef<{ focus: () => void }>('searchInput')
const hasFilters = computed(() => Boolean(query.value.trim()) || adapter.value !== 'all' || source.value !== 'all' || kind.value !== 'all')
const kindIcons = { page: File, dialog: PanelsTopLeft, drawer: PanelRight }
const kinds = computed(() => [
  { label: locale.value.t('library.allKinds', 'All types'), value: 'all' },
  { label: locale.value.t('surface.kind.page', 'Page'), value: 'page' },
  { label: locale.value.t('surface.kind.dialog', 'Dialog'), value: 'dialog' },
  { label: locale.value.t('surface.kind.drawer', 'Drawer'), value: 'drawer' },
])

function templateName(entry: ProjectTemplateCatalogEntry): string {
  return locale.value.t(`template.catalog.${entry.manifest.id}.name`, entry.manifest.displayName)
}

function templateDescription(entry: ProjectTemplateCatalogEntry): string {
  return locale.value.t(`template.catalog.${entry.manifest.id}.description`, entry.manifest.description)
}

function cardName(entry: ProjectTemplateCatalogEntry): string {
  const name = templateName(entry)
  return entry.providerId === 'built-in'
    ? templateCardTitle(name)
    : name
}

function previewImage(entry: ProjectTemplateCatalogEntry): string {
  return createPagePreviewDataUrl(entry.surface, {
    title: cardName(entry),
    subtitle: '',
    emptyLabel: locale.value.t('library.emptyDesign', 'Start with a blank canvas'),
  })
}

const cards = computed(() => props.templates.map(entry => ({
  entry,
  image: previewImage(entry),
  searchText: [templateName(entry), templateDescription(entry), ...entry.manifest.tags].join(' ').toLocaleLowerCase(),
  blank: entry.providerId === 'built-in' && entry.surface.graph.root.length === 0,
})).sort((a, b) => Number(a.blank) - Number(b.blank)))

const filtered = computed(() => {
  const search = query.value.trim().toLocaleLowerCase()
  return cards.value.filter(({ entry, searchText }) => (
    (adapter.value === 'all' || entry.manifest.adapter === adapter.value)
    && (source.value === 'all' || entry.providerId === source.value)
    && (kind.value === 'all' || entry.surface.kind === kind.value)
    && (!search || searchText.includes(search))
  ))
})

function clearFilters(): void {
  query.value = ''
  adapter.value = 'all'
  source.value = 'all'
  kind.value = 'all'
  void nextTick(() => searchInput.value?.focus())
}
</script>

<template>
  <main class="template-manager management-gallery" :aria-label="locale.t('management.templates', 'Template management')">
    <div class="template-manager__content management-gallery__content">
      <header class="template-manager__heading management-gallery__header">
        <div class="template-manager__title">
          <h1>{{ locale.t('library.title', 'Template library') }}</h1>
          <span v-if="!props.loading && !props.error" class="template-manager__count" aria-live="polite">
            <span aria-hidden="true">{{ filtered.length }}</span>
            <span class="sr-only">{{ locale.t('template.resultCount', '{count} templates', { count: filtered.length }) }}</span>
          </span>
        </div>
        <div class="template-manager__actions management-gallery__actions">
          <ElPopover
            v-model:visible="storageDetailsOpen"
            trigger="click"
            transition="none"
            :width="280"
            append-to="#workbench-overlays"
            :title="locale.t('library.storage', 'Storage and backup')"
          >
            <template #reference>
              <ElButton
                class="template-manager__storage"
                native-type="button"
                :aria-label="locale.t('library.storage', 'Storage and backup')"
                :aria-expanded="storageDetailsOpen"
                @keydown.esc.stop="storageDetailsOpen = false"
              >
                <Info :size="16" aria-hidden="true" />
              </ElButton>
            </template>
            <p class="template-manager__storage-copy">
              {{ props.storage.mode === 'database' ? locale.t('library.storageDatabase', 'Personal templates are stored in the database workspace.') : locale.t('library.storageBrowser', 'Personal templates are stored in this browser.') }}
              {{ !props.storage.connected ? locale.t('library.storageOffline', 'Reconnect before saving or backing up.') : locale.t('library.storageHint', 'Backups here include only personal templates, and importing creates new copies without replacing existing templates. For projects and chats, use Workspace storage.') }}
            </p>
          </ElPopover>
          <WorkbenchCommandHint detached :label="locale.t('library.import', 'Import templates')" :disabled-reason="createDisabledReason">
            <input ref="importInput" type="file" hidden accept=".json,application/json" :disabled="props.busy || props.loading" @change="importFile">
            <ElButton :disabled="props.busy || props.loading" :aria-label="locale.t('library.import', 'Import templates')" @click="importInput?.click()">
              <Upload :size="16" aria-hidden="true" /><span class="template-manager__action-label">{{ locale.t('library.import', 'Import templates') }}</span>
            </ElButton>
          </WorkbenchCommandHint>
          <WorkbenchCommandHint detached :label="locale.t('library.exportAll', 'Back up my templates')" :disabled-reason="exportDisabledReason">
            <ElButton :disabled="Boolean(exportDisabledReason)" :aria-label="locale.t('library.exportAll', 'Back up my templates')" @click="emit('export')">
              <Download :size="16" aria-hidden="true" /><span class="template-manager__action-label">{{ locale.t('library.exportAll', 'Back up my templates') }}</span>
            </ElButton>
          </WorkbenchCommandHint>
          <WorkbenchCommandHint detached :label="locale.t('library.new', 'New template')" :disabled-reason="createDisabledReason">
            <ElButton type="primary" :disabled="props.busy || props.loading" :aria-label="locale.t('library.new', 'New template')" @click="emit('create')">
              <Plus :size="17" aria-hidden="true" /><span class="template-manager__action-label">{{ locale.t('library.new', 'New template') }}</span>
            </ElButton>
          </WorkbenchCommandHint>
        </div>
      </header>
      <div class="template-manager__controls">
        <div class="template-manager__filters">
          <ElInput ref="searchInput" v-model="query" type="search" clearable :aria-label="locale.t('template.search', 'Search templates')" :placeholder="locale.t('template.search', 'Search templates')">
            <template #prefix>
              <Search :size="15" aria-hidden="true" />
            </template>
          </ElInput>
          <ElSelect v-model="adapter" :aria-label="locale.t('library.adapter', 'Component library')" append-to="#workbench-overlays">
            <ElOption value="all" :label="locale.t('library.allAdapters', 'All libraries')" />
            <ElOption value="studio" :label="locale.t('library.native', 'Built-in components')" />
            <ElOption value="element-plus" label="Element Plus" /><ElOption value="antd-vue" label="Ant Design Vue" />
          </ElSelect>
          <ElSelect v-model="source" :aria-label="locale.t('library.source', 'Template source')" append-to="#workbench-overlays">
            <ElOption value="all" :label="locale.t('library.allSources', 'All templates')" />
            <ElOption value="personal" :label="locale.t('library.personal', 'My templates')" />
            <ElOption value="built-in" :label="locale.t('library.builtIn', 'Built-in templates')" />
          </ElSelect>
        </div>
        <div class="template-manager__browse">
          <ElSegmented v-model="kind" :options="kinds" :aria-label="locale.t('library.kind', 'Template type')" />
          <div class="template-manager__results">
            <BrowseViewToggle v-model="browseView" :locale="props.locale" />
            <ElButton v-if="hasFilters" text :title="locale.t('template.clearFilters', 'Clear filters')" @click="clearFilters">
              <RotateCcw :size="15" aria-hidden="true" />
              <span class="template-manager__reset-label">{{ locale.t('template.clearFilters', 'Clear filters') }}</span>
            </ElButton>
          </div>
        </div>
      </div>
      <ElAlert v-if="props.error" type="error" :closable="false" role="alert" :title="props.error">
        <ElButton size="small" @click="emit('retry')">
          {{ locale.t('template.retryCatalog', 'Retry catalog') }}
        </ElButton>
      </ElAlert>
      <p v-if="props.notice" role="status" class="my-3 text-sm text-[var(--wb-positive)]">
        {{ props.notice }}
      </p>
      <p v-if="props.loading" class="template-manager__empty" role="status">
        {{ locale.t('template.loading', 'Loading templates') }}
      </p>
      <div v-else-if="filtered.length" class="template-manager__grid management-gallery__grid" :data-view="browseView" role="list" :aria-label="locale.t('library.title', 'Template library')">
        <article v-for="{ entry, image } in filtered" :key="entry.manifest.id" class="template-card management-gallery__card" role="listitem" :data-library-template="entry.manifest.id">
          <WorkbenchCommandHint detached anchor-class="template-card__preview-hint" :label="locale.t('library.previewFor', 'Preview {name}', { name: templateName(entry) })">
            <button class="template-card__preview management-gallery__cover" :data-adapter="entry.manifest.adapter" :data-kind="entry.surface.kind" :data-template="entry.manifest.id" type="button" :aria-label="locale.t('library.previewFor', 'Preview {name}', { name: templateName(entry) })" @click="emit('preview', entry)">
              <img :src="image" alt="" width="720" height="400" loading="lazy" decoding="async">
              <span class="template-card__preview-action"><Eye :size="14" aria-hidden="true" />{{ locale.t('library.preview', 'Preview') }}</span>
            </button>
          </WorkbenchCommandHint>
          <div class="template-card__body">
            <h2 :title="cardName(entry)">
              {{ cardName(entry) }}
            </h2>
            <div class="template-card__tags">
              <span>{{ entry.manifest.adapter === 'studio' ? locale.t('library.native', 'Built-in components') : entry.manifest.adapter === 'element-plus' ? 'Element Plus' : 'Ant Design Vue' }}</span>
              <span class="template-card__kind"><component :is="kindIcons[entry.surface.kind]" :size="12" aria-hidden="true" />{{ entry.relatedSurfaces?.length ? locale.t('library.pageCount', '{count} pages', { count: 1 + entry.relatedSurfaces.filter(surface => surface.kind === 'page').length }) : locale.t(`surface.kind.${entry.surface.kind}`, entry.surface.kind) }}</span>
              <span class="template-card__source" :data-source="entry.providerId">{{ entry.providerId === 'personal' ? locale.t('library.personal', 'My templates') : locale.t('library.builtIn', 'Built-in templates') }}</span>
            </div>
            <p :title="templateDescription(entry)">
              {{ templateDescription(entry) }}
            </p>
          </div>
          <footer>
            <WorkbenchCommandHint v-if="browseView === 'list'" detached anchor-class="template-card__list-preview" :label="locale.t('library.previewFor', 'Preview {name}', { name: templateName(entry) })">
              <ElButton class="template-card__icon-action" text :aria-label="locale.t('library.previewFor', 'Preview {name}', { name: templateName(entry) })" @click="emit('preview', entry)">
                <Eye :size="16" aria-hidden="true" />
              </ElButton>
            </WorkbenchCommandHint>
            <WorkbenchCommandHint
              v-if="entry.surface.kind === 'page'"
              detached
              anchor-class="template-card__use-hint"
              :label="locale.t('library.useTemplate', 'Create project from template')"
              :disabled-reason="busyReason"
            >
              <ElButton class="template-card__edit" :disabled="props.busy" :aria-label="locale.t('library.useTemplate', 'Create project from template')" @click="emit('use', entry)">
                <span class="template-card__edit-label">{{ locale.t('library.useTemplateShort', 'Use template') }}</span>
                <ArrowRight class="template-card__use-arrow" :size="14" aria-hidden="true" />
              </ElButton>
            </WorkbenchCommandHint>
            <WorkbenchCommandHint v-if="!entry.relatedSurfaces?.length" detached :anchor-class="entry.surface.kind === 'page' ? undefined : 'template-card__edit-hint'" :label="entry.providerId === 'personal' ? locale.t('library.edit', 'Edit template') : locale.t('library.customize', 'Customize')" :disabled-reason="busyReason">
              <ElButton :class="entry.surface.kind === 'page' ? 'template-card__icon-action' : 'template-card__edit'" :disabled="props.busy" :aria-label="entry.providerId === 'personal' ? locale.t('library.edit', 'Edit template') : locale.t('library.customize', 'Customize')" @click="emit('edit', entry)">
                <Pencil :class="{ 'template-card__edit-icon': entry.surface.kind !== 'page' }" :size="16" aria-hidden="true" />
                <span v-if="entry.surface.kind !== 'page'" class="template-card__edit-label">{{ entry.providerId === 'personal' ? locale.t('library.edit', 'Edit template') : locale.t('library.customize', 'Customize') }}</span>
                <ArrowRight v-if="entry.surface.kind !== 'page'" class="template-card__edit-arrow" :size="14" aria-hidden="true" />
              </ElButton>
            </WorkbenchCommandHint>
            <WorkbenchCommandHint detached :label="locale.t('library.copyFor', 'Duplicate {name}', { name: templateName(entry) })" :disabled-reason="busyReason">
              <ElButton class="template-card__icon-action" text :disabled="props.busy" :aria-label="locale.t('library.copyFor', 'Duplicate {name}', { name: templateName(entry) })" @click="emit('duplicate', entry)">
                <Copy :size="16" aria-hidden="true" />
              </ElButton>
            </WorkbenchCommandHint>
            <WorkbenchCommandHint v-if="entry.providerId === 'personal'" detached :label="locale.t('library.deleteFor', 'Delete {name}', { name: templateName(entry) })" :disabled-reason="busyReason">
              <ElButton class="template-card__icon-action" text type="danger" :disabled="props.busy" :aria-label="locale.t('library.deleteFor', 'Delete {name}', { name: templateName(entry) })" @click="emit('delete', entry)">
                <Trash2 :size="16" aria-hidden="true" />
              </ElButton>
            </WorkbenchCommandHint>
            <WorkbenchCommandHint v-if="entry.providerId === 'personal'" detached :label="locale.t('library.exportOne', 'Export template')" :disabled-reason="busyReason">
              <ElButton class="template-card__icon-action" text :disabled="props.busy" :aria-label="locale.t('library.exportOne', 'Export template')" @click="emit('export', entry)">
                <Download :size="16" aria-hidden="true" />
              </ElButton>
            </WorkbenchCommandHint>
          </footer>
        </article>
      </div>
      <div v-else class="template-manager__empty" role="status">
        <LibraryBig :size="32" aria-hidden="true" />
        <strong>{{ locale.t('template.noResults', 'No templates match these filters') }}</strong>
        <p>{{ locale.t('library.emptyHint', 'Create a template or clear the filters to browse the library.') }}</p>
        <ElButton @click="clearFilters">
          {{ locale.t('template.clearFilters', 'Clear filters') }}
        </ElButton>
      </div>
    </div>
  </main>
</template>

<style src="./style/index.css" scoped />
