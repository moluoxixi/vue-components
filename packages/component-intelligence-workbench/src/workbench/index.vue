<script setup lang="ts">
import { ChevronDown, Download, Ellipsis, FolderOpen, Moon, Plug, Plus, Search, Settings2, Sparkles, Sun } from '@lucide/vue'
import { ElDialog, ElDropdown, ElDropdownItem, ElDropdownMenu } from 'element-plus'
import { computed, defineAsyncComponent, onMounted, onUnmounted, provide, ref, useTemplateRef, watch } from 'vue'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'
import ProjectPicker from './components/ProjectPicker.vue'
import ScanActions from './components/ScanActions.vue'
import StatusPane from './components/StatusPane.vue'
import { createWorkbench, WorkbenchKey } from './composables/workbench'
import 'element-plus/es/components/dialog/style/css'
import 'element-plus/es/components/dropdown/style/css'
import './styles/workbench.css'

const AssistantPanel = defineAsyncComponent(() => import('./components/AssistantPanel.vue'))
const ComponentSearch = defineAsyncComponent(() => import('./components/ComponentSearch.vue'))
const ExportDialog = defineAsyncComponent(() => import('./components/ExportDialog.vue'))
const state = createWorkbench()
provide(WorkbenchKey, state)
const router = useRouter()
const route = useRoute()
const { indexed, overview, project, projects, assistant, assistantLayout, openAssistant } = state
const moreMenu = useTemplateRef<InstanceType<typeof ElDropdown>>('moreMenu')
const moreButton = useTemplateRef<HTMLButtonElement>('moreButton')
const projectPickerOpen = ref(false)
const exportOpen = ref(false)
const opened = ref(false)
let minimizedProject: string | undefined
const searchOpen = ref(false)
const searchMounted = ref(false)
const searchShortcut = /^Mac|iPhone|iPad/.test(navigator.platform) ? '⌘ K' : 'Ctrl K'
const theme = ref(localStorage.getItem('ci.theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'))
const themeLabel = computed(() => theme.value === 'dark' ? '切换浅色主题' : '切换深色主题')
const records = computed(() => projects.value.value?.projects ?? [])
const registration = computed(() => records.value.find(item => item.id === project.value))
const documentProject = computed(() => {
  const saved = localStorage.getItem('ci.project')
  return registration.value ?? records.value.find(item => item.id === saved) ?? records.value[0]
})
const componentHome = computed(() => documentProject.value ? { name: 'overview', params: { project: documentProject.value.id } } : { name: 'home' })
const projectName = computed(() => indexed.value ? overview.value.value?.info?.project.name : documentProject.value?.name)
const componentDetails = computed(() => route.name === 'components')
const requiresIndex = computed(() => ['components', 'types', 'examples', 'relations'].includes(String(route.name)))
const onComponents = computed(() => requiresIndex.value || route.name === 'overview' || route.name === 'scan')
const assistantHint = computed(() => indexed.value ? undefined : '选择项目并完成首次扫描后，即可打开 AI 助手。')
const assistantPage = computed(() => assistant.value && assistantLayout.value === 'page')
const pageTitle = computed(() => componentDetails.value ? state.context.value.label : route.name === 'overview' ? projectName.value : undefined)
watch(pageTitle, (title) => {
  document.title = title ? `${title} · Component Intelligence` : 'Component Intelligence'
})
watch(theme, (value) => {
  document.documentElement.dataset.theme = value
  document.documentElement.classList.toggle('dark', value === 'dark')
  localStorage.setItem('ci.theme', value)
}, { immediate: true })
watch(assistant, (value) => {
  if (value) {
    opened.value = true
    minimizedProject = undefined
  }
})
watch(() => route.fullPath, () => {
  if (!route.params.component && !route.params.type && !route.params.asset)
    state.context.value = {}
})
watch([() => route.path, componentDetails], ([, details], previous) => {
  if (details || previous?.[1] || assistantPage.value) {
    assistantLayout.value = 'bottom'
    assistant.value = details && minimizedProject !== project.value
  }
}, { immediate: true })
watch([documentProject, () => route.name], ([entry, routeName]) => {
  if (routeName === 'home' && entry)
    void router.replace({ name: 'overview', params: { project: entry.id } })
}, { immediate: true })
watch(project, () => {
  searchOpen.value = false
  exportOpen.value = false
})
watch(registration, (entry) => {
  if (entry)
    localStorage.setItem('ci.project', entry.id)
}, { immediate: true })

function switchProject(id: string) {
  projectPickerOpen.value = false
  if (id !== project.value)
    void router.push({ name: 'overview', params: { project: id } })
}

function openSearch() {
  projectPickerOpen.value = false
  searchMounted.value = true
  searchOpen.value = true
}

function closeMoreMenu() {
  moreMenu.value?.handleClose()
  moreButton.value?.focus()
}

function runMoreAction(action: 'switch' | 'assistant' | 'settings' | 'model') {
  if (action === 'switch') {
    projectPickerOpen.value = true
    return
  }
  if (action === 'assistant') {
    if (indexed.value)
      openAssistant()
    return
  }
  const page = registration.value ? { name: 'settings', params: { project: project.value } } : { name: 'projects' }
  void router.push({ ...page, hash: action === 'model' ? '#ai-model' : '' })
}

