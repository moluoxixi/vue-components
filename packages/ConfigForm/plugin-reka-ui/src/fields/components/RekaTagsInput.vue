<script setup lang="ts">
import type { RekaFieldEmits, RekaFieldProps } from '../../types'
import { TagsInputInput, TagsInputItem, TagsInputItemDelete, TagsInputItemText, TagsInputRoot } from 'reka-ui'
import FieldFrame from './FieldFrame.vue'

defineOptions({ name: 'RekaTagsInput', inheritAttrs: false })
const props = defineProps<RekaFieldProps & {
  modelValue?: string[] | null
  delimiter?: string | RegExp
  max?: number
  addOnBlur?: boolean
  addOnPaste?: boolean
}>()
const emit = defineEmits<RekaFieldEmits<string[]>>()
</script>

<template>
  <FieldFrame v-slot="{ required }" v-bind="$attrs" kind="RekaTagsInput" :control="props" @blur="emit('blur')">
    <TagsInputRoot
      :model-value="props.modelValue ?? []"
      :disabled="props.disabled"
      :name="props.name"
      :required="required"
      :delimiter="props.delimiter"
      :add-on-blur="props.addOnBlur"
      :add-on-paste="props.addOnPaste"
      :max="props.max"
      @update:model-value="emit('update:modelValue', $event)"
    >
      <TagsInputItem v-for="tag in props.modelValue" :key="tag" :value="tag">
        <TagsInputItemText />
        <TagsInputItemDelete :disabled="props.disabled" :aria-label="`删除 ${tag}`">
          ×
        </TagsInputItemDelete>
      </TagsInputItem>
      <TagsInputInput v-bind="$attrs" />
    </TagsInputRoot>
  </FieldFrame>
</template>
