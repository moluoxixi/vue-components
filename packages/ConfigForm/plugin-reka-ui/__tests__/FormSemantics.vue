<script setup lang="ts">
import { ConfigForm, useForm } from '@moluoxixi/config-form'
import { ref } from 'vue'
import { createRekaUiPlugin, RekaCheckbox, RekaSwitch } from '../index'
import { options } from './fixture'

const props = defineProps<{ manual: boolean, named: boolean, native?: boolean, override: string | null }>()
const saved = ref<unknown[]>([])
const runtime = { plugins: [createRekaUiPlugin()] }
const names = props.override === 'label'
  ? { 'aria-label': '自定义' }
  : props.override === 'reference' ? { 'aria-labelledby': 'custom-label' } : {}

const form = useForm({
  initialValues: { accepted: false, enabled: false, mixed: 'indeterminate' as const, kind: 0, price: [5, 10], pin: [] as string[] },
  fields: [
    { id: 'accepted', field: 'accepted', component: 'RekaCheckbox', label: '确认', required: true, props: { name: props.named ? 'accepted' : undefined } },
    { id: 'enabled', field: 'enabled', component: 'RekaSwitch', label: '启用', required: true, props: { name: props.named ? 'enabled' : undefined } },
    { id: 'mixed', field: 'mixed', component: 'RekaCheckbox', label: '混合', required: true, props: { name: props.named ? 'mixed' : undefined } },
    { id: 'kind', field: 'kind', component: 'RekaRadioGroup', label: '类型', props: { ...names, options } },
    { id: 'price', field: 'price', component: 'RekaSlider', label: '价格', help: '选择区间', props: { ...names, id: 'custom' } },
    { id: 'pin', field: 'pin', component: 'RekaPinInput', label: '验证码', props: { ...names, length: 4 } },
  ],
  onSubmit(values) {
    saved.value.push([values.accepted, values.enabled, values.mixed])
  },
})
const [accepted, acceptedAttrs] = form.defineField('accepted')
const enabled = form.bindField('enabled')
const mixed = form.bindField('mixed')
const submit = form.handleSubmit()
</script>

<template>
  <span id="custom-label">外部名称</span>
  <form v-if="props.manual" @submit="submit">
    <RekaCheckbox v-model="accepted" v-bind="acceptedAttrs" :required="props.native" :name="props.named ? 'accepted' : undefined">
      确认
    </RekaCheckbox>
    <RekaSwitch v-bind="enabled" :required="props.native" :name="props.named ? 'enabled' : undefined">
      启用
    </RekaSwitch>
    <RekaCheckbox v-bind="mixed" :name="props.named ? 'mixed' : undefined">
      混合
    </RekaCheckbox>
    <button type="submit">
      保存
    </button>
  </form>
  <ConfigForm v-else :form="form" :runtime="runtime">
    <button type="submit">
      保存
    </button>
  </ConfigForm>
  <output id="saved">{{ JSON.stringify(saved) }}</output>
</template>
