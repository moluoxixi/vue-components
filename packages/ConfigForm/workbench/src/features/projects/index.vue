<script setup lang="ts">
import type { ProjectSummary } from '@moluoxixi/config-form-model'
import type { DropdownInstance, UploadFile } from 'element-plus'
import type { ObjectDirective } from 'vue'
import type { ProjectImageInput, ProjectManagerEmits, ProjectManagerProps } from './types'
import {
  ArrowUpRight,
  Code2,
  Copy,
  Database,
  Download,
  FileJson2,
  FolderOpen,
  Image,
  Layers3,
  LoaderCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
} from '@lucide/vue'
import { createDesignerLocale } from '@moluoxixi/config-form-designer'
import { computed, nextTick, onBeforeUnmount, ref, shallowReactive, useTemplateRef, watch } from 'vue'
import ControlHint from '../../components/ControlHint.vue'
import { useWorkspacePreference } from '../../storage'
import { createPagePreviewDataUrl } from '../pages'
import { ProjectStartArt } from './components'

const props = defineProps<ProjectManagerProps>()
const emit = defineEmits<ProjectManagerEmits>()
const locale = computed(() => createDesignerLocale(props.controller.localeOptions.value))
const query = ref('')
const scope = ref<'all' | 'recent'>('all')
const recentStorageKey = 'configform.workbench.recent-projects.v1'
const recentProjectIds = useWorkspacePreference<string[]>(recentStorageKey, (data) => {
  try {
    const saved: unknown = JSON.parse(data ?? '[]')
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string').slice(0, 20) : []
  }
  catch {
    return []
  }
})
const shortcuts = computed(() => [
  {
    kind: 'form',
    title: locale.value.t('projects.quickForm', 'Create a form'),
    hint: locale.value.t('projects.formShortcut', 'Start with form fields'),
    open: () => emit('quickCreate'),
  },
  {
    kind: 'library',
    title: locale.value.t('projects.fromTemplate', 'From template'),
    hint: locale.value.t('projects.libraryShortcut', 'Preview a working example'),
    open: () => emit('browseTemplates'),
  },
  {
    kind: 'assistant',
    title: locale.value.t('projects.aiCreate', 'AI form'),
    hint: locale.value.t('projects.aiShortcut', 'Describe what you need'),
    open: () => emit('assistant'),
  },
] as const)
const scopes = computed(() => [
  { value: 'all', label: locale.value.t('projects.all', 'All projects') },
  { value: 'recent', label: locale.value.t('projects.recent', 'Recently opened') },
])
const sort = ref<'updated' | 'name'>('updated')
const openingId = ref<string>()
const activeMenuId = ref<string>()
const busyReason = computed(() => props.controller.busy.value || openingId.value
  ? locale.value.t('action.busyUnavailable', 'Wait for the current operation to finish')
  : undefined)
const projectSearch = useTemplateRef<{ focus: () => void }>('projectSearch')
const projectMenus = useTemplateRef<DropdownInstance[]>('projectMenus')
const hasQuery = computed(() => query.value.trim().length > 0)
const renameOpen = ref(false)
const renameValue = ref('')
const renameTarget = ref<ProjectSummary>()
const deleteOpen = ref(false)
const deleteTarget = ref<ProjectSummary>()
const renameInput = useTemplateRef<{ focus?: () => void }>('renameInput')
const projectImageSources = ref<Record<string, string>>({})
const projectImageKeys = ref<Record<string, string>>({})
const visibleCovers = shallowReactive(new Set<string>())
const coverObserver = typeof IntersectionObserver === 'undefined'
  ? undefined
  : new IntersectionObserver((entries) => {
      for (const { isIntersecting, target } of entries) {
        const id = target.closest<HTMLElement>('[data-project-id]')?.dataset.projectId
        if (isIntersecting && id) {
          visibleCovers.add(id)
          coverObserver?.unobserve(target)
        }
      }
    }, { rootMargin: '100px 0px' })
