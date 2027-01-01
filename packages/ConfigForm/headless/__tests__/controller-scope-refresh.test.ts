import type {
  ConfigFormFieldValidator,
  ConfigFormNode,
  ConfigFormValues,
  ConfigFormValueSchema,
  FormConfiguration,
} from '../index'
import { describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { useForm } from '../index'

interface TestValueSchema {
  scopedFields: ConfigFormValueSchema['scopedFields'][number][]
  valueScopes: ConfigFormValueSchema['valueScopes'][number][]
}

function nestedSchema(): TestValueSchema {
  return {
    scopedFields: [
      { nodeId: 'title', field: 'title' },
      { nodeId: 'retired', field: 'retired' },
      { nodeId: 'group-name', field: 'name', scopeId: 'groups' },
      { nodeId: 'item-name', field: 'name', scopeId: 'items' },
    ],
    valueScopes: [
      { nodeId: 'groups', field: 'groups', kind: 'array' },
      { nodeId: 'items', field: 'items', kind: 'array', parentId: 'groups' },
    ],
  }
}

function initialValues(): ConfigFormValues {
  return {
    title: 'Original',
    retired: 'Remove me',
    extra: 'Unmanaged',
    groups: [
      { name: 'First', items: [{ name: 'One' }, { name: 'Two' }] },
      { name: 'Second', items: [{ name: 'Three' }] },
    ],
  }
}

function fixture(
  schema: ConfigFormValueSchema = nestedSchema(),
  initial = initialValues(),
  options: Partial<FormConfiguration<ConfigFormValues>> = {},
) {
  const values = shallowRef(initial)
  let fields: ConfigFormNode<ConfigFormValues, string>[] = []
  const setFields = (next: ConfigFormValueSchema): void => {
    fields = next.scopedFields.map(field => ({ id: field.nodeId, field: field.field, component: 'input' }))
  }
  setFields(schema)
  const form = useForm<ConfigFormValues>({
    fields: () => fields,
    values,
    valueSchema: schema,
    ...options,
  })
  return {
    form,
    read: () => values.value,
    replace: (next: ConfigFormValues) => { values.value = next },
    update: (next: ConfigFormValueSchema) => {
      setFields(next)
      form.updateValueSchema(next)
    },
  }
}

async function beforeNextTask<T>(pending: Promise<T>): Promise<T> {
  let timeout!: ReturnType<typeof setTimeout>
  try {
    return await Promise.race([
      pending,
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(() => reject(new Error('Cancelled work did not settle.')), 0)
      }),
    ])
  }
  finally {
    clearTimeout(timeout)
  }
}

