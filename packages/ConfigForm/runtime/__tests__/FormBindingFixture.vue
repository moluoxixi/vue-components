<script setup lang="ts">
import type { FormSubmitValues } from '../index'
import { useForm } from '../index'

interface Values {
  name: string
  active: boolean
}

const props = defineProps<{
  initial: Values
  changed: (values: Values) => void
  checkName: (name: string) => string | undefined
  save: (values: FormSubmitValues<Values>) => Promise<void>
}>()

const { defineField, bindField, handleSubmit, errors, isSubmitting, meta } = useForm({
  initialValues: props.initial,
  onChange: values => props.changed(values),
})

const [name, nameAttrs] = defineField('name', {
  validateOn: 'change',
  validator: value => props.checkName(value),
})
const activeAttrs = bindField('active', {
  valueProp: 'checked',
  trigger: 'change',
  getValueFromEvent: event => ((event as Event).target as HTMLInputElement).checked,
})
const submit = handleSubmit(values => props.save(values))
</script>

<template>
  <form :aria-busy="isSubmitting" @submit.prevent="submit">
    <input v-model="name" v-bind="nameAttrs" aria-label="Name">
    <input type="checkbox" v-bind="activeAttrs" aria-label="Active">
    <output :data-touched="meta.touched">{{ errors.name?.[0] }}</output>
  </form>
</template>