const vProjectCover: ObjectDirective<HTMLElement, string> = {
  mounted(element, { value }) {
    if (coverObserver)
      coverObserver.observe(element)
    else
      visibleCovers.add(value)
  },
  unmounted(element, { value }) {
    coverObserver?.unobserve(element)
    visibleCovers.delete(value)
  },
}

const filteredProjects = computed(() => {
  const normalized = query.value.trim().toLocaleLowerCase()
  const collator = new Intl.Collator(locale.value.locale, { numeric: true, sensitivity: 'base' })
  return props.controller.projects.value.filter(project => (scope.value === 'all' || recentProjectIds.value.includes(project.id))
    && (!normalized || `${project.name} ${project.registryLock.adapter} ${adapterLabel(project.registryLock.adapter)}`.toLocaleLowerCase().includes(normalized)))
    .sort((a, b) => {
      if (scope.value === 'recent' && sort.value === 'updated')
        return recentProjectIds.value.indexOf(a.id) - recentProjectIds.value.indexOf(b.id)
      if (sort.value === 'updated') {
        const difference = (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0)
        if (difference)
          return difference
      }
      return collator.compare(a.name, b.name)
    })
})

function clearSearch(): void {
  query.value = ''
  void nextTick(() => projectSearch.value?.focus())
}

function revokeProjectImage(projectId: string): void {
  const source = projectImageSources.value[projectId]
  if (source?.startsWith('blob:'))
    URL.revokeObjectURL(source)
  delete projectImageSources.value[projectId]
  delete projectImageKeys.value[projectId]
}

async function syncProjectImages(projects: readonly ProjectSummary[]): Promise<void> {
  const activeIds = new Set(projects.map(project => project.id))
  for (const projectId of Object.keys(projectImageKeys.value)) {
    if (!activeIds.has(projectId))
      revokeProjectImage(projectId)
  }
  await Promise.all(projects.filter(project => visibleCovers.has(project.id)).map(async (project) => {
    const image = project.projectImage
    const key = image?.kind === 'embedded'
      ? `${image.id}:${image.contentHash}`
      : image ? `${image.id}:${image.url}` : `preview:${project.repositoryRevision}`
    if (projectImageKeys.value[project.id] === key)
      return
    revokeProjectImage(project.id)
    projectImageKeys.value[project.id] = key
    if (!image) {
      const home = await props.readProjectHome?.(project.id).catch(() => undefined)
      if (home && projectImageKeys.value[project.id] === key)
        projectImageSources.value[project.id] = createPagePreviewDataUrl(home, { subtitle: '', emptyLabel: locale.value.t('pageManager.blankPreview', 'Blank page') })
      return
    }
    if (image.kind === 'url') {
      projectImageSources.value[project.id] = image.url
      return
    }
    const bytes = await props.controller.readEmbeddedResource({
      projectId: project.id,
      resourceId: image.id,
      contentHash: image.contentHash,
    }).catch(() => undefined)
    if (!bytes)
      return
    const source = URL.createObjectURL(new Blob([Uint8Array.from(bytes).buffer], { type: image.mediaType }))
    if (projectImageKeys.value[project.id] !== key)
      URL.revokeObjectURL(source)
    else
      projectImageSources.value[project.id] = source
  }))
}

watch([() => props.controller.projects.value, () => [...visibleCovers]], ([projects]) => {
  void syncProjectImages(projects)
}, { immediate: true })

onBeforeUnmount(() => {
  coverObserver?.disconnect()
  for (const projectId of Object.keys(projectImageKeys.value))
    revokeProjectImage(projectId)
})

function projectImageSource(project: ProjectSummary): string | undefined {
  return projectImageSources.value[project.id]
}

function formatUpdatedAt(value: string, includeTime = false): string {
  const date = new Date(value)
  return Number.isNaN(date.valueOf())
    ? value
    : new Intl.DateTimeFormat(locale.value.locale, { dateStyle: 'medium', timeStyle: includeTime ? 'short' : undefined }).format(date)
}

