<script setup lang="ts">
import type { ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import { ArrowLeft, BookOpen, Sparkles } from '@lucide/vue'
import { computed, watchEffect } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { exampleKinds, sourceLabel } from '../services/api'
import CodeBlock from './CodeBlock.vue'
import Evidence from './Evidence.vue'
import StatusPane from './StatusPane.vue'

const route = useRoute()
const { project, query, revision, context, openAssistant } = useWorkbench()
const component = computed(() => String(route.params.component ?? ''))
const current = computed(() => String(route.params.example ?? ''))
const details = useResource((signal) => {
  void revision.value
  return query<ReturnType<ComponentKnowledge['getExample']>>(`example/${encodeURIComponent(component.value)}/${encodeURIComponent(current.value)}`, signal)
})
const item = computed(() => details.value.value?.example.id === current.value ? details.value.value.example : undefined)
const filename = computed(() => item.value?.source.path.split('/').at(-1))
const inContext = computed(() => ({ component: component.value, label: filename.value, example: { component: component.value, id: current.value } }))
watchEffect(() => {
  context.value = inContext.value
})
</script>

<template>
  <RouterLink class="back-link" :to="{ name: 'relations', params: { project }, query: { root: `c:${component}`, kind: 'usage' } }">
    <ArrowLeft :size="16" /> 返回关系图谱
  </RouterLink>
  <header class="page-head">
    <div>
      <div class="eyebrow">
        <BookOpen :size="16" /> 项目源码
      </div>
      <h1>{{ filename ?? '用法记录' }}</h1>
    </div>
    <button v-if="item" type="button" class="button assistant-button" @click="openAssistant(inContext)">
      <Sparkles :size="16" /> 询问示例
    </button>
  </header>
  <StatusPane v-if="details.error.value" title="无法读取源码示例" :message="details.error.value" error />
  <StatusPane v-else-if="!item && details.loading.value" title="正在读取源码示例" busy />
  <template v-else-if="item">
    <div class="panel facts">
      <div><span>示例来源</span><span class="pill success">{{ exampleKinds[item.kind] }}</span></div><div>
        <span>绑定组件</span><RouterLink :to="{ name: 'components', params: { project, component } }">
          <code>{{ item.binding }}</code>
        </RouterLink>
      </div><div><span>示例导入路径</span><code>{{ item.importPath ?? '—' }}</code></div>
    </div>
    <div class="detail-grid">
      <section class="panel section">
        <h2>实际使用代码</h2><CodeBlock :code="item.code" :label="sourceLabel(item.source)" :first-line="item.source.start.line" /><Evidence :source="item.source" label="上下文源码" />
      </section>
      <aside class="panel section">
        <h2>使用关系</h2>
        <div v-for="section in ['props', 'events', 'slots'] as const" :key="section" class="definition-row">
          <h3>{{ section }} · {{ item[section].length }}</h3><div v-for="usage in item[section]" :key="usage.name + usage.source.start.offset">
            <code>{{ usage.name }}</code><span v-if="usage.expression"> · <code>{{ usage.expression }}</code></span><Evidence :source="usage.source" />
          </div>
        </div>
        <h3>一起使用的组件</h3><div class="chips">
          <RouterLink v-for="id in item.composedWith" :key="id" class="chip" :to="{ name: 'components', params: { project, component: id } }">
            {{ id }}
          </RouterLink><span v-if="!item.composedWith.length" class="muted">无组合证据</span>
        </div>
      </aside>
    </div>
  </template>
</template>
