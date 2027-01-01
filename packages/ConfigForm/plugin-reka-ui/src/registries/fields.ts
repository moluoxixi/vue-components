import type { ReadonlyAdapterRegistry, ReadonlyRenderContext } from '@moluoxixi/config-form/plugins'
import type { RekaUiFieldBinding } from '../types'
import * as fields from '../fields'
import { displayValue } from '../utils'

const binding = Object.freeze({ valueProp: 'modelValue', trigger: 'update:modelValue', blurTrigger: 'blur' })
const names = Object.keys(fields)

export const REKA_UI_FIELD_BINDINGS: Readonly<Record<string, RekaUiFieldBinding>> = Object.freeze(
  Object.fromEntries(names.map(name => [name, binding])),
)

export const REKA_UI_READONLY_ADAPTERS: ReadonlyAdapterRegistry = Object.freeze(
  Object.fromEntries(names.map(name => [name, ({ node, value }: ReadonlyRenderContext) => displayValue(name, value, node.props)])),
)