function adapterLabel(adapter: string): string {
  if (adapter === 'studio')
    return locale.value.locale === 'zh-CN' ? '设计项目' : 'Design project'
  if (adapter === 'element-plus')
    return 'Element Plus'
  if (adapter === 'antd-vue')
    return 'Ant Design Vue'
  return adapter
}

function rememberProject(projectId: string): void {
  recentProjectIds.value = [projectId, ...recentProjectIds.value.filter(id => id !== projectId)].slice(0, 20)
}

async function openProject(project: ProjectSummary, target?: 'pages'): Promise<void> {
  if (props.controller.busy.value || openingId.value)
    return
  openingId.value = project.id
  try {
    await props.controller.requestOpenProject(project.id)
    if (props.controller.currentProject.value?.id === project.id) {
      rememberProject(project.id)
      if (target)
        emit('open', target)
      else
        emit('open')
    }
  }
  finally {
    openingId.value = undefined
  }
}

function showRename(project: ProjectSummary): void {
  renameTarget.value = project
  renameValue.value = project.name
  renameOpen.value = true
  void nextTick(() => renameInput.value?.focus?.())
}

async function confirmRename(): Promise<void> {
  const project = renameTarget.value
  if (!project || busyReason.value || !renameValue.value.trim())
    return
  if (await props.controller.renameProject(project.id, renameValue.value))
    renameOpen.value = false
}

function showDelete(project: ProjectSummary): void {
  deleteTarget.value = project
  deleteOpen.value = true
}

async function confirmDelete(): Promise<void> {
  const project = deleteTarget.value
  if (!project || busyReason.value)
    return
  if (await props.controller.deleteProject(project.id)) {
    deleteOpen.value = false
    deleteTarget.value = undefined
  }
}

async function runAction(command: string, project: ProjectSummary): Promise<void> {
  if (busyReason.value)
    return
  if (command === 'pages') {
    await openProject(project, 'pages')
    return
  }
  if (command === 'rename') {
    showRename(project)
    return
  }
  if (command === 'duplicate') {
    if (await props.controller.duplicateProject(project.id))
      emit('open')
    return
  }
  if (command === 'export') {
    await props.controller.exportProject(project.id)
    return
  }
  if (command === 'export-source') {
    await props.controller.exportProjectSource(project.id)
    return
  }
  if (command === 'remove-image') {
    await props.controller.removeProjectImage(project.id)
    return
  }
  if (command === 'delete')
    showDelete(project)
}

function setMenuVisible(projectId: string, visible: boolean): void {
  if (visible)
    activeMenuId.value = projectId
  else if (activeMenuId.value === projectId)
    activeMenuId.value = undefined
}

function closeProjectMenus(): void {
  projectMenus.value?.forEach(menu => menu.handleClose())
}