function handleSearchShortcut(event: KeyboardEvent) {
  if (event.defaultPrevented || event.isComposing || event.repeat || !(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k')
    return
  event.preventDefault()
  openSearch()
}

onMounted(() => window.addEventListener('keydown', handleSearchShortcut))
onUnmounted(() => window.removeEventListener('keydown', handleSearchShortcut))
</script>

<template>
  <a class="skip-link" href="#content">跳到当前内容</a>
  <div class="workbench" :class="{ 'reading-page': componentDetails }">
    <header class="topbar">
      <div class="topbar-inner">
        <div class="topbar-start">
          <RouterLink class="brand" :to="componentHome" aria-label="Component Intelligence 首页" title="Component Intelligence">
            <img class="brand-icon" src="./styles/component-mark.svg" alt="" width="34" height="36">
            <span class="brand-name">Component Intelligence</span>
          </RouterLink>
          <button v-if="registration && records.length > 1" type="button" class="icon-button top-project" aria-label="切换项目" :title="`当前项目为 ${projectName}，点击切换项目`" aria-haspopup="dialog" @click="projectPickerOpen = true">
            <span>{{ projectName }}</span><ChevronDown :size="14" aria-hidden="true" />
          </button>
        </div>
        <div class="top-actions">
          <button v-if="documentProject" type="button" class="button top-search" aria-label="搜索组件" aria-haspopup="dialog" aria-keyshortcuts="Control+K Meta+K" title="搜索组件" @click="openSearch">
            <Search :size="16" aria-hidden="true" /><span>搜索组件</span><kbd aria-hidden="true">{{ searchShortcut }}</kbd>
          </button>
          <nav v-if="documentProject" class="doc-navigation" aria-label="主导航">
            <RouterLink :to="componentHome" :aria-current="onComponents ? 'page' : undefined">
              组件
            </RouterLink>
            <RouterLink :to="{ name: 'assets', params: { project: documentProject.id, asset: '' } }" :aria-current="route.name === 'assets' ? 'page' : undefined">
              示例
            </RouterLink>
          </nav>
          <span v-if="registration" class="control-wrap" :title="indexed ? undefined : '扫描项目后可以导出组件。'">
            <button type="button" class="button document-export" :disabled="!indexed" aria-label="导出" aria-haspopup="dialog" @click="exportOpen = true">
              <Download :size="15" aria-hidden="true" /> <span>导出</span>
            </button>
          </span>
          <button type="button" class="icon-button topbar-icon" :title="themeLabel" :aria-label="themeLabel" @click="theme = theme === 'dark' ? 'light' : 'dark'">
            <Sun v-if="theme === 'dark'" :size="18" aria-hidden="true" /><Moon v-else :size="18" aria-hidden="true" />
          </button>
          <ElDropdown ref="moreMenu" trigger="click" placement="bottom-end" popper-class="ci-more-menu" :show-arrow="false" :show-timeout="0" :hide-timeout="0" @command="runMoreAction">
            <button ref="moreButton" type="button" class="icon-button topbar-icon" aria-label="更多操作" title="更多操作" @keydown.esc="closeMoreMenu">
              <Ellipsis :size="20" aria-hidden="true" />
            </button>
            <template #dropdown>
              <ElDropdownMenu @keydown.esc.stop.prevent="closeMoreMenu">
                <ElDropdownItem command="switch">
                  <FolderOpen :size="16" aria-hidden="true" /> 切换项目
                </ElDropdownItem>
                <ElDropdownItem command="assistant" :disabled="!indexed" :title="assistantHint">
                  <Sparkles :size="16" aria-hidden="true" /> AI 助手
                </ElDropdownItem>
                <ElDropdownItem command="settings">
                  <Settings2 :size="16" aria-hidden="true" /> 项目配置
                </ElDropdownItem>
                <ElDropdownItem command="model">
                  <Plug :size="16" aria-hidden="true" /> 模型接入
                </ElDropdownItem>
              </ElDropdownMenu>
            </template>
          </ElDropdown>
        </div>
      </div>
    </header>
    <main id="content" class="main-content" tabindex="-1" :inert="assistantPage">
      <StatusPane v-if="projects.loading.value && !projects.value.value" title="正在连接本地服务" busy />
      <StatusPane v-else-if="projects.error.value" title="无法读取项目" :message="projects.error.value" error>
        <button type="button" class="button" @click="projects.refresh">
          重试
        </button>
      </StatusPane>
      <StatusPane v-else-if="project && !registration" title="项目未登记" message="从项目列表选择项目，或登记一个工作区内的目录。" error>
        <RouterLink class="button" :to="{ name: 'projects' }">
          项目列表
        </RouterLink>
      </StatusPane>
      <StatusPane v-else-if="project && overview.error.value" title="无法读取当前项目" :message="overview.error.value" error>
        <button type="button" class="button" @click="overview.refresh">
          重试
        </button>
      </StatusPane>
      <StatusPane v-else-if="requiresIndex && !indexed && overview.loading.value" title="正在读取组件信息" busy />
      <StatusPane v-else-if="requiresIndex && !indexed" title="先扫描这个项目" message="完成首次扫描后即可浏览组件、类型、示例和关系。">
        <ScanActions />
      </StatusPane>
      <RouterView v-else :key="project" />
    </main>
    <ElDialog v-model="projectPickerOpen" class="ci-project-dialog" title="切换项目" width="min(380px, calc(100vw - 28px))" append-to-body>
      <ProjectPicker :current="documentProject?.id ?? ''" :items="records" :loading="projects.loading.value" @select="switchProject" />
      <template #footer>
        <RouterLink class="subtle project-add" :to="{ name: 'projects' }" @click="projectPickerOpen = false">
          <Plus :size="15" aria-hidden="true" /> 添加项目
        </RouterLink>
      </template>
    </ElDialog>
    <ExportDialog v-if="exportOpen" v-model="exportOpen" />
    <ComponentSearch v-if="searchMounted" v-model="searchOpen" :project-name="projectName" />
    <AssistantPanel v-if="opened && indexed" :key="project" @minimize-component="minimizedProject = project" />
  </div>
</template>
