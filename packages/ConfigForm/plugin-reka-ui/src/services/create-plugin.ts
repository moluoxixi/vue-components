import type { FormRuntimePlugin } from '@moluoxixi/config-form/plugins'
import type { RekaUiPluginOptions } from '../types'
import { ConfigFormError } from '@moluoxixi/config-form'
import { hasFieldBinding } from '@moluoxixi/config-form/plugins'
import * as fields from '../fields'
import { REKA_UI_FIELD_BINDINGS, REKA_UI_READONLY_ADAPTERS } from '../registries'

export function createRekaUiPlugin(options: RekaUiPluginOptions = {}): FormRuntimePlugin {
  const bindings = { ...REKA_UI_FIELD_BINDINGS, ...options.bindings }
  return {
    name: options.name ?? 'reka-ui',
    components: { ...fields },
    readonlyAdapters: { ...REKA_UI_READONLY_ADAPTERS, ...options.readonlyAdapters },
    getDefaultField(node) {
      if (!hasFieldBinding(node))
        return
      const name = typeof node.component === 'string' ? node.component : node.component.name
      if (name && Object.hasOwn(bindings, name))
        return bindings[name]
      if (options.strict !== false && name && /^Reka[A-Z]/.test(name)) {
        throw new ConfigFormError(
          'CONFIG_FORM_REKA_UI_UNKNOWN_BINDING',
          `Unknown Reka UI component binding: ${name}`,
          { componentName: name },
        )
      }
    },
  }
}
