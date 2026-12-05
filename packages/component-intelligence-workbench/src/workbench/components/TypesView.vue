<script setup lang="ts">
import type { ComponentKnowledge } from '@moluoxixi/ai-doc-assistant'
import { ArrowLeft, Braces, Sparkles } from '@lucide/vue'
import { computed, watchEffect } from 'vue'
import { RouterLink, useRoute } from 'vue-router'
import { useResource } from '../composables/resource'
import { useWorkbench } from '../composables/workbench'
import { sourceLabel } from '../services/api'
import CodeBlock from './CodeBlock.vue'
import Evidence from './Evidence.vue'
import StatusPane from './StatusPane.vue'
import TypeExpression from './TypeExpression.vue'

const route = useRoute()
const { project, query, revision, openAssistant, context } = useWorkbench()
const current = computed(() => String(route.params.type ?? ''))
const details = useResource((signal) => {
  void revision.value
  return query<ReturnType<ComponentKnowledge['getTypeDefinition']>>(`type/${encodeURIComponent(current.value)}`, signal)
})
const type = computed(() => details.value.value?.type.id === current.value ? details.value.value.type : undefined)
const origin = computed(() => typeof route.query.component === 'string' ? route.query.component : undefined)
watchEffect(() => {
  context.value = { type: current.value, label: type.value?.name, component: origin.value }
})
</script>

<template>
  <RouterLink v-if="origin" class="back-link" :to="{ name: 'relations', params: { project }, query: { root: `c:${origin}`, kind: 'type' } }">
    <ArrowLeft :size="16" /> 返回关系图谱
  </RouterLink>
  <RouterLink v-else class="back-link" :to="{ name: 'overview', params: { project } }">
    <ArrowLeft :size="16" /> 组件概览
  </RouterLink>
  <header class="page-head">
    <div>
      <div class="eyebrow">
        <Braces :size="16" /> 类型定义
      </div>
      <h1>{{ type?.name ?? '类型详情' }}</h1>
      <p v-if="type?.description">
        {{ type.description }}
      </p>
    </div>
    <button v-if="type" type="button" class="button assistant-button" @click="openAssistant({ type: type.id, label: type.name })">
      <Sparkles :size="16" /> 询问类型
    </button>
  </header>
  <StatusPane v-if="details.error.value" title="无法读取类型" :message="details.error.value" error />
  <StatusPane v-else-if="!type && details.loading.value" title="正在读取类型定义" busy />
  <template v-else-if="type && details.value.value">
    <div class="panel facts">
      <div><span>声明</span><code>{{ type.kind }}</code></div><div><span>定义位置</span><Evidence :source="type.source" /></div><div><span>直接使用</span><strong>{{ details.value.value.referencedBy.components.length }} 个组件</strong></div>
    </div>
    <div class="detail-grid">
      <section class="panel section">
        <h2>类型结构</h2>
        <div v-for="parameter in type.typeParameters" :key="parameter.name" class="type-parameter">
          <strong><code>{{ parameter.name }}</code></strong><span v-if="parameter.constraint">extends</span><TypeExpression v-if="parameter.constraint" :type="parameter.constraint" /><span v-if="parameter.default">默认</span><TypeExpression v-if="parameter.default" :type="parameter.default" />
        </div>
        <div v-for="(parent, index) in type.extends" :key="index" class="definition-row">
          <strong>继承</strong><TypeExpression :type="parent" open />
        </div>
        <dl v-if="type.fields.length" class="type-fields">
          <div v-for="field in type.fields" :key="field.name">
            <dt><code>{{ field.name }}{{ field.optional ? '?' : '' }}</code></dt><dd>
              <TypeExpression :type="field.type" /><p v-if="field.description">
                {{ field.description }}
              </p><Evidence :source="field.source" />
            </dd>
          </div>
        </dl>
        <CodeBlock :code="type.raw" :label="sourceLabel(type.source)" />
      </section>
      <aside class="panel section">
        <h2>引用与使用</h2>
        <h3>引用的类型</h3>
        <div class="chips">
          <template v-for="reference in type.references" :key="reference.id ?? reference.name">
            <RouterLink v-if="reference.id" class="chip type-chip" :to="{ name: 'types', params: { project, type: reference.id }, query: { component: origin } }">
              {{ reference.name }}
            </RouterLink><span v-else class="chip">{{ reference.name }} · {{ reference.kind === 'external' ? '外部' : '未解析' }}</span>
          </template>
        </div>
        <h3>引用此定义的类型</h3>
        <p v-if="!details.value.value.referencedBy.types.length" class="empty-line">
          没有直接类型引用
        </p>
        <ul v-else class="line-list">
          <li v-for="id in details.value.value.referencedBy.types" :key="id">
            <RouterLink :to="{ name: 'types', params: { project, type: id }, query: { component: origin } }">
              <code>{{ id }}</code>
            </RouterLink>
          </li>
        </ul>
        <h3>使用此定义的组件</h3>
        <p v-if="!details.value.value.referencedBy.components.length" class="empty-line">
          没有直接组件引用
        </p>
        <ul v-else class="line-list">
          <li v-for="id in details.value.value.referencedBy.components" :key="id">
            <RouterLink :to="{ name: 'components', params: { project, component: id } }">
              <code>{{ id }}</code>
            </RouterLink>
          </li>
        </ul>
      </aside>
    </div>
  </template>
</template>
