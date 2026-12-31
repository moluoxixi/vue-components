import type { ConfigFormRendererExpose, ConfigFormRuntimeNodeMetadata } from '@moluoxixi/config-form'
import type { ConfigFormValues, UseFormOptions } from '@moluoxixi/config-form-headless'
import type { LayoutNode, SurfaceGraph } from '@moluoxixi/config-form-model'
import type { Component } from 'vue'
import type { NestedMaterialProvider } from './nested-material-fixture'
import { ConfigFormRenderer, projectRendererDesignValueSchema } from '@moluoxixi/config-form'
import { createConfigFormValueScopeStore } from '@moluoxixi/config-form-core'
import { createNodePathCommand, DEFAULT_DESIGNER_PROPERTY_CONTROLS, useDesignerController } from '@moluoxixi/config-form-designer'
import { useForm } from '@moluoxixi/config-form-headless'
import { createProjectDomainEngine } from '@moluoxixi/config-form-model'
import { mount } from '@vue/test-utils'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'
import { rendererView } from '../../runtime-host/services/form'
import { createNestedMaterialFixture, nestedMaterialValues } from './nested-material-fixture'

type RendererConfig = ReturnType<ReturnType<typeof createNestedMaterialFixture>['compile']>

function configure(renderer: RendererConfig, options: UseFormOptions<ConfigFormValues>) {
  const config = shallowRef(renderer)
  const form = useForm<ConfigFormValues>({
    ...options,
    fields: () => config.value.fields,
    get valueSchema() { return config.value.plan.valueSchema },
    readonly: () => config.value.readonly,
  })
  return { config, props: { ...rendererView(renderer), form } }
}