async function uploadProjectImage(project: ProjectSummary, uploadFile: UploadFile): Promise<void> {
  const file = uploadFile.raw
  if (!file || busyReason.value)
    return
  const mediaType = file.type.toLocaleLowerCase().startsWith('image/')
    ? file.type
    : ({ jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' } as Record<string, string>)[file.name.split('.').at(-1)?.toLocaleLowerCase() ?? '']
  if (!mediaType)
    return
  await props.controller.setProjectImage(project.id, {
    name: file.name,
    fileName: file.name,
    mediaType,
    bytes: new Uint8Array(await file.arrayBuffer()),
  } satisfies ProjectImageInput)
}
</script>

<template>
  <main class="project-manager management-gallery" :data-theme="props.ui.resolvedTheme.value" :data-palette="props.ui.paletteFamily.value">
    <div class="management-gallery__content">
      <header class="project-manager__topbar management-gallery__header">
        <h1>{{ locale.t('projects.workspace', 'My projects') }}</h1>
        <div class="project-manager__commands management-gallery__actions">
          <ControlHint :label="locale.t('projects.import', 'Import JSON')">
            <ElButton native-type="button" class="project-manager__import" data-create-trigger="project-manager-import" @click="emit('create', 'json')">
              <FileJson2 :size="16" aria-hidden="true" />
              <span class="project-manager__import-label">{{ locale.t('projects.import', 'Import JSON') }}</span>
            </ElButton>
          </ControlHint>
          <ElButton native-type="button" type="primary" data-project-create data-create-trigger="project-manager-create" @click="emit('create', 'template')">
            <Plus :size="16" aria-hidden="true" />
            {{ locale.t('projects.create', 'New project') }}
          </ElButton>
        </div>
      </header>

      <div class="project-shortcuts">
        <button
          v-for="shortcut in shortcuts"
          :key="shortcut.kind"
          type="button"
          :data-start="shortcut.kind"
          :data-quick-form-create="shortcut.kind === 'form' ? '' : undefined"
          :aria-label="shortcut.title"
          @click="shortcut.open"
        >
          <span>
            <strong>{{ shortcut.title }} <ArrowUpRight :size="15" aria-hidden="true" /></strong>
            <small>{{ shortcut.hint }}</small>
          </span>
          <ProjectStartArt :kind="shortcut.kind" />
        </button>
      </div>
      <section class="project-manager__content" :aria-label="locale.t('projects.title', 'Projects')">
        <div v-if="props.controller.projects.value.length" class="project-manager__list-heading">
          <ElSegmented v-model="scope" class="project-manager__scope" :options="scopes" :aria-label="locale.t('projects.views', 'Project view')" />
          <ElInput ref="projectSearch" v-model="query" type="search" class="project-manager__search" clearable :placeholder="locale.t('projects.search', 'Search projects')" :aria-label="locale.t('projects.search', 'Search projects')">
            <template #prefix>
              <Search :size="16" aria-hidden="true" />
            </template>
          </ElInput>
          <ElSelect v-model="sort" class="project-manager__sort" :aria-label="locale.t('projects.sort', 'Sort projects')" append-to="#workbench-overlays">
            <ElOption value="updated" :label="scope === 'recent' ? locale.t('projects.sortOpened', 'Last opened') : locale.t('projects.sortUpdated', 'Last updated')" />
            <ElOption value="name" :label="locale.t('projects.sortName', 'Project name')" />
          </ElSelect>
          <p v-if="props.controller.initialized.value" class="sr-only" role="status">
            {{ hasQuery ? locale.t('projects.filteredCount', '{count} of {total} projects', { count: filteredProjects.length, total: props.controller.projects.value.length }) : locale.t('projects.listCount', '{count} projects', { count: filteredProjects.length }) }}
          </p>
        </div>

        <p v-if="!props.controller.initialized.value" class="project-manager__state" role="status">
          {{ locale.t('status.loading', 'Loading') }}
        </p>
        <div v-else-if="filteredProjects.length" class="project-manager__list management-gallery__grid" data-view="cards">
          <article v-for="project in filteredProjects" :key="project.id" class="project-row project-card management-gallery__card" :class="{ 'is-opening': openingId === project.id }" :data-project-id="project.id">
            <ControlHint class="project-card__open" :reason="busyReason">
              <button type="button" class="project-row__main project-card__main" :aria-label="project.name" :aria-busy="openingId === project.id" :disabled="!!busyReason" data-project-open @click="openProject(project)">
                <span class="project-card__identity">
                  <span v-project-cover="project.id" class="project-card__preview management-gallery__cover" :data-adapter="project.registryLock.adapter" :data-custom-cover="Boolean(project.projectImage)" aria-hidden="true">
                    <img v-if="projectImageSource(project)" :src="projectImageSource(project)" alt="" loading="lazy" decoding="async">
                    <FolderOpen v-else :size="30" />
                  </span>
                  <span class="project-card__heading">
                    <strong :title="project.name">{{ project.name }}</strong>
                  </span>
                </span>
                <span class="project-row__counts project-card__counts">
                  <span><Layers3 :size="14" aria-hidden="true" /><b>{{ project.surfaceCount }}</b> {{ project.surfaceCount === 1 ? locale.t('projects.singlePage', 'page') : locale.t('projects.surfaces', 'pages') }}</span>
                  <span v-if="project.datasetCount"><Database :size="14" aria-hidden="true" /><b>{{ project.datasetCount }}</b> {{ project.datasetCount === 1 ? locale.t('projects.singleDataset', 'dataset') : locale.t('projects.datasets', 'datasets') }}</span>
                  <span v-if="project.resourceCount"><Image :size="14" aria-hidden="true" /><b>{{ project.resourceCount }}</b> {{ project.resourceCount === 1 ? locale.t('projects.singleResource', 'resource') : locale.t('projects.resources', 'resources') }}</span>
                  <small class="project-card__adapter">{{ adapterLabel(project.registryLock.adapter) }}</small>
                </span>
                <span v-if="openingId === project.id" class="project-card__open-state" role="status">
                  <LoaderCircle :size="15" class="is-loading" aria-hidden="true" />
                  {{ locale.t('projects.opening', 'Opening…') }}
                </span>
              </button>
            </ControlHint>
            <footer class="project-card__footer">
              <time class="project-card__meta" :datetime="project.updatedAt" :title="formatUpdatedAt(project.updatedAt, true)">
                {{ locale.t('projects.updated', 'Updated {date}', { date: formatUpdatedAt(project.updatedAt) }) }}
              </time>
              <div class="project-card__actions">
                <ControlHint :reason="busyReason" :label="project.projectImage ? locale.t('projects.replaceImage', 'Replace image') : locale.t('projects.uploadImage', 'Upload image')">
                  <ElUpload
                    class="project-card__upload"
                    data-project-image-upload
                    accept="image/*"
                    :auto-upload="false"
                    :show-file-list="false"
                    :disabled="!!busyReason"
                    :on-change="(file: UploadFile) => uploadProjectImage(project, file)"
                  >
                    <span class="project-card__upload-trigger">
                      <Upload :size="16" aria-hidden="true" />
                      <span class="sr-only">{{ project.projectImage ? locale.t('projects.replaceImage', 'Replace image') : locale.t('projects.uploadImage', 'Upload image') }}</span>
                    </span>
                  </ElUpload>
                </ControlHint>
                <ControlHint :reason="busyReason" :label="activeMenuId === project.id ? undefined : locale.t('projects.moreActions', 'Project actions')">
                  <ElDropdown ref="projectMenus" trigger="click" placement="bottom-end" :disabled="!!busyReason" append-to="#workbench-overlays" @command="runAction($event, project)" @visible-change="setMenuVisible(project.id, $event)">
                    <ElButton native-type="button" text class="project-card__more" :disabled="!!busyReason" :aria-label="locale.t('projects.moreActions', 'Project actions')" @keydown.esc.stop="closeProjectMenus">
                      <MoreHorizontal :size="18" aria-hidden="true" />
                    </ElButton>
                    <template #dropdown>
                      <ElDropdownMenu class="project-card__menu">
                        <ElDropdownItem command="pages">
                          <Layers3 :size="15" aria-hidden="true" />{{ locale.t('pages.manage', 'Manage pages') }}
                        </ElDropdownItem>
                        <ElDropdownItem command="rename">
                          <Pencil :size="15" aria-hidden="true" />{{ locale.t('projects.rename', 'Rename') }}
                        </ElDropdownItem>
                        <ElDropdownItem command="duplicate">
                          <Copy :size="15" aria-hidden="true" />{{ locale.t('projects.duplicate', 'Duplicate') }}
                        </ElDropdownItem>
                        <ElDropdownItem command="export">
                          <Download :size="15" aria-hidden="true" />{{ locale.t('projects.export', 'Export project') }}
                        </ElDropdownItem>
                        <ElDropdownItem command="export-source">
                          <Code2 :size="15" aria-hidden="true" />{{ locale.t('projects.exportSource', 'Export project source') }}
                        </ElDropdownItem>
                        <ElDropdownItem v-if="project.projectImage" command="remove-image">
                          <Image :size="15" aria-hidden="true" />{{ locale.t('projects.removeImage', 'Remove image') }}
                        </ElDropdownItem>
                        <ElDropdownItem command="delete" divided class="project-card__delete">
                          <Trash2 :size="15" aria-hidden="true" />{{ locale.t('projects.delete', 'Delete') }}
                        </ElDropdownItem>
                      </ElDropdownMenu>
                    </template>
                  </ElDropdown>
                </ControlHint>
              </div>
            </footer>
          </article>
        </div>
        <div v-else-if="props.controller.projects.value.length || !$slots.starters" class="project-manager__empty">
          <div class="project-manager__empty-icon">
            <Search v-if="hasQuery" :size="26" aria-hidden="true" /><FolderOpen v-else :size="26" aria-hidden="true" />
          </div>
          <div>
            <h2>{{ hasQuery ? locale.t('projects.noResults', 'No matching projects') : scope === 'recent' ? locale.t('projects.noRecent', 'No recently opened projects') : locale.t('projects.empty', 'Create your first project') }}</h2>
            <p>{{ hasQuery ? locale.t('projects.noResultsHint', 'Try a project name or component library, or clear the search.') : scope === 'recent' ? locale.t('projects.noRecentHint', 'Open a project from All projects to find it here.') : locale.t('projects.firstRunHint', 'Create a blank project or start from a template.') }}</p>
          </div>
          <ElButton v-if="hasQuery" native-type="button" @click="clearSearch">
            {{ locale.t('projects.clearSearch', 'Clear search') }}
          </ElButton>
          <ElButton v-else-if="scope === 'recent'" native-type="button" @click="scope = 'all'">
            {{ locale.t('projects.all', 'All projects') }}
          </ElButton>
        </div>
      </section>
      <slot v-if="props.controller.initialized.value && !hasQuery && scope === 'all' && props.controller.projects.value.length < 4" name="starters" />
    </div>

    <ElDialog v-model="renameOpen" width="min(420px, calc(var(--wb-viewport-width) - 32px))" append-to="#workbench-overlays" :title="locale.t('projects.renameTitle', 'Rename project')" @opened="renameInput?.focus?.()">
      <ElInput ref="renameInput" v-model="renameValue" maxlength="160" show-word-limit :aria-label="locale.t('projects.name', 'Project name')" @keyup.enter="confirmRename" />
      <template #footer>
        <ElButton native-type="button" @click="renameOpen = false">
          {{ locale.t('action.cancel', 'Cancel') }}
        </ElButton>
        <ControlHint :reason="busyReason || (!renameValue.trim() ? locale.t('projects.nameRequired', 'Enter a project name to save.') : undefined)">
          <ElButton native-type="button" type="primary" :loading="props.controller.busy.value" :disabled="!!busyReason || !renameValue.trim()" @click="confirmRename">
            {{ locale.t('action.save', 'Save') }}
          </ElButton>
        </ControlHint>
      </template>
    </ElDialog>

    <ElDialog v-model="deleteOpen" width="min(420px, calc(var(--wb-viewport-width) - 32px))" append-to="#workbench-overlays" :title="locale.t('projects.deleteTitle', 'Delete project')">
      <p>{{ locale.t('projects.deleteConfirm', 'Delete “{name}” and its local data? This cannot be undone.', { name: deleteTarget?.name ?? '' }) }}</p>
      <template #footer>
        <ElButton native-type="button" @click="deleteOpen = false">
          {{ locale.t('action.cancel', 'Cancel') }}
        </ElButton>
        <ControlHint :reason="busyReason">
          <ElButton native-type="button" type="danger" :loading="props.controller.busy.value" :disabled="!!busyReason" @click="confirmDelete">
            {{ locale.t('projects.delete', 'Delete') }}
          </ElButton>
        </ControlHint>
      </template>
    </ElDialog>

    <ElAlert v-if="props.ui.message.value" class="project-manager__message" :title="props.ui.message.value" type="error" show-icon closable @close="props.ui.clearMessage" />
  </main>
</template>