describe('form value schema refresh', () => {
  it('treats deep-equal schemas as no-ops for two levels of unkeyed rows', () => {
    let nextId = 0
    const createRowId = vi.fn(() => `stable-${++nextId}`)
    const onChange = vi.fn()
    const scenario = fixture(undefined, undefined, { createRowId, onChange })
    const before = scenario.form.listFieldInstances()
    const rows = scenario.form.listRows('groups')
    const inner = scenario.form.listRows('items', rows[0]!.scope)
    const allocated = createRowId.mock.calls.length
    scenario.update(JSON.parse(JSON.stringify(nestedSchema())) as ConfigFormValueSchema)
    scenario.form.refreshReactions()
    expect(scenario.form.listFieldInstances()).toEqual(before)
    expect(scenario.form.listRows('groups')).toEqual(rows)
    expect(scenario.form.listRows('items', rows[0]!.scope)).toEqual(inner)
    expect(createRowId).toHaveBeenCalledTimes(allocated)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('adds defaults and removes retired fields without recapturing edits or reordered row baselines', async () => {
    const scenario = fixture()
    const { form } = scenario
    const rows = form.listRows('groups')
    const item = form.listFieldInstances('item-name')[1]!
    const removed = form.listFieldInstances('retired')[0]!
    form.setInstanceValue(item.address, 'Edited')
    form.setValue('title', 'Edited title')
    form.setInstanceTouched(item.address)
    form.setInstanceTouched(removed.address)
    form.setErrors({ [item.instanceKey]: ['Keep'], [removed.instanceKey]: ['Drop'] })
    form.moveRow('groups', rows[1]!.rowId, 0)
    const before = form.listFieldInstances('item-name').map(instance => instance.address)
    const schema = nestedSchema()
    schema.scopedFields = schema.scopedFields.filter(field => field.nodeId !== 'retired')
    schema.scopedFields.push(
      { nodeId: 'status', field: 'status', defaultValue: 'draft' },
      { nodeId: 'quantity', field: 'quantity', scopeId: 'items', defaultValue: 3 },
    )
    scenario.update(schema)

    expect(form.listRows('groups').map(row => row.rowId)).toEqual([rows[1]!.rowId, rows[0]!.rowId])
    expect(form.listFieldInstances('item-name').map(instance => instance.address)).toEqual(before)
    expect(form.getInstanceValue(item.address)).toBe('Edited')
    expect(form.getInstanceMeta(item.address)).toEqual({ dirty: true, touched: true })
    expect(form.errors.value).toEqual({ [item.instanceKey]: ['Keep'] })
    expect(form.issues.value[0]?.valuePath).toEqual(['groups', 1, 'items', 1, 'name'])
    expect(form.meta.value.fields).not.toHaveProperty(removed.instanceKey)
    expect(scenario.read()).not.toHaveProperty('retired')
    expect(form.getValue('status')).toBe('draft')
    for (const instance of form.listFieldInstances('quantity')) {
      expect(instance.value).toBe(3)
      expect(form.getInstanceMeta(instance.address)).toEqual({ dirty: false, touched: false })
    }
    form.setValue('status', 'edited status')
    await expect(form.resetForm()).resolves.toBe(true)
    expect(scenario.read()).toEqual({
      title: 'Original',
      extra: 'Unmanaged',
      status: 'draft',
      groups: [
        { name: 'First', items: [{ name: 'One', quantity: 3 }, { name: 'Two', quantity: 3 }] },
        { name: 'Second', items: [{ name: 'Three', quantity: 3 }] },
      ],
    })
    expect(form.meta.value).toMatchObject({ dirty: false, touched: false })
    expect(form.errors.value).toEqual({})
  })

  it('clears renamed instance values and meta even when its node and instance key are unchanged', async () => {
    const scenario = fixture()
    const { form } = scenario
    const item = form.listFieldInstances('item-name')[0]!
    const title = form.listFieldInstances('title')[0]!
    form.setInstanceTouched(item.address)
    form.setInstanceTouched(title.address)
    form.setErrors({ [item.instanceKey]: ['Old name'], [title.instanceKey]: ['Keep title'] })
    const schema = nestedSchema()
    schema.scopedFields[3] = { nodeId: 'item-name', field: 'label', scopeId: 'items', defaultValue: 'New label' }
    scenario.update(schema)
    expect(form.getInstanceKey(item.address)).toBe(item.instanceKey)
    expect(form.getInstanceValue(item.address)).toBe('New label')
    expect(form.getInstanceMeta(item.address)).toEqual({ dirty: false, touched: false })
    expect(form.getInstanceErrors(item.address)).toEqual([])
    expect(form.getInstanceMeta(title.address).touched).toBe(true)
    expect(form.getInstanceErrors(title.address)).toEqual(['Keep title'])
    expect(scenario.read().groups).toEqual([
      { name: 'First', items: [{ label: 'New label' }, { label: 'New label' }] },
      { name: 'Second', items: [{ label: 'New label' }] },
    ])
    await form.resetForm()
    expect(form.getInstanceValue(form.listFieldInstances('item-name')[0]!.address)).toBe('New label')
  })

  it('does not carry values or meta across object scope moves with equal field names', () => {
    const schema: TestValueSchema = {
      scopedFields: [
        { nodeId: 'root-name', field: 'name' },
        { nodeId: 'moving-name', field: 'name', scopeId: 'left' },
        { nodeId: 'right-label', field: 'label', scopeId: 'right' },
      ],
      valueScopes: [
        { nodeId: 'left', field: 'left', kind: 'object' },
        { nodeId: 'right', field: 'right', kind: 'object' },
      ],
    }
    const scenario = fixture(schema, { name: 'Root', left: { name: 'Left', extra: 1 }, right: { label: 'Right' } })
    const moving = scenario.form.listFieldInstances('moving-name')[0]!
    scenario.form.setInstanceTouched(moving.address)
    scenario.form.setErrors({ [moving.instanceKey]: ['Wrong owner'] })
    schema.scopedFields[1] = { nodeId: 'moving-name', field: 'name', scopeId: 'right', defaultValue: 'New owner' }
    scenario.update(schema)
    expect(scenario.read()).toEqual({ name: 'Root', left: { extra: 1 }, right: { label: 'Right', name: 'New owner' } })
    expect(scenario.form.getInstanceMeta(moving.address)).toEqual({ dirty: false, touched: false })
    expect(scenario.form.errors.value).toEqual({})
  })

  it.each(['field', 'kind', 'itemKey', 'nodeId', 'parentId'] as const)('retires descendant identities when an ancestor changes %s', (change) => {
    const schema = nestedSchema()
    const scenario = fixture(schema)
    const retired = scenario.form.listFieldInstances('item-name')[0]!
    const oldRows = scenario.form.listRows('groups').map(row => row.rowId)
    const outer = schema.valueScopes[0]!
    outer.minItems = 1
    if (change === 'field')
      outer.field = 'renamedGroups'
    if (change === 'kind') {
      outer.kind = 'object'
      delete outer.minItems
    }
    if (change === 'itemKey')
      outer.itemKey = 'id'
    if (change === 'nodeId') {
      outer.nodeId = 'new-groups'
      schema.valueScopes[1]!.parentId = 'new-groups'
      schema.scopedFields[2]!.scopeId = 'new-groups'
    }
    if (change === 'parentId') {
      outer.parentId = 'container'
      schema.valueScopes.push({ nodeId: 'container', field: 'container', kind: 'object' })
    }
    schema.valueScopes[1]!.minItems = 1
    schema.scopedFields[3]!.defaultValue = 'Fresh'
    scenario.update(schema)
    expect(() => scenario.form.getInstanceValue(retired.address)).toThrow()
    const fresh = scenario.form.listFieldInstances('item-name')[0]!
    expect(fresh.value).toBe('Fresh')
    expect(fresh.address.scope.some(entry => oldRows.includes(entry.rowId))).toBe(false)
    expect(scenario.form.meta.value.fields).not.toHaveProperty(retired.instanceKey)
  })

  it('never reuses a retired identity returned by a custom factory after a rebuild', () => {
    const schema: ConfigFormValueSchema = {
      scopedFields: [{ nodeId: 'value', field: 'value', scopeId: 'rows', defaultValue: 'Fresh' }],
      valueScopes: [{ nodeId: 'rows', field: 'rows', kind: 'array', minItems: 1 }],
    }
    const createRowId = vi.fn(({ attempt }: { attempt: number }) => attempt === 0 ? 'retired' : 'fresh')
    const scenario = fixture(schema, {}, { createRowId })
    const old = scenario.form.listFieldInstances()[0]!
    schema.valueScopes[0]!.field = 'newRows'
    scenario.update(schema)
    expect(scenario.form.listRows('rows')[0]!.rowId).toBe('fresh')
    expect(() => scenario.form.getInstanceValue(old.address)).toThrow()
    expect(createRowId).toHaveBeenCalledWith(expect.objectContaining({ attempt: 1 }))
  })

  it.each(['missing-owner', 'duplicate', 'cycle', 'maxItems', 'bad-default'] as const)('rejects %s atomically', async (invalid) => {
    const scenario = fixture()
    const { form } = scenario
    const item = form.listFieldInstances('item-name')[0]!
    form.setInstanceValue(item.address, 'Edit')
    form.setInstanceTouched(item.address)
    form.setErrors({ [item.instanceKey]: ['Keep'] })
    const values = form.getValues()
    const instances = form.listFieldInstances()
    const meta = form.meta.value
    const issues = form.issues.value
    const schema = nestedSchema()
    if (invalid === 'missing-owner')
      schema.scopedFields[3]!.scopeId = 'missing'
    if (invalid === 'duplicate')
      schema.scopedFields.push({ nodeId: 'other', field: 'title' })
    if (invalid === 'cycle')
      schema.valueScopes[0]!.parentId = 'items'
    if (invalid === 'maxItems')
      schema.valueScopes[0]!.maxItems = 1
    if (invalid === 'bad-default')
      schema.scopedFields.push({ nodeId: 'bad', field: 'bad', defaultValue: Number.NaN })
    expect(() => form.updateValueSchema(schema)).toThrow()
    expect(form.getValues()).toEqual(values)
    expect(form.listFieldInstances()).toEqual(instances)
    expect(form.meta.value).toEqual(meta)
    expect(form.issues.value).toEqual(issues)
    await form.resetForm()
    expect(form.getValues()).toEqual(initialValues())
  })

  it('cancels pending validation and lifecycle only after a successful schema update', async () => {
    let validationSignal!: AbortSignal
    let lifecycleSignal!: AbortSignal
    let rejectValidation!: (cause: Error) => void
    let rejectLifecycle!: (cause: Error) => void
    const diagnostic = vi.fn()
    // Keep the validator identical while changing only the compiled topology.
    const validator: ConfigFormFieldValidator = (_value, _values, context) => {
      validationSignal = context.signal
      return new Promise<never>((_resolve, reject) => {
        rejectValidation = reject
      })
    }
    const scenario = fixture(undefined, undefined, {
      fields: () => [{ id: 'title', field: 'title', component: 'input', validator }],
      onDiagnostic: diagnostic,
      onLifecycle: (_kind, context) => {
        lifecycleSignal = context.signal
        return new Promise<never>((_resolve, reject) => {
          rejectLifecycle = reject
        })
      },
    })
    const pending = scenario.form.validateField('title')
    const lifecycle = scenario.form.runLifecycle('form.initialize')
    const invalid = nestedSchema()
    invalid.scopedFields[0]!.scopeId = 'missing'
    expect(() => scenario.form.updateValueSchema(invalid)).toThrow()
    expect(validationSignal.aborted).toBe(false)
    expect(lifecycleSignal.aborted).toBe(false)
    scenario.form.updateValueSchema(JSON.parse(JSON.stringify(nestedSchema())) as ConfigFormValueSchema)
    expect(validationSignal.aborted).toBe(false)
    const next = nestedSchema()
    next.scopedFields.push({ nodeId: 'new', field: 'new', defaultValue: 1 })
    scenario.form.updateValueSchema(next)
    expect(validationSignal.aborted).toBe(true)
    expect(lifecycleSignal.aborted).toBe(true)
    await expect(beforeNextTask(pending)).resolves.toBe(false)
    await expect(beforeNextTask(lifecycle)).resolves.toBe(false)
    expect(scenario.form.isValidating.value).toBe(false)
    rejectValidation(new Error('late validation'))
    rejectLifecycle(new Error('late lifecycle'))
    await new Promise<void>(resolve => setTimeout(resolve, 0))
    expect(scenario.form.errors.value).toEqual({})
    expect(diagnostic).not.toHaveBeenCalled()
  })

  it('derives undefined updates and switches flat/scoped meta and submission dynamically', async () => {
    const values = shallowRef<ConfigFormValues>({ title: 'Original', unmanaged: 1 })
    let fields: ConfigFormNode<ConfigFormValues, string>[] = [{ id: 'title', field: 'title', component: 'input' }]
    const onSubmit = vi.fn()
    const form = useForm({
      fields: () => fields,
      values,
      onSubmit,
    })
    const address = { nodeId: 'title', scope: [] }
    form.setValue('title', 'Edited')
    form.setInstanceTouched(address)
    form.setErrors({ title: ['Keep'] })
    fields = [...fields, {
      id: 'details',
      component: 'section',
      valueScope: { field: 'details', kind: 'object' },
      slots: { default: [{ id: 'detail', field: 'detail', component: 'input', defaultValue: 'Default' }] },
    }]
    form.updateValueSchema()
    expect(form.getInstanceMeta(address)).toEqual({ dirty: true, touched: true })
    expect(form.getInstanceErrors(address)).toEqual(['Keep'])
    expect(form.meta.value.fields).not.toHaveProperty('unmanaged')
    expect(values.value).toEqual({ title: 'Edited', unmanaged: 1, details: { detail: 'Default' } })
    await expect(form.handleSubmit()()).resolves.toBe(true)
    expect(onSubmit).toHaveBeenLastCalledWith(values.value)
    fields = [fields[0]!]
    form.updateValueSchema(undefined)
    expect(form.getInstanceKey(address)).toBe('title')
    expect(form.getInstanceMeta(address)).toEqual({ dirty: true, touched: true })
    expect(form.meta.value.fields).toHaveProperty('unmanaged')
    expect(values.value).toEqual({ title: 'Edited', unmanaged: 1 })
    await expect(form.handleSubmit()()).resolves.toBe(true)
    expect(onSubmit).toHaveBeenLastCalledWith({ title: 'Edited' })
    await form.resetForm()
    expect(values.value).toEqual({ title: 'Original', unmanaged: 1 })
  })

  it('re-derives from current fields instead of reusing the constructor schema', () => {
    let fields: ConfigFormNode<ConfigFormValues, string>[] = [{ id: 'old', field: 'old', component: 'input' }]
    const scenario = fixture({ scopedFields: [{ nodeId: 'old', field: 'old' }], valueScopes: [] }, { old: 'Old' }, { fields: () => fields })
    fields = [{ id: 'new', field: 'new', component: 'input', defaultValue: 'New' }]
    scenario.form.updateValueSchema()
    expect(scenario.read()).toEqual({ new: 'New' })
    expect(scenario.form.listFieldInstances().map(instance => instance.address.nodeId)).toEqual(['new'])
  })

  it('keeps undeclared flat field state when adding or removing declared fields', () => {
    const values = shallowRef<ConfigFormValues>({ extra: 'Original', retired: 'Old' })
    let fields: ConfigFormNode<ConfigFormValues, string>[] = [{ id: 'retired', field: 'retired', component: 'input' }]
    const form = useForm({
      fields: () => fields,
      values,
    })
    form.setValue('extra', 'Edited')
    form.setTouched(['extra', 'retired'])
    form.setErrors({ extra: ['Keep'], retired: ['Drop'] })
    fields = [{ id: 'new', field: 'new', component: 'input', defaultValue: 'Default' }]
    form.updateValueSchema()
    expect(values.value).toEqual({ extra: 'Edited', new: 'Default' })
    expect(form.getFieldMeta('extra')).toEqual({ dirty: true, touched: true })
    expect(form.meta.value.fields).not.toHaveProperty('retired')
    expect(form.errors.value).toEqual({ extra: ['Keep'] })
  })

  it('applies a newly declared default to an absent compatible field and its baseline', async () => {
    const schema: TestValueSchema = { scopedFields: [{ nodeId: 'title', field: 'title' }], valueScopes: [] }
    const scenario = fixture(schema, {})
    schema.scopedFields[0]!.defaultValue = 'Default'
    scenario.update(schema)
    expect(scenario.read()).toEqual({ title: 'Default' })
    expect(scenario.form.getFieldMeta('title')).toEqual({ dirty: false, touched: false })
    expect(scenario.form.meta.value.dirty).toBe(false)
    scenario.form.setValue('title', 'Edited')
    await scenario.form.resetForm()
    expect(scenario.read()).toEqual({ title: 'Default' })
  })

  it.each([false, true])('does not reuse stale row queues during an external %s-keyed replacement', (keyed) => {
    const schema: TestValueSchema = {
      scopedFields: [{ nodeId: 'value', field: 'value', scopeId: 'rows' }],
      valueScopes: [{ nodeId: 'rows', field: 'rows', kind: 'array', ...(keyed ? { itemKey: 'id' } : {}) }],
    }
    const scenario = fixture(schema, { rows: [{ id: 'a', value: 'A' }, { id: 'b', value: 'B' }] })
    const old = scenario.form.listFieldInstances()
    scenario.form.setInstanceTouched(old[0]!.address)
    scenario.replace({ rows: [{ id: 'b', value: 'B2' }, { id: 'a', value: 'A2' }] })
    schema.scopedFields.push({ nodeId: 'added', field: 'added', scopeId: 'rows', defaultValue: 1 })
    scenario.update(schema)
    const next = scenario.form.listFieldInstances('value')
    expect(next.map(instance => instance.value)).toEqual(['B2', 'A2'])
    if (keyed) {
      expect(next.map(instance => instance.instanceKey)).toEqual([old[1]!.instanceKey, old[0]!.instanceKey])
      expect(scenario.form.getInstanceMeta(old[0]!.address).touched).toBe(true)
    }
    else {
      expect(next.some(instance => old.some(previous => previous.instanceKey === instance.instanceKey))).toBe(false)
      expect(scenario.form.meta.value.touched).toBe(false)
      expect(() => scenario.form.getInstanceValue(old[0]!.address)).toThrow()
    }
  })
})
