<script setup lang="ts">
import type { ScanPreflight } from '../../shared'
import { computed } from 'vue'

const props = defineProps<{ check?: ScanPreflight, compact?: boolean }>()
const warning = computed(() => (props.check?.unresolvedVue ?? 0) > 0 || props.check?.vue === 'outside' || props.check?.typescript === 'outside')
const dependencyStatus = { found: '已找到', missing: '常规位置未找到', outside: '链接指向工作区外', unknown: '无法确认' }
</script>

<template>
  <details v-if="props.check" class="preflight" :class="{ caution: warning }" :open="!props.compact || warning || props.check.vue !== 'found'">
    <summary>扫描范围检查 · {{ props.check.directory }}</summary>
    <p>工作区 <code>{{ props.check.root }}</code> · 扫描目录 <code>{{ props.check.directory }}</code></p>
    <p v-if="props.check.workspace?.kind === 'packages'">
      找到 <code>{{ props.check.workspace.path }}/</code> 目录，项目可能采用多包结构。
    </p>
    <p v-else-if="props.check.workspace?.kind === 'workspaces'">
      在 <code>{{ props.check.workspace.path }}</code> 中找到多包工作区配置 <code>workspaces</code>。
    </p>
    <p v-else-if="props.check.workspace">
      已找到多包工作区配置 <code>{{ props.check.workspace.path }}</code>。
    </p>
    <p v-else>
      在授权范围内未发现常见的多包工作区标识。
    </p>
    <p>Vue {{ dependencyStatus[props.check.vue] }} · 项目 TypeScript {{ dependencyStatus[props.check.typescript] }}</p>
    <p>
      <template v-if="props.check.configurations.length">
        最近的配置文件 <code>{{ props.check.configurations.join('、') }}</code>。
      </template>
      <template v-else>
        沿项目目录向上未找到常见的 tsconfig 或 jsconfig 文件。
      </template>
      子包依赖、路径别名和继承配置以实际扫描结果为准。
    </p>
    <strong v-if="props.check.unresolvedVue">上次扫描有 {{ props.check.unresolvedVue }} 处无法解析 Vue 类型，组件属性和事件可能不完整。</strong>
    <p v-if="props.check.vue === 'outside' || props.check.typescript === 'outside'">
      当前授权范围无法读取工作区外的依赖。请确认仓库可信，再从包含共享依赖的仓库根目录启动服务。
    </p>
    <p v-else-if="props.check.vue === 'missing'">
      请确认项目已安装 Vue 依赖。
    </p>
    <p v-else-if="props.check.vue === 'unknown' || props.check.typescript === 'unknown'">
      请核对依赖目录的读取权限和符号链接。
    </p>
    <p v-if="props.check.typescript === 'missing'">
      未发现项目安装的 TypeScript，仍可使用工作台内置的分析器。
    </p>
    <p v-if="warning || props.check.vue === 'missing'">
      如果依赖装在仓库根目录，请从该目录启动工作台，用 <code>--project</code> 指定组件子目录。调整后请执行全量扫描。
    </p>
    <p v-if="props.check.automaticExcludes.length">
      自动排除示例和缓存 <code>{{ props.check.automaticExcludes.join('、') }}</code>
    </p>
  </details>
</template>

<style scoped>
.preflight summary { color: var(--text); font-weight: 600; }
.preflight p, .preflight strong { display: block; margin-top: 6px; }
.preflight {
  margin-bottom: 16px;
  padding: 12px 14px;
  border-radius: 8px;
  background: var(--editor);
  color: var(--muted);
  font-size: 13px;
  overflow-wrap: anywhere;
}
.caution {
  color: var(--amber);
  background: var(--amber-bg);
}
</style>
