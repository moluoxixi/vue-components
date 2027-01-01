import type { ConfigFormScopePath } from '@moluoxixi/config-form-core'
import type { ConfigFormValues } from '@moluoxixi/config-form-headless'
import type {
  ConfigFormRendererNode,
  ConfigFormRendererProps,
  ConfigFormRuntimeNodeMetadata,
} from '../types'
import type { RuntimeEditorBridgeState } from '../types/internal'
import { getConfigFormValueScopeInstanceKey } from '@moluoxixi/config-form-core'
import { isConfigFormField } from '@moluoxixi/config-form-headless'
import { onBeforeUnmount } from 'vue'
import {
  createRuntimeNodeMetadata,
  createRuntimeNodeMetadataAttrs,
  isObjectValue,
  resolveHtmlElement,
} from '../services/metadata'

interface UseRuntimeEditorBridgeOptions<TValues extends ConfigFormValues> {
  props: Readonly<ConfigFormRendererProps<TValues>>
}

interface RegisteredRuntimeNode<TValues extends ConfigFormValues> {
  metadata: ConfigFormRuntimeNodeMetadata<TValues>
  cleanup?: () => void
  element: HTMLElement
  target: object
}

export function useRuntimeEditorBridge<TValues extends ConfigFormValues>(
  options: UseRuntimeEditorBridgeOptions<TValues>,
): RuntimeEditorBridgeState<TValues> {
  const { props } = options
  const registeredNodes = new Map<string, RegisteredRuntimeNode<TValues>>()
  const refOwners = new WeakMap<object, string>()
  let registeredEditor = props.editor

  function ensureEditorBridge() {
    const editor = props.editor
    if (editor === registeredEditor)
      return editor

    cleanupRegistrations()
    registeredEditor = editor
    return editor
  }

  function unregister(key: string): void {
    const registration = registeredNodes.get(key)
    if (!registration)
      return
    registeredNodes.delete(key)
    refOwners.delete(registration.target)
    if (registration.cleanup)
      registration.cleanup()
    else
      registeredEditor?.unregisterNode?.(registration.metadata, registration.element)
  }

  function cleanupRegistrations(): void {
    registeredNodes.forEach((_, key) => unregister(key))
  }

  function createNodeMetadata(
    node: ConfigFormRendererNode<TValues>,
    path: string,
    scope: ConfigFormScopePath,
    slot?: string,
  ): ConfigFormRuntimeNodeMetadata<TValues> {
    const metadata = createRuntimeNodeMetadata(
      node,
      path,
      isConfigFormField(node) ? 'field' : 'component',
      props.mode ?? 'preview',
      scope,
      slot,
    )
    const state = ensureEditorBridge()?.readState?.(metadata)
    if (state !== undefined)
      metadata.state = state
    return metadata
  }

  function nodeMetadataAttrs(metadata: ConfigFormRuntimeNodeMetadata<TValues>): Record<string, unknown> {
    const editorAttrs = props.mode === 'design'
      ? ensureEditorBridge()?.getNodeAttrs?.(metadata) ?? {}
      : {}
    return createRuntimeNodeMetadataAttrs(metadata, editorAttrs)
  }

  function registerNodeElement(metadata: ConfigFormRuntimeNodeMetadata<TValues>, target: unknown): void {
    const editor = ensureEditorBridge()
    if (!editor?.registerNode)
      return

    const key = getConfigFormValueScopeInstanceKey(metadata.nodeId, metadata.scope)
    const current = registeredNodes.get(key)
    const element = resolveHtmlElement(target)
    if (!element || !isObjectValue(target)) {
      if (current?.metadata.path === metadata.path)
        unregister(key)
      return
    }

    if (current?.target === target && current.element === element && current.metadata.path === metadata.path)
      return
    if (current)
      unregister(key)

    // Vue can reuse a ref target without unmounting it. A wrapper and its child
    // may share the same DOM root but have different ref targets.
    const owner = refOwners.get(target)
    if (owner !== undefined)
      unregister(owner)

    const cleanup = editor.registerNode(metadata, element)
    refOwners.set(target, key)
    registeredNodes.set(key, {
      cleanup: typeof cleanup === 'function' ? cleanup : undefined,
      element,
      metadata,
      target,
    })
  }

  onBeforeUnmount(cleanupRegistrations)

  return {
    createNodeMetadata,
    nodeMetadataAttrs,
    registerNodeElement,
  }
}
