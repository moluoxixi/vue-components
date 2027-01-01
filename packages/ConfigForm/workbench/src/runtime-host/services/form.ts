import type { UseFormReturn } from '@moluoxixi/config-form-headless'
import type { ModelJsonObject } from '@moluoxixi/config-form-model'
import type { VueSurfaceRuntimeArtifact } from '@moluoxixi/config-form-vue-backend'
import type { RuntimeHostFormStateSnapshotV7 } from '../types'

export function rendererView({ fields: _fields, readonly: _readonly, plan, ...view }: VueSurfaceRuntimeArtifact['renderer']) {
  return { ...view, plan: { optionBindings: plan.optionBindings, runtime: plan.runtime } }
}

export function captureRuntimeFormState(form: UseFormReturn<ModelJsonObject>): RuntimeHostFormStateSnapshotV7 {
  const fields = form.listFieldInstances().map(({ address, instanceKey, valuePath }) => ({
    address,
    instanceKey,
    valuePath: [...valuePath],
  }))
  const meta = form.meta.value.fields
  const errors = form.errors.value
  return {
    fields,
    touched: fields.filter(field => meta[field.instanceKey]?.touched).map(field => field.instanceKey),
    validation: Object.fromEntries(fields.flatMap(({ instanceKey }) => {
      const messages = errors[instanceKey]
      return messages?.length ? [[instanceKey, [...messages]]] : []
    })),
    values: form.getValues(),
  }
}
