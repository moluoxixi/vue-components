import type { RekaFlagProps, RekaUiOption } from '../types'
import { toDisplayString } from 'vue'

function choiceText(value: unknown, options?: readonly RekaUiOption[]): string {
  const label = options?.find(option => Object.is(option.value, value))?.label
  return label ?? toDisplayString(value)
}

interface DisplayProps extends RekaFlagProps {
  options?: readonly RekaUiOption[]
  mask?: boolean
}

export function displayValue(kind: string, value: unknown, props: DisplayProps): string {
  if (kind === 'RekaCheckbox' || kind === 'RekaSwitch') {
    if (value === 'indeterminate')
      return props.indeterminateLabel ?? '部分选中'
    if (typeof value === 'boolean')
      return value ? props.trueLabel ?? '是' : props.falseLabel ?? '否'
  }
  if (kind === 'RekaPinInput' && Array.isArray(value))
    return props.mask ? '•'.repeat(value.length) : value.join('')
  if (Array.isArray(value))
    return value.map(item => choiceText(item, props.options)).join(kind === 'RekaSlider' ? ' – ' : '、')
  return choiceText(value, props.options)
}

/** Associate the form label with the first input and describe every part without duplicate IDs. */
export function partAttrs(attrs: Record<string, unknown>, index: number) {
  const { id, 'data-config-form-field-id': fieldId, ...rest } = attrs
  if (!id || !fieldId)
    return index ? rest : attrs
  // Include Reka's localized thumb or PIN position alongside the visible field label.
  const partId = index ? `${fieldId}-part-${index + 1}` : id
  return { ...rest, 'id': partId, 'aria-labelledby': `${rest['aria-labelledby']} ${partId}` }
}
