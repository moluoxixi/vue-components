import type {
  DesignerLocaleOptions,
  DesignerRegistry,
} from '@moluoxixi/config-form-designer'
import type {
  ComponentContractRegistry,
  RegistryContractSnapshot,
} from '@moluoxixi/config-form-model'
import type {
  SourceComponentResolver,
  SourceConfigFormBindingResolver,
} from '@moluoxixi/config-form-source/generator'
import type { StudioPresetId } from '@moluoxixi/config-form-studio'
import type { VueRuntimeBindingResolver } from '@moluoxixi/config-form-vue-backend'

export type WorkbenchAdapterId = StudioPresetId

export interface WorkbenchAdapter {
  componentRegistry: ComponentContractRegistry
  designerRegistry: DesignerRegistry
  locale: DesignerLocaleOptions
  registrySnapshot: RegistryContractSnapshot
  runtimeResolver: VueRuntimeBindingResolver
  sourceBindingResolver: SourceConfigFormBindingResolver
  sourceComponentResolver: SourceComponentResolver
}

export interface WorkbenchRuntimeAdapter {
  runtimeResolver: VueRuntimeBindingResolver
}
