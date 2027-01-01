import type { ConfigFormReactionProjection, ConfigFormValueSchema } from '@moluoxixi/config-form-headless'
import type { Component } from 'vue'
import type { ConfigFormRendererExpose, ConfigFormRendererNode } from '../types'
import { createConfigFormValueScopeStore, getConfigFormValueScopeInstanceKey } from '@moluoxixi/config-form-core'
import { useForm } from '@moluoxixi/config-form-headless'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { h, nextTick, shallowRef } from 'vue'
import { ConfigFormRenderer } from '../index'
import { projectRendererDesignValueSchema } from '../services/design-value-schema'
import { arraySlotColumns } from '../services/renderer-slots'

const schema: ConfigFormValueSchema = {
  valueScopes: [
    { nodeId: 'orders', field: 'orders', kind: 'array', minItems: 0, maxItems: 0 },
    { nodeId: 'address', field: 'address', kind: 'object', parentId: 'orders' },
    { nodeId: 'lines', field: 'lines', kind: 'array', parentId: 'address', minItems: 0, maxItems: 0 },
  ],
  scopedFields: [{ nodeId: 'name', field: 'name.with.dot', scopeId: 'lines', defaultValue: { text: 'Default' } }],
}

describe('array rendering presentation', () => {
  it('projects immutable design topology and obtains exactly one nested row from Core defaults', () => {
    const original = structuredClone(schema)
    const projected = projectRendererDesignValueSchema({ valueSchema: schema })
    expect(projected.valueScopes.filter(scope => scope.kind === 'array').every(scope => scope.minItems === 1 && scope.maxItems === 1)).toBe(true)
    const store = createConfigFormValueScopeStore({ scopes: projected.valueScopes, fields: projected.scopedFields })
    expect(store.getValues()).toEqual({ orders: [{ address: { lines: [{ 'name.with.dot': { text: 'Default' } }] } }] })
    expect(schema).toEqual(original)
    expect(projected.scopedFields[0]!.defaultValue).not.toBe(schema.scopedFields[0]!.defaultValue)
  })

  it('uses direct template nodes as columns and preserves a nested layout as one column', () => {
    expect(arraySlotColumns({ id: 'table', component: 'section', slots: { default: [
      { id: 'name', component: 'input', field: 'name', label: 'Name' },
      { id: 'address', component: 'section', props: { title: 'Address' }, slots: { default: [{ id: 'city', component: 'input', field: 'city' }] } },
    ] } })).toEqual([{ key: 'name', title: 'Name' }, { key: 'address', title: 'Address' }])
    expect(arraySlotColumns({ id: 'table', component: 'section', slots: { default: () => h('span', 'Content') } })).toEqual([{ key: 'content', title: 'Content' }])
  })

  it('keeps zero-row tables semantic and forwards row operation failures to the Vue error boundary', async () => {
    const fields: ConfigFormRendererNode[] = [{
      id: 'orders',
      component: 'section',
      valueScope: { kind: 'array', field: 'orders', minItems: 0, maxItems: 1 },
      props: { title: 'Orders', arrayDisplay: 'table' },
      slots: { default: [{ id: 'sku', component: 'input', field: 'sku', label: 'SKU' }] },
    }]
    const errorHandler = vi.fn()
    const wrapper = mount(ConfigFormRenderer as Component, {
      global: { config: { errorHandler } },
      props: { form: useForm({ initialValues: { orders: [] }, fields }) },
    })
    const api = wrapper.vm as unknown as ConfigFormRendererExpose
    try {
      expect(wrapper.get('thead th').text()).toBe('SKU')
      expect(wrapper.get('tbody td').text()).toBe('No rows')
      const append = wrapper.get('[data-config-form-row-action="append"]')
      expect(append.attributes()).toMatchObject({ 'aria-label': 'Add row', 'title': 'Add row', 'type': 'button' })
      expect(append.find('svg').exists()).toBe(true)
      await append.trigger('click')
      expect(api.form.listRows('orders')).toHaveLength(1)
      expect(append.element).toBe(wrapper.get('[data-config-form-row-action="append"]').element)
      expect(append.element.parentElement?.title).toContain('limit')
      const staleRemove = wrapper.get('[data-config-form-row-action="remove"]').element as HTMLButtonElement
      api.form.removeRow('orders', api.form.listRows('orders')[0]!.rowId)
      staleRemove.click()
      expect(errorHandler).toHaveBeenCalled()
    }
    finally { wrapper.unmount() }
  })

  it('isolates projected element visibility and props in each array row', async () => {
    const projection = shallowRef<ConfigFormReactionProjection>()
    const wrapper = mount(ConfigFormRenderer as Component, { props: {
      form: useForm({ reactionProjection: () => projection.value, initialValues: { orders: [{}, {}] }, fields: [{ id: 'orders', component: 'section', valueScope: { kind: 'array', field: 'orders' }, slots: { default: [{ id: 'row-action', component: 'button', props: { title: 'Original' } }] } }] }),
    } })
    const api = wrapper.vm as unknown as ConfigFormRendererExpose
    const rows = api.form.listRows('orders')
    const key = (rowId: string) => getConfigFormValueScopeInstanceKey('row-action', [{ scopeId: 'orders', rowId }])
    try {
      projection.value = {
        values: api.form.getValues(),
        props: { [key(rows[1]!.rowId)]: { title: 'Second row' } },
        states: { [key(rows[0]!.rowId)]: { visible: false }, [key(rows[1]!.rowId)]: { disabled: true } },
        validate: [],
      }
      await nextTick()
      expect(wrapper.findAll('[data-config-node-id="row-action"]')).toHaveLength(1)
      expect(wrapper.get('button[data-config-node-id="row-action"]').attributes()).toMatchObject({ title: 'Second row', disabled: '' })
    }
    finally { wrapper.unmount() }
  })
})

it('honors form-level readonly for row operations and explains disabled actions on their wrapper', () => {
  const form = useForm({ initialValues: { rows: [{ name: 'Ada' }] }, readonly: () => true, fields: [{
    id: 'rows',
    component: 'section',
    valueScope: { kind: 'array', field: 'rows' },
    slots: { default: [{ id: 'row-name', component: 'input', field: 'name' }] },
  }] })
  const wrapper = mount(ConfigFormRenderer as Component, { props: { form } })
  try {
    const append = wrapper.get('[data-config-form-row-action="append"]')
    expect(append.attributes('disabled')).toBeDefined()
    expect(append.element.parentElement?.title).toMatch(/enable|edit/i)
    expect(wrapper.find('input').exists()).toBe(false)
  }
  finally {
    wrapper.unmount()
    form.dispose()
  }
})
