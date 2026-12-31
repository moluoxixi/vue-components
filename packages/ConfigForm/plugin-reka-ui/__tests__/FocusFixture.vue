<script setup lang="ts">
import type { FormValues } from './fixture'
import { ConfigForm, useForm } from '@moluoxixi/config-form'
import { reactive, ref } from 'vue'
import { createRekaUiPlugin } from '../index'
import { options } from './fixture'
import ManualFields from './ManualFields.vue'

const props = defineProps<{ manual?: boolean, trigger?: 'change' | 'blur' }>()
const runtime = { plugins: [createRekaUiPlugin()] }
const mounted = ref(true)
const locked = ref(false)
const hidden = ref(false)
const calls = reactive<Record<string, unknown[]>>({})
const writes = reactive<Record<string, number>>({})

function rules(field: keyof FormValues) {
  return {
    validateOn: props.trigger ?? 'blur',
    validator(value: unknown) {
      const log = calls[field] ??= []
      log.push(value)
      return value === null ? 'Choose an option' : undefined
    },
  }
}

function node(field: keyof FormValues, component: string, attrs: Record<string, unknown> = {}) {
  return { id: field, component, field, ...rules(field), props: { 'aria-label': field, ...attrs } }
}

const form = useForm<FormValues>({
  initialValues: {
    city: null,
    search: null,
    many: [],
    lookup: [],
    radio: 0,
    check: 'indeterminate',
    enabled: false,
    count: 2,
    range: [20, 80],
    tags: ['blue'],
    pin: [],
  },
  fields: props.manual
    ? []
    : [
        node('city', 'RekaSelect', { options, placeholder: 'Choose' }),
        node('search', 'RekaCombobox', { options }),
        node('many', 'RekaSelect', { options, multiple: true }),
        node('lookup', 'RekaCombobox', { options, multiple: true }),
        node('radio', 'RekaRadioGroup', { options }),
        node('check', 'RekaCheckbox'),
        node('enabled', 'RekaSwitch'),
        node('count', 'RekaNumberField', { min: 0, max: 20 }),
        node('range', 'RekaSlider'),
        node('tags', 'RekaTagsInput'),
        node('pin', 'RekaPinInput', { length: 4 }),
      ],
  reactionProjection: () => ({
    states: {
      city: { disabled: locked.value, visible: !hidden.value },
      search: { disabled: locked.value, visible: !hidden.value },
    },
  }),
  onFieldChange({ field }) {
    writes[field] = (writes[field] ?? 0) + 1
  },
})
</script>

<template>
  <button type="button" @click="mounted = !mounted">
    Toggle form
  </button>
  <button type="button" @click="locked = !locked">
    Toggle lock
  </button>
  <button type="button" @click="hidden = !hidden">
    Toggle visibility
  </button>
  <template v-if="mounted">
    <ManualFields v-if="props.manual" :form="form" :rules="rules" />
    <ConfigForm v-else :form="form" :runtime="runtime" />
  </template>
  <input id="outside" aria-label="Outside">
  <div id="background">
    Non-focusable content
  </div>
  <output data-calls>{{ JSON.stringify(calls) }}</output>
  <output data-writes>{{ JSON.stringify(writes) }}</output>
  <output data-values>{{ JSON.stringify(form.values.value) }}</output>
</template>
