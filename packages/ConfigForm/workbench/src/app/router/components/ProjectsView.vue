<script setup lang="ts">
import { Unplug } from '@lucide/vue'
import { nextTick, ref, useTemplateRef } from 'vue'
import { useRouter } from 'vue-router'
import { ProjectManager } from '../../../features/projects'
import { useOptionalWorkspaceStorage } from '../../../storage'
import { ProjectCreationWorkspace, TemplateCreationWorkspace } from '../../components'
import { useCreationReturnFocus, useWorkbenchController, useWorkbenchUiStore } from '../../composables'
import { pageDesignPath, projectCreatePath, projectPagesPath, templatesPath } from '../../navigation'
import ManagementShell from './ManagementShell.vue'
import { ProjectStarters } from './ProjectsView/components'

const controller = useWorkbenchController()
const storage = useOptionalWorkspaceStorage()
const ui = useWorkbenchUiStore()
const router = useRouter()
const projectCreationOpen = ref(false)
const quickCreationOpen = ref(false)
const projectCreation = useTemplateRef<{ focusName?: () => void }>('projectCreation')

useCreationReturnFocus()

function createForm(): void {
  ui.clearMessage()
  quickCreationOpen.value = true
}

function createProject(mode: 'json' | 'template'): void {
  if (mode === 'template') {
    ui.clearMessage()
    projectCreationOpen.value = true
    return
  }
  ui.setCreationOrigin({
    focusKey: 'project-manager-import',
    path: router.currentRoute.value.fullPath,
  })
  void router.push(projectCreatePath(mode))
}

async function openCreatedProject(): Promise<void> {
  projectCreationOpen.value = false
  await nextTick()
  const projectId = controller.currentProject.value?.id
  const surfaceId = controller.currentSurfaceId.value
  if (projectId) {
    await router.push(controller.currentProject.value?.registryLock.adapter === 'studio' && surfaceId
      ? pageDesignPath(projectId, surfaceId)
      : projectPagesPath(projectId))
  }
}

async function openCreatedForm(): Promise<void> {
  quickCreationOpen.value = false
  const projectId = controller.currentProject.value?.id
  const surfaceId = controller.currentSurfaceId.value
  if (projectId)
    await router.push(surfaceId ? pageDesignPath(projectId, surfaceId) : projectPagesPath(projectId))
}

function closeProjectCreation(done: () => void): void {
  if (controller.busy.value)
    return
  done()
}

function openCurrentProject(target?: 'pages'): void {
  const projectId = controller.currentProject.value?.id
  if (!projectId)
    return
  const surfaceId = controller.currentSurfaceId.value
  void router.push(surfaceId && target !== 'pages' ? pageDesignPath(projectId, surfaceId) : projectPagesPath(projectId))
}
</script>

<template>
  <ManagementShell
    :palette="ui.paletteFamily.value"
    :theme="ui.resolvedTheme.value"
  >
    <main v-if="storage && controller.initialized.value && controller.storageInfo && !controller.storageInfo.value.connected" class="project-manager management-gallery" data-storage-disconnected>
      <div class="management-gallery__content">
        <header class="management-gallery__header mb-4">
          <h1>{{ controller.workbenchLocale.value.t('projects.title', 'Projects') }}</h1>
        </header>
        <section class="project-manager__empty project-offline" role="alert">
          <div class="project-manager__empty-icon">
            <Unplug :size="24" aria-hidden="true" />
          </div>
          <div>
            <h2>{{ ui.localeId.value === 'zh-CN' ? '工作区已断开' : 'Workspace disconnected' }}</h2>
            <p v-if="controller.storageInfo.value.mode === 'database'">
              {{ ui.localeId.value === 'zh-CN' ? '暂时无法读取项目，仍在使用原来的数据库。请检查服务是否已启动，或更新连接地址。' : 'Projects are unavailable. Check the database service and address. Your storage selection has not changed.' }}
            </p>
            <p v-else>
              {{ ui.localeId.value === 'zh-CN' ? '暂时无法读取本地项目。请检查浏览器存储权限和剩余空间。' : 'Local projects are unavailable. Check browser storage permissions and space.' }}
            </p>
          </div>
          <ElButton type="primary" @click="storage.settingsOpen.value = true">
            {{ ui.localeId.value === 'zh-CN' ? '检查存储连接' : 'Check storage connection' }}
          </ElButton>
        </section>
      </div>
    </main>
    <ProjectManager
      v-else
      :controller="controller"
      :ui="ui"
      :read-project-home="controller.readProjectHome"
      @create="createProject"
      @quick-create="createForm"
      @assistant="router.push('/assistant/new')"
      @browse-templates="router.push(templatesPath())"
      @open="openCurrentProject"
    >
      <template #starters>
        <ProjectStarters />
      </template>
    </ProjectManager>
    <ElDialog
      v-model="quickCreationOpen"
      class="page-creation-dialog quick-form-dialog"
      width="min(1180px, calc(var(--wb-viewport-width) - 2rem))"
      top="1rem"
      append-to="#workbench-overlays"
      destroy-on-close
      :close-on-click-modal="false"
      :close-on-press-escape="!controller.busy.value"
      :show-close="!controller.busy.value"
      :before-close="closeProjectCreation"
      :title="controller.workbenchLocale.value.t('projects.quickForm', 'Create a form')"
    >
      <TemplateCreationWorkspace
        :can-close="true"
        :locale="controller.localeOptions.value"
        initial-mode="template"
        target="project"
        quick-start
        @close="quickCreationOpen = false"
        @created="openCreatedForm"
        @toggle-locale="ui.toggleLocale"
      />
    </ElDialog>
    <ElDialog
      v-model="projectCreationOpen"
      class="project-creation-dialog"
      width="min(520px, calc(var(--wb-viewport-width) - 2rem))"
      align-center
      append-to="#workbench-overlays"
      destroy-on-close
      :close-on-click-modal="false"
      :close-on-press-escape="!controller.busy.value"
      :show-close="!controller.busy.value"
      :before-close="closeProjectCreation"
      :title="controller.workbenchLocale.value.t('projectCreate.title', 'Create project')"
      @opened="projectCreation?.focusName?.()"
    >
      <ProjectCreationWorkspace
        ref="projectCreation"
        :can-close="true"
        :embedded="true"
        :locale="controller.localeOptions.value"
        @close="projectCreationOpen = false"
        @created="openCreatedProject"
        @toggle-locale="ui.toggleLocale"
      />
    </ElDialog>
  </ManagementShell>
</template>

<style scoped>
@reference "../../../styles/tailwind.css";

.project-offline {
  @apply p-4;
  min-height: clamp(300px, 56dvh, 520px);
  text-align: center;
}

.project-offline .project-manager__empty-icon {
  color: var(--wb-warning);
  border: 0;
  background: color-mix(in srgb, var(--wb-warning) 9%, var(--wb-surface));
  border-radius: 14px;
}

.project-offline p {
  max-width: 26em;
  @apply mx-auto;
  line-height: 1.7;
  text-wrap: balance;
}
</style>
