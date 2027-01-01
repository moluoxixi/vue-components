<script setup lang="ts">
import { ConfigForm, useForm } from '@moluoxixi/config-form'
import { ref } from 'vue'
import { createRekaUiPlugin, RekaCombobox, RekaNumberField, RekaPinInput, RekaRadioGroup, RekaSelect, RekaTagsInput } from '../index'
import { options } from './fixture'

const props = defineProps<{ manual: boolean, named: boolean }>()
const failures = ref(0)
const saves = ref(0)
const runtime = { plugins: [createRekaUiPlugin()] }
const controls = { RekaRadioGroup, RekaSelect, RekaCombobox, RekaNumberField, RekaTagsInput, RekaPinInput }
const fields = Object.keys(controls).map((key) => {
  const component = key as keyof typeof controls
  return {
    id: component,
    field: component,
    component,
    required: true,
    requiredMessage: 'Fill this field',
    props: {
      'name': props.named ? component : undefined,
      'aria-label': component,
      ...(['RekaSelect', 'RekaCombobox', 'RekaRadioGroup'].includes(component) ? { options } : {}),
    },
  }
})
const form = useForm({
  initialValues: { RekaRadioGroup: null, RekaSelect: null, RekaCombobox: null, RekaNumberField: null, RekaTagsInput: [], RekaPinInput: [] },
  fields,
  onError() { failures.value++ },
  onSubmit() { saves.value++ },
})
const bindings = props.manual ? fields.map(field => ({ ...field, binding: form.bindField(field.field) })) : []
const submit = form.handleSubmit()
</script>

<template>
  <form v-if="props.manual" @submit="submit">
    <component
      :is="controls[entry.component]"
      v-for="entry in bindings"
      :key="entry.id"
      v-bind="{ ...entry.props, ...entry.binding.value }"
    />
    <button type="submit">
      Save
    </button>
  </form>
  <ConfigForm v-else :form="form" :runtime="runtime">
    <button type="submit">
      Save
    </button>
  </ConfigForm>
  <button type="button" @click="submit()">
    Direct
  </button>
  <output id="result">{{ JSON.stringify({ failures, saves, touched: form.meta.value.touched, errors: form.errors.value }) }}</output>
</template>
