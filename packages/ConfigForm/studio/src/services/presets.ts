import type { ComponentContractRegistry } from '@moluoxixi/config-form-model'
import type { SourceProjectPreset } from '@moluoxixi/config-form-source/generator'
import type { StudioCatalog, StudioPresetId } from '../types'
import { createComponentContractRegistry, createRegistryContractSnapshot } from '@moluoxixi/config-form-model'
import antd from '../constants/antd-vue.json'
import element from '../constants/element-plus.json'
import studio from '../constants/studio.json'
import { isStudioPresetId } from './libraries'

const catalogs = {
  'element-plus': element,
  'antd-vue': antd,
  'studio': { ...studio, materials: [...studio.materials, ...element.materials, ...antd.materials] },
} as unknown as Record<StudioPresetId, StudioCatalog>

const registries = new Map<StudioPresetId, ComponentContractRegistry>()

export function getStudioCatalog(preset: StudioPresetId): StudioCatalog {
  if (!isStudioPresetId(preset))
    throw new TypeError(`Unknown Studio preset: ${preset}`)
  return structuredClone(catalogs[preset])
}

export function getStudioComponentRegistry(preset: StudioPresetId): ComponentContractRegistry {
  const existing = registries.get(preset)
  if (existing)
    return existing
  if (!isStudioPresetId(preset))
    throw new TypeError(`Unknown Studio preset: ${preset}`)
  const registry = createComponentContractRegistry(catalogs[preset].materials.map(material => material.contract), { adapter: preset, version: '1' })
  registries.set(preset, registry)
  return registry
}
/** Built from the same material declarations used by the visual designer. */
export function getStudioPreset(preset: StudioPresetId): SourceProjectPreset {
  const registry = createRegistryContractSnapshot(getStudioComponentRegistry(preset))
  const contracts = new Map(registry.components.map(contract => [contract.key, contract]))
  const materials = new Map(catalogs[preset].materials.map(material => [material.contract.key, material]))
  return {
    registry,
    componentResolver: {
      adapter: { adapter: registry.adapter, adapterVersion: registry.adapterVersion, registryFingerprint: registry.fingerprint },
      resolveComponent(request) {
        const material = materials.get(request.componentKey)
        const contract = contracts.get(request.componentKey)
        if (!material || !contract)
          return { success: false, reason: `Unknown component: ${request.componentKey}` }
        if (request.contractVersion !== contract.contractVersion || request.contractFingerprint !== contract.fingerprint)
          return { success: false, reason: `Locked component contract changed: ${request.componentKey}` }
        return { success: true, value: structuredClone(material.resolution) }
      },
    },
  }
}
