<script setup lang="ts">
import type { FormFieldOptions, UseFormReturn } from '@moluoxixi/config-form'
import type { FormValues } from './fixture'
import { SwitchRoot } from 'reka-ui'
import { RekaCheckbox, RekaCombobox, RekaNumberField, RekaPinInput, RekaRadioGroup, RekaSelect, RekaSlider, RekaTagsInput } from '../index'
import { options } from './fixture'

const props = defineProps<{
  form: UseFormReturn<FormValues>
  rules: (name: keyof FormValues) => Pick<FormFieldOptions<FormValues>, 'validateOn' | 'validator'>
}>()

const [city, attrs] = props.form.defineField('city', props.rules('city'))
const search = props.form.bindField('search', props.rules('search'))
const many = props.form.bindField('many', props.rules('many'))
const lookup = props.form.bindField('lookup', props.rules('lookup'))
const radio = props.form.bindField('radio', props.rules('radio'))
const [check, checkAttrs] = props.form.defineField('check', props.rules('check'))
const enabled = props.form.bindField('enabled', props.rules('enabled'))
const count = props.form.bindField('count', props.rules('count'))
const range = props.form.bindField('range', props.rules('range'))
const tags = props.form.bindField('tags', props.rules('tags'))
const pin = props.form.bindField('pin', props.rules('pin'))
</script>

<template>
  <RekaSelect v-model="city" v-bind="attrs" aria-label="city" :options="options" placeholder="Choose" />
  <RekaCombobox v-bind="search" aria-label="search" :options="options" />
  <RekaSelect v-bind="many" aria-label="many" :options="options" multiple />
  <RekaCombobox v-bind="lookup" aria-label="lookup" :options="options" multiple />
  <RekaRadioGroup v-bind="radio" aria-label="radio" :options="options" />
  <RekaCheckbox v-model="check" v-bind="checkAttrs" aria-label="check" />
  <SwitchRoot v-bind="enabled" aria-label="enabled">
    Switch
  </SwitchRoot>
  <RekaNumberField v-bind="count" aria-label="count" :min="0" :max="20" />
  <RekaSlider v-bind="range" aria-label="range" />
  <RekaTagsInput v-bind="tags" aria-label="tags" />
  <RekaPinInput v-bind="pin" aria-label="pin" :length="4" />
</template>