export function testNestedMaterials(provider: NestedMaterialProvider): void {
  describe(`${provider.prefix} nested material integration`, () => {
    it('creates, duplicates and pastes scopes with owner-local business keys through validated commands', () => {
      const fixture = createNestedMaterialFixture(provider, false)
      const engine = createProjectDomainEngine({ document: fixture.document, registry: fixture.contracts })
      const graph = shallowRef(fixture.graph)
      const scope = effectScope()
      const controller = scope.run(() => useDesignerController({
        graph: () => graph.value,
        surfaceId: () => 'home',
        registry: () => fixture.registry,
        readonly: () => false,
        onDiagnostics: vi.fn(),
        onSelectionChange: vi.fn(),
        execute: (command) => {
          const result = engine.execute(JSON.parse(JSON.stringify(command)))
          expect(result.diagnostics).toEqual([])
          graph.value = JSON.parse(JSON.stringify(engine.snapshot.document.surfacesById.home!.graph)) as SurfaceGraph
          return result
        },
      }))!
      try {
        const add = (name: string, parentId: string | null) => {
          expect(controller.addMaterial(`${provider.prefix}.${name}`, parentId ? { parentId, slot: 'default' } : { parentId: null })).toBe(true)
          return controller.selectedId.value!
        }
        const first = add('object-group', null)
        const second = add('object-group', null)
        expect((graph.value.nodesById[first] as LayoutNode).valueScope?.field).toBe('object')
        expect((graph.value.nodesById[second] as LayoutNode).valueScope?.field).toBe('object_2')
        const firstInput = add('input', first)
        const secondInput = add('input', second)
        expect(graph.value.nodesById[firstInput]).toMatchObject({ field: 'input' })
        expect(graph.value.nodesById[secondInput]).toMatchObject({ field: 'input' })
        const array = add('array-subform', first)
        add('input', array)
        add('detail-table', array)
        controller.select(first)
        expect(controller.performNodeAction('copy', first)).toBe(true)
        const copy = controller.selectedId.value!
        expect((graph.value.nodesById[copy] as LayoutNode).valueScope?.field).toBe('object_copy')
        const copyChildren = (graph.value.nodesById[copy] as LayoutNode).slots.default!.map(item => graph.value.nodesById[item.nodeId]!)
        expect(copyChildren.find(node => node.kind === 'field')).toMatchObject({ field: 'input' })
        expect(copyChildren.find(node => node.kind === 'layout')).toMatchObject({ valueScope: { field: 'items' } })
        controller.select(first)
        expect(controller.performNodeAction('copyToClipboard', first)).toBe(true)
        expect(controller.performNodeAction('paste', second)).toBe(true)
        expect((controller.selectedNode.value as LayoutNode).valueScope?.field).toBe('object_copy_2')
        expect(engine.undo().changed).toBe(true)
        expect(engine.redo().changed).toBe(true)
      }
      finally {
        scope.stop()
      }
    })

    it('round-trips allowlisted props while preserving creation-only value scopes', () => {
      const fixture = createNestedMaterialFixture(provider)
      const engine = createProjectDomainEngine({ document: fixture.document, registry: fixture.contracts })
      const currentGraph = () => JSON.parse(JSON.stringify(engine.snapshot.document.surfacesById.home!.graph)) as SurfaceGraph
      const setters = fixture.registry.getMaterial(`${provider.prefix}.detail-table`)!.setters
      const originalScope = structuredClone((currentGraph().nodesById.orders as LayoutNode).valueScope)
      const values: Record<string, unknown> = { arrayDisplay: 'list', title: 'Invoice lines', readonly: true, disabled: true }
      for (const setter of setters) {
        expect(setter.path[0]).toBe('props')
        expect(['text', 'number', 'select', 'boolean']).toContain(setter.control)
        expect(DEFAULT_DESIGNER_PROPERTY_CONTROLS[setter.control as 'text']).toBeDefined()
        const command = createNodePathCommand(currentGraph(), 'home', ['orders'], setter.path, values[setter.key])
        expect(engine.execute(JSON.parse(JSON.stringify(command))).diagnostics).toEqual([])
        engine.sealHistoryGroup()
      }
      expect(currentGraph().nodesById.orders).toMatchObject({
        valueScope: originalScope,
        props: { arrayDisplay: 'list', title: 'Invoice lines', readonly: true, disabled: true },
      })
      expect(() => createNodePathCommand(currentGraph(), 'home', ['orders'], ['valueScope', 'field'], 'order.details')).toThrow('DESIGNER_SETTER_PATH_FORBIDDEN')
      expect(() => createNodePathCommand(currentGraph(), 'home', ['orders'], ['bindings', 'value'], {})).toThrow('DESIGNER_SETTER_PATH_FORBIDDEN')
      expect(() => createNodePathCommand(currentGraph(), 'home', ['orders'], ['valueScope', '__proto__'], 'bad')).toThrow('DESIGNER_SETTER_PATH_FORBIDDEN')
      expect((currentGraph().nodesById.orders as LayoutNode).valueScope).toEqual(originalScope)
    })

    it('compiles and mounts real controls for object siblings, table columns and two-level array row operations', async () => {
      const fixture = createNestedMaterialFixture(provider)
      const renderer = fixture.compile()
      expect(renderer.plan.valueSchema.valueScopes.find(scope => scope.nodeId === 'lines')?.parentId).toBe('orders')
      const initial = nestedMaterialValues()
      const values = shallowRef<ConfigFormValues>(structuredClone(initial))
      const wrapper = mount(ConfigFormRenderer as Component, { props: configure(renderer, { values }).props })
      const api = wrapper.vm as unknown as ConfigFormRendererExpose
      try {
        expect(wrapper.findAll(provider.inputSelector)).toHaveLength(8)
        expect(wrapper.findAll('table > thead > tr > th').map(header => header.text())).toEqual(['SKU', 'Delivery', 'Lines', 'Actions'])
        expect(wrapper.findAll('table > tbody > tr > td')).toHaveLength(8)
        const buyer = api.form.listFieldInstances('buyer-name')[0]!
        const seller = api.form.listFieldInstances('seller-name')[0]!
        expect(buyer.valuePath).toEqual(['buyer', 'name'])
        expect(seller.valuePath).toEqual(['seller', 'name'])
        api.form.setInstanceValue(buyer.address, 'Edited buyer')
        expect(api.form.getInstanceValue(seller.address)).toBe('Seller')
        const firstRow = api.form.listRows('orders')[0]!
        const secondRow = api.form.listRows('orders')[1]!
        const firstInput = wrapper.findAll('[data-field="sku"] input')[0]!
        const firstElement = firstInput.element
        await firstInput.setValue('Edited SKU')
        const nestedRows = api.form.listRows('lines', firstRow.scope)
        const secondNestedId = api.form.listRows('lines', secondRow.scope)[0]!.rowId
        await wrapper.findAll('[data-config-form-array="lines"]')[0]!.get('[data-config-form-row-action="append"]').trigger('click')
        expect(api.form.listRows('lines', firstRow.scope)).toHaveLength(2)
        expect(api.form.listRows('lines', secondRow.scope)[0]!.rowId).toBe(secondNestedId)
        expect(wrapper.findAll('[data-config-form-array="lines"]')[0]!.get('[data-config-form-row-action="append"]').attributes('disabled')).toBeDefined()
        expect(api.form.listRows('lines', firstRow.scope)[0]!.rowId).toBe(nestedRows[0]!.rowId)
        const nestedArray = () => wrapper.findAll('[data-config-form-array="lines"]')[0]!
        const nestedItems = () => nestedArray().findAll('[data-config-form-row]')
        const nestedAction = (index: number, action: string) => nestedItems()[index]!.get(`[data-config-form-row-action="${action}"]`)
        const originalLineInput = nestedItems()[0]!.get('input').element
        await nestedAction(1, 'remove').trigger('click')
        expect(api.form.listRows('lines', firstRow.scope)).toHaveLength(1)
        expect(nestedAction(0, 'remove').attributes('disabled')).toBeDefined()
        await nestedAction(0, 'duplicate').trigger('click')
        const copiedLine = api.form.listRows('lines', firstRow.scope)[1]!
        expect(copiedLine.value).toEqual(nestedRows[0]!.value)
        expect(copiedLine.rowId).not.toBe(nestedRows[0]!.rowId)
        await nestedAction(0, 'move-down').trigger('click')
        expect(api.form.listRows('lines', firstRow.scope)[1]!.rowId).toBe(nestedRows[0]!.rowId)
        expect(nestedItems()[1]!.get('input').element).toBe(originalLineInput)
        await nestedAction(1, 'move-up').trigger('click')
        expect(api.form.listRows('lines', firstRow.scope)[0]!.rowId).toBe(nestedRows[0]!.rowId)
        expect(api.form.listRows('lines', secondRow.scope)[0]!.rowId).toBe(secondNestedId)
        const tableRows = () => wrapper.findAll('table > tbody > tr')
        await tableRows()[0]!.get('td:last-child > [data-config-form-row-actions] [data-config-form-row-action="duplicate"]').trigger('click')
        expect(api.form.listRows('orders')).toHaveLength(3)
        const copied = api.form.listRows('orders')[1]!
        expect(copied.value).toEqual(api.form.listRows('orders')[0]!.value)
        expect(copied.rowId).not.toBe(firstRow.rowId)
        expect(api.form.listRows('lines', copied.scope)[0]!.rowId).not.toBe(nestedRows[0]!.rowId)
        const outerAppend = wrapper.get('[data-config-form-array="orders"] > section > [data-config-form-array-actions] button')
        expect(outerAppend.attributes('disabled')).toBeDefined()
        await tableRows()[0]!.get('td:last-child > [data-config-form-row-actions] [data-config-form-row-action="move-down"]').trigger('click')
        expect(api.form.listRows('orders')[1]!.rowId).toBe(firstRow.rowId)
        expect(tableRows()[1]!.get('[data-field="sku"] input').element).toBe(firstElement)
        await tableRows()[1]!.get('td:last-child > [data-config-form-row-actions] [data-config-form-row-action="move-up"]').trigger('click')
        expect(api.form.listRows('orders')[0]!.rowId).toBe(firstRow.rowId)
        await tableRows()[1]!.get('td:last-child > [data-config-form-row-actions] [data-config-form-row-action="remove"]').trigger('click')
        await tableRows()[1]!.get('td:last-child > [data-config-form-row-actions] [data-config-form-row-action="remove"]').trigger('click')
        expect(api.form.listRows('orders')).toHaveLength(1)
        expect(tableRows()[0]!.get('td:last-child [data-config-form-row-action="remove"]').attributes('disabled')).toBeDefined()
        await outerAppend.trigger('click')
        expect(api.form.listRows('orders')).toHaveLength(2)
        expect(api.form.listRows('orders')[1]!.value.sku).toBe('New SKU')
        await api.form.resetForm()
        await nextTick()
        expect(values.value).toEqual(initial)
      }
      finally {
        wrapper.unmount()
      }
    })

    it('changes array presentation without replacing values, row identities or instance state', async () => {
      const fixture = createNestedMaterialFixture(provider)
      const initial = nestedMaterialValues()
      const values = shallowRef(initial)
      const { config, props } = configure(fixture.compile(), { values })
      const wrapper = mount(ConfigFormRenderer as Component, { props })
      const api = wrapper.vm as unknown as ConfigFormRendererExpose
      try {
        const rows = api.form.listRows('orders')
        const nestedRows = api.form.listRows('lines', rows[0]!.scope)
        const address = api.form.listFieldInstances('sku')[0]!.address
        api.form.setInstanceValue(address, '')
        api.form.setInstanceTouched(address)
        await api.form.validateInstance(address)
        const beforeValues = api.form.getValues()
        const beforeMeta = api.form.getInstanceMeta(address)
        const beforeErrors = api.form.getInstanceErrors(address)
        expect(beforeErrors.length).toBeGreaterThan(0)
        fixture.graph.nodesById.orders!.props.arrayDisplay = 'list'
        config.value = fixture.compile()
        await wrapper.setProps(rendererView(config.value))
        expect(wrapper.find('table').exists()).toBe(false)
        expect(api.form.getValues()).toEqual(beforeValues)
        expect(api.form.listRows('orders').map(row => row.rowId)).toEqual(rows.map(row => row.rowId))
        expect(api.form.listRows('lines', rows[0]!.scope).map(row => row.rowId)).toEqual(nestedRows.map(row => row.rowId))
        expect(api.form.getInstanceMeta(address)).toEqual(beforeMeta)
        expect(api.form.getInstanceErrors(address)).toEqual(beforeErrors)
        fixture.graph.nodesById.orders!.props.arrayDisplay = 'table'
        config.value = fixture.compile()
        await wrapper.setProps(rendererView(config.value))
        expect(wrapper.find('table').exists()).toBe(true)
        expect(api.form.getValues()).toEqual(beforeValues)
        expect(api.form.listRows('orders').map(row => row.rowId)).toEqual(rows.map(row => row.rowId))
      }
      finally { wrapper.unmount() }
    })

    it('preserves required labels, scoped errors, readonly submission and reset through real Provider controls', async () => {
      const fixture = createNestedMaterialFixture(provider)
      const values = shallowRef(nestedMaterialValues())
      const onSubmit = vi.fn()
      const { config, props } = configure(fixture.compile(), { values })
      const wrapper = mount(ConfigFormRenderer as Component, { props: { ...props, onSubmit } })
      const api = wrapper.vm as unknown as ConfigFormRendererExpose
      try {
        await wrapper.findAll('[data-field="sku"] input')[0]!.setValue('')
        await api.submit()
        await nextTick()
        expect(onSubmit).not.toHaveBeenCalled()
        const instance = api.form.listFieldInstances('sku')[0]!
        expect(api.form.getInstanceErrors(instance.address).length).toBeGreaterThan(0)
        expect(api.form.getInstanceErrors(api.form.listFieldInstances('sku')[1]!.address)).toEqual([])
        const input = wrapper.findAll('[data-field="sku"] input')[0]!
        expect(input.attributes('aria-required')).toBe('true')
        expect(input.attributes('aria-invalid')).toBe('true')
        const label = wrapper.findAll('[data-field="sku"] label')[0]!
        expect(label.attributes('for')).toBe(input.attributes('id'))
        expect(input.attributes('aria-describedby')).toBeTruthy()
        await input.setValue('Valid')
        await api.submit()
        expect(onSubmit).toHaveBeenCalledOnce()
        expect(onSubmit.mock.calls[0]![0]).toEqual(api.form.getValues())
        config.value = { ...config.value, readonly: true }
        await nextTick()
        expect(wrapper.findAll('[data-config-form-row-action]').every(button => button.attributes('disabled') !== undefined)).toBe(true)
        expect(wrapper.findAll(provider.inputSelector)).toHaveLength(0)
        const before = api.form.getValues()
        await wrapper.get('[data-config-form-row-action="duplicate"]').trigger('click')
        expect(api.form.getValues()).toEqual(before)
        await api.submit()
        expect(onSubmit).toHaveBeenCalledTimes(2)
        config.value = { ...config.value, readonly: false }
        await nextTick()
        await api.form.resetForm()
        await nextTick()
        expect(values.value).toEqual(nestedMaterialValues())
        expect(api.form.errors.value).toEqual({})
      }
      finally {
        wrapper.unmount()
      }
    })

    it('projects a single real design template from zero-row defaults without business writes or requests', async () => {
      const fixture = createNestedMaterialFixture(provider)
      for (const node of Object.values(fixture.graph.nodesById)) {
        if (node.kind === 'layout' && node.valueScope?.kind === 'array') {
          node.valueScope.minItems = 0
          node.valueScope.maxItems = 0
        }
      }
      const renderer = fixture.compile()
      const original = JSON.stringify(renderer.plan)
      const valueSchema = projectRendererDesignValueSchema(renderer.plan)
      const defaults = createConfigFormValueScopeStore({ scopes: valueSchema.valueScopes, fields: valueSchema.scopedFields }).getValues()
      const values = shallowRef(defaults)
      const request = vi.fn()
      const registerNode = vi.fn((_metadata: ConfigFormRuntimeNodeMetadata, _element: HTMLElement) => undefined)
      const wrapper = mount(ConfigFormRenderer as Component, { props: {
        ...configure({ ...renderer, plan: { ...renderer.plan, valueSchema } }, { values }).props,
        mode: 'design',
        dataSourceHost: { request },
        editor: { registerNode },
      } })
      try {
        expect(wrapper.findAll('table > tbody > tr')).toHaveLength(1)
        expect(wrapper.findAll('[data-config-form-array="lines"] [data-config-form-row]')).toHaveLength(1)
        expect(wrapper.findAll('[data-config-form-row-action]')).toHaveLength(0)
        expect(wrapper.findAll(provider.inputSelector)).toHaveLength(5)
        const ids = registerNode.mock.calls.map(([metadata]) => metadata.nodeId)
        expect(ids.filter(id => id === 'orders')).toHaveLength(1)
        expect(ids.filter(id => id === 'lines')).toHaveLength(1)
        expect(ids.filter(id => id === 'sku')).toHaveLength(1)
        await wrapper.findAll('[data-field="sku"] input')[0]!.setValue('Blocked')
        expect(values.value).toEqual(defaults)
        expect(JSON.stringify(renderer.plan)).toBe(original)
        expect(request).not.toHaveBeenCalled()
      }
      finally { wrapper.unmount() }
    })

    it('limits populated design arrays to one geometry instance without deleting rows', () => {
      const fixture = createNestedMaterialFixture(provider)
      const initial = nestedMaterialValues()
      const values = shallowRef(initial)
      const wrapper = mount(ConfigFormRenderer as Component, { props: {
        ...configure(fixture.compile(), { values }).props,
        mode: 'design',
      } })
      try {
        expect(wrapper.findAll('table > tbody > tr')).toHaveLength(1)
        expect(wrapper.findAll(provider.inputSelector)).toHaveLength(5)
        expect(wrapper.findAll('[data-config-form-row-action]')).toHaveLength(0)
        expect(values.value).toEqual(initial)
      }
      finally { wrapper.unmount() }
    })

    it('duplicates natural row values without copying a configured business item key', async () => {
      const fixture = createNestedMaterialFixture(provider)
      ;(fixture.graph.nodesById.orders as LayoutNode).valueScope!.itemKey = 'id'
      const initial = nestedMaterialValues()
      const orders = initial.orders as Record<string, unknown>[]
      orders[0]!.id = 'first-id'
      orders[1]!.id = 'second-id'
      const wrapper = mount(ConfigFormRenderer as Component, { props: configure(fixture.compile(), { initialValues: initial }).props })
      const api = wrapper.vm as unknown as ConfigFormRendererExpose
      try {
        await wrapper.findAll('table > tbody > tr')[0]!.get('td:last-child > [data-config-form-row-actions] [data-config-form-row-action="duplicate"]').trigger('click')
        const rows = api.form.listRows('orders')
        expect(rows).toHaveLength(3)
        expect(rows[1]!.value).toEqual({ sku: 'First', delivery: { city: 'London' }, lines: [{ name: 'First line' }] })
        expect(rows[0]!.value.id).toBe('first-id')
      }
      finally { wrapper.unmount() }
    })

    it('locks array actions under disabled containers', () => {
      const fixture = createNestedMaterialFixture(provider)
      fixture.graph.nodesById.orders!.props.disabled = true
      const wrapper = mount(ConfigFormRenderer as Component, { props: configure(fixture.compile(), { initialValues: nestedMaterialValues() }).props })
      try {
        expect(wrapper.get('[data-config-form-array="orders"]').findAll('[data-config-form-row-action]').every(button => button.attributes('disabled') !== undefined)).toBe(true)
        expect(wrapper.get('[data-config-form-array="orders"]').findAll(provider.inputSelector).every(input => input.attributes('disabled') !== undefined)).toBe(true)
      }
      finally { wrapper.unmount() }
    })

    it('honors container readonly for descendant controls and scoped validation', async () => {
      const fixture = createNestedMaterialFixture(provider)
      fixture.graph.nodesById.orders!.props.readonly = true
      const values = shallowRef(nestedMaterialValues())
      const wrapper = mount(ConfigFormRenderer as Component, { props: configure(fixture.compile(), { values }).props })
      try {
        const array = wrapper.get('[data-config-form-array="orders"]')
        expect(array.findAll('[data-config-form-row-action]').every(button => button.attributes('disabled') !== undefined)).toBe(true)
        expect(array.findAll(provider.inputSelector)).toHaveLength(0)
      }
      finally {
        wrapper.unmount()
      }
    })
  })
}
