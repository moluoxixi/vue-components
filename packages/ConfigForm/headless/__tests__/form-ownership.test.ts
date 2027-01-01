import type { ConfigFormDefaultSlotContext, ConfigFormFieldSlotContext, ConfigFormNode } from '../index'
import { describe, expect, it, vi } from 'vitest'
import { computed, markRaw, nextTick, ref, shallowReactive, shallowRef } from 'vue'
import { z } from 'zod'
import { useForm } from '../index'
import * as copies from '../src/services/controller-values'
import * as nodes from '../src/utils/node'

const input = { id: 'name', component: 'input', field: 'name' }
const rows = {
  id: 'rows',
  component: 'section',
  valueScope: { kind: 'array' as const, field: 'rows', itemKey: 'id' },
  slots: { default: [{ ...input, required: true }] },
}
const initial = () => ({ rows: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] })

describe('form-owned configuration and host identity', () => {
  it.each(['itemKey', 'reference'])('rejects a persistent duplicate %s without submitting an old snapshot', async (kind) => {
    const values = ref(initial())
    const field = kind === 'itemKey' ? rows : { ...rows, valueScope: { ...rows.valueScope, itemKey: undefined } }
    const save = vi.fn()
    const form = useForm({ fields: [field], values, onSubmit: save })
    const first = form.listRows('rows')[0]!
    values.value.rows.push(kind === 'itemKey' ? { id: 'a', name: '' } : values.value.rows[0]!)
    expect(await form.handleSubmit()()).toBe(false)
    await nextTick()
    expect(() => form.getValues()).toThrow(/duplicate|unique/i)
    expect(await form.handleSubmit()()).toBe(false)
    expect(save).not.toHaveBeenCalled()
    values.value.rows.pop()
    values.value.rows.reverse()
    expect(form.listRows('rows')[1]!.rowId).toBe(first.rowId)
    values.value.rows.sort((a, b) => a.id.localeCompare(b.id))
    expect(form.listRows('rows')[0]!.rowId).toBe(first.rowId)
    expect(await form.handleSubmit()()).toBe(true)
    form.dispose()
  })

  it.each(['normalize', 'reject'])('uses accepted order and invalidations when a computed host can %s a row edit', (mode) => {
    const host = ref(initial())
    const invalidated = vi.fn()
    const values = computed({
      get: () => host.value,
      set: (value) => {
        if (mode === 'normalize')
          host.value = { rows: [...value.rows].sort((a, b) => a.id.localeCompare(b.id)) }
      },
    })
    const form = useForm({ fields: [rows], values, onScopeInvalidated: invalidated })
    const first = form.listFieldInstances('name')[0]!
    const [bound] = form.defineField(first.address)
    const rowId = first.address.scope[0]!.rowId
    form.setInstanceTouched(first.address)
    const result = form.moveRow('rows', rowId, 1)
    expect(result.row).toMatchObject({ rowId, index: 0, value: { id: 'a' } })
    expect(result.path).toEqual(['rows', 0])
    expect(form.listRows('rows')[0]!.rowId).toBe(rowId)
    expect(bound.value).toBe('A')
    if (mode === 'normalize') {
      bound.value = 'Edited'
      expect(host.value.rows.map(row => row.name)).toEqual(['Edited', 'B'])
    }
    else {
      form.removeRow('rows', rowId)
      expect(form.getInstanceValue(first.address)).toBe('A')
      expect(form.getInstanceMeta(first.address).touched).toBe(true)
    }
    expect(invalidated).not.toHaveBeenCalled()
    form.dispose()
  })

  it.each(['initial', 'schema', 'external', 'in-place'])('observes the host order when %s defaults write to a computed host', async (phase) => {
    const host = ref<ReturnType<typeof initial> & { title?: string }>({
      ...initial(),
      ...(phase === 'external' || phase === 'in-place' ? { title: 'Present' } : {}),
    })
    const values = computed({
      get: () => host.value,
      set: value => host.value = { ...value, rows: [...value.rows].sort((a, b) => b.id.localeCompare(a.id)) },
    })
    const withDefault = ref(phase !== 'schema')
    const save = vi.fn()
    const form = useForm({
      values,
      fields: () => withDefault.value ? [rows, { id: 'title', component: 'input', field: 'title', defaultValue: 'New' }] : [rows],
      onSubmit: save,
    })
    const first = form.listFieldInstances('name')[0]!
    if (phase === 'schema')
      withDefault.value = true
    if (phase === 'external')
      host.value = initial()
    if (phase === 'in-place')
      delete host.value.title
    const [name] = form.defineField(first.address)
    expect(name.value).toBe(phase === 'initial' ? 'B' : 'A')
    expect(host.value.rows[0]!.id).toBe('b')
    expect(form.getValues()).toEqual(host.value)
    expect(await form.handleSubmit()()).toBe(true)
    expect(save).toHaveBeenCalledWith(host.value)
    form.dispose()
  })

  it.each(['display', 'same', 'bind'])('keeps async submission active on %s updates', async (change) => {
    let finish!: () => void
    const validator = vi.fn(() => new Promise<void>((resolve) => {
      finish = resolve
    }))
    const fields = shallowRef([{ ...input, label: 'Name', validator }])
    const form = useForm({ initialValues: { name: 'A' }, fields: () => fields.value })
    const save = vi.fn()
    const pending = form.handleSubmit(save)()
    if (change === 'bind')
      form.bindField('name')
    else
      fields.value = [{ ...fields.value[0]!, label: change === 'same' ? 'Name' : 'Updated' }]
    finish()
    expect(await pending).toBe(true)
    expect(save).toHaveBeenCalledOnce()
    expect(validator).toHaveBeenCalledOnce()
    form.dispose()
  })

  it.each(['visible', 'disabled', 'readonly'] as const)('inherits scoped ancestor %s on bindings, validation and submission', async (flag) => {
    const form = useForm({
      initialValues: { rows: [{ id: 'a', name: '' }] },
      fields: [rows],
      reactionProjection: () => ({ states: { rows: { [flag]: flag !== 'visible' } } }),
    })
    const { address } = form.listFieldInstances('name')[0]!
    const control = form.bindField(address)
    expect(control.value[flag === 'visible' ? 'hidden' : flag]).toBe(true)
    ;(control.value['onUpdate:modelValue'] as (value: string) => void)('blocked')
    expect(form.getInstanceValue(address)).toBe('')
    const save = vi.fn()
    expect(await form.handleSubmit(save)()).toBe(true)
    expect(save).toHaveBeenCalledWith({ rows: [flag === 'readonly' ? { id: 'a', name: '' } : { id: 'a' }] })
    form.dispose()
  })

  it.each([false, Promise.resolve(false)])('respects a renderer lifecycle veto (%s)', async (veto) => {
    const form = useForm({ initialValues: { name: 'A' }, fields: [input] })
    form.connectRenderer({ onLifecycle: kind => kind === 'form.beforeSubmit' ? veto : undefined })
    const save = vi.fn()
    expect(await form.handleSubmit(save)()).toBe(false)
    expect(save).not.toHaveBeenCalled()
    form.dispose()
  })

  it('rejects a read-only host and protects nested raw values', () => {
    const host = shallowRef({ item: markRaw({ name: 'Ada' }) })
    const form = useForm({ values: host })
    const view = form.values.value.item
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      Reflect.set(view, 'name', 'Grace')
      expect(host.value.item.name).toBe('Ada')
      expect(form.meta.value.dirty).toBe(false)
      // @ts-expect-error a read-only computed cannot be a form write target
      expect(() => useForm({ values: computed(() => host.value) })).toThrow(/writable|readonly/i)
    }
    finally {
      vi.restoreAllMocks()
      form.dispose()
    }
  })

  it.each(['required', 'schema', 'validator'])('only copies the full form for a cross-field validator (%s)', async (rule) => {
    const form = useForm({
      initialValues: { name: 'Ada', unrelated: [1, 2] },
      fields: [{ ...input, ...rule === 'required' ? { required: true } : rule === 'schema' ? { schema: z.string() } : { validator: () => undefined } }],
    })
    const copy = vi.spyOn(copies, 'cloneControllerValue')
    try {
      expect(await form.validateField('name')).toBe(true)
      expect(copy.mock.calls.filter(([value]) => value && typeof value === 'object' && Object.hasOwn(value, 'unrelated'))).toHaveLength(rule === 'validator' ? 1 : 0)
    }
    finally {
      copy.mockRestore()
      form.dispose()
    }
  })

  it('registers defaulted roots in linear work and resets their baselines', async () => {
    const fields: ConfigFormNode[] = []
    const form = useForm<Record<string, unknown>>({ initialValues: {}, fields })
    const collect = vi.spyOn(nodes, 'collectAllConfigFormFields')
    try {
      const bindings = Array.from({ length: 32 }, (_, index) => form.defineField(`f${index}`, { defaultValue: index })[0])
      expect(bindings.map(field => field.value)).toEqual(Array.from({ length: 32 }, (_, index) => index))
      expect(collect.mock.calls.reduce((sum, [tree]) => sum + tree.length, 0)).toBeLessThanOrEqual(32 * 4)
      expect(form.meta.value.dirty).toBe(false)
      bindings[0]!.value = 22
      await form.resetForm()
      expect(bindings[0]!.value).toBe(0)
    }
    finally {
      collect.mockRestore()
      form.dispose()
    }
  })
})

function checkSlotView(slot: ConfigFormDefaultSlotContext<{ name: string }> | ConfigFormFieldSlotContext<{ name: string }>) {
  // @ts-expect-error the slot model is a read-only form view
  slot.model.name = 'Grace'
}
void checkSlotView

it('blocks row changes at the same scoped ancestor boundary used by controls', () => {
  const locked = ref(true)
  const form = useForm({
    fields: [rows],
    initialValues: initial(),
    reactionProjection: () => ({ states: { rows: { disabled: locked.value } } }),
  })
  const id = form.listRows('rows')[0]!.rowId
  expect(() => form.appendRow('rows')).toThrow(/locked/i)
  expect(() => form.insertRow('rows', 0)).toThrow(/locked/i)
  expect(() => form.moveRow('rows', id, 1)).toThrow(/locked/i)
  expect(() => form.removeRow('rows', id)).toThrow(/locked/i)
  expect(() => form.duplicateRow('rows', id)).toThrow(/locked/i)
  expect(form.getValues()).toEqual(initial())
  locked.value = false
  form.moveRow('rows', id, 1)
  expect(form.listRows('rows')[1]!.rowId).toBe(id)
  form.dispose()
})

it('retains unkeyed child addresses when a host sorts keyed parents and normalizes other values', () => {
  const host = ref({
    title: 'before',
    rows: initial().rows.map(row => ({ ...row, items: [{ detail: row.name }] })),
  })
  const values = computed({
    get: () => host.value,
    set: value => host.value = { title: 'after', rows: [...value.rows].sort((a, b) => a.id.localeCompare(b.id)) },
  })
  const onScopeInvalidated = vi.fn()
  const form = useForm({
    values,
    onScopeInvalidated,
    fields: [{
      ...rows,
      slots: { default: [{
        id: 'items',
        component: 'section',
        valueScope: { kind: 'array', field: 'items' },
        slots: { default: [{ id: 'detail', field: 'detail', component: 'input' }] },
      }] },
    }],
  })
  const first = form.listFieldInstances('detail')[0]!
  const [value] = form.defineField(first.address)
  form.moveRow('rows', first.address.scope[0]!.rowId, 1)
  expect(value.value).toBe('A')
  value.value = 'Edited'
  expect(host.value.rows.map(row => row.items[0]?.detail)).toEqual(['Edited', 'B'])
  expect(onScopeInvalidated).not.toHaveBeenCalled()
  form.dispose()
})

it('only cancels a pending submit when manual registration changes effective rules', async () => {
  const gate = Promise.withResolvers<void>()
  const form = useForm({ initialValues: { name: 'A' }, fields: [{ ...input, required: true, validator: () => gate.promise }] })
  const pending = form.handleSubmit()()
  form.defineField('name', { required: true })
  gate.resolve()
  expect(await pending).toBe(true)
  const another = form.handleSubmit()()
  form.defineField('name', { disabled: true })
  expect(await another).toBe(false)
  form.dispose()
})

it.each(['new', 'compiled', 'bound'])('settles batched %s roots before the first submit and keeps their reset baseline', async (kind) => {
  const save = vi.fn()
  const valueSchema = {
    scopedFields: [
      { nodeId: 'label', field: 'name', scopeId: 'rows' },
      ...(kind === 'new' ? [] : [{ nodeId: 'title', field: 'title' }]),
    ],
    valueScopes: [{ nodeId: 'rows', ...rows.valueScope }],
  }
  const form = useForm<{ title?: string, rows: { name: string, id: string }[] }>({
    fields: [
      { ...rows, slots: { default: [{ ...input, id: 'label' }] } },
      ...(kind === 'bound' ? [{ ...input, field: 'title', id: 'title' }] : []),
    ],
    initialValues: initial(),
    valueSchema,
  })
  const rowId = form.listRows('rows')[0]!.rowId
  const [title] = form.defineField('title', { defaultValue: 'New', required: true })
  expect(await form.handleSubmit(save)()).toBe(true)
  expect(save).toHaveBeenCalledExactlyOnceWith({ ...initial(), title: 'New' })
  expect(form.meta.value.dirty).toBe(false)
  expect(form.listRows('rows')[0]!.rowId).toBe(rowId)
  title.value = 'Edited'
  await form.resetForm('title')
  expect(title.value).toBe('New')
  expect(form.listRows('rows')[0]!.rowId).toBe(rowId)
  form.dispose()
})

describe('effective field configuration', () => {
  it.each([false, true])('applies only defined manual rules and keeps configured protection (scoped %s)', async (scoped) => {
    const form = useForm<Record<string, unknown>>({
      initialValues: { name: 'private', code: 'private', title: '', ...(scoped ? { rows: [] } : {}) },
      fields: [
        { ...input, hidden: true },
        { ...input, id: 'code', field: 'code', disabled: true },
        { ...input, id: 'title', field: 'title', required: true },
        ...(scoped ? [{ ...rows, slots: { default: [{ ...input, id: 'child' }] } }] : []),
      ],
    })
    form.defineField('name', { hidden: undefined })
    form.bindField('code', { disabled: undefined })
    form.defineField('title', { required: false })
    const save = vi.fn()
    expect(await form.handleSubmit(save)()).toBe(true)
    expect(save).toHaveBeenCalledExactlyOnceWith({ title: '', ...(scoped ? { rows: [] } : {}) })
    form.dispose()
  })

  it('compares the merged rule while validation is pending, including roots in nested slots', async () => {
    const gate = Promise.withResolvers<void>()
    const required = ref(false)
    const validator = () => gate.promise
    const form = useForm({
      initialValues: { name: 'A' },
      fields: () => [{ id: 'box', component: 'section', slots: { default: [{ ...input, required: required.value, validator }] } }],
    })
    form.defineField('name', { required: true })
    const pending = form.handleSubmit()()
    required.value = true
    gate.resolve()
    expect(await pending).toBe(true)
    form.dispose()
  })

  it('aligns reset and dirty state for a default registered after an empty configured field', async () => {
    const form = useForm<{ name?: string }>({ initialValues: {}, fields: [input] })
    const [name] = form.defineField('name', { defaultValue: 'Ada' })
    expect(name.value).toBe('Ada')
    expect(form.getFieldMeta('name').dirty).toBe(false)
    name.value = 'Edited'
    expect(form.getFieldMeta('name').dirty).toBe(true)
    await form.resetForm()
    expect(name.value).toBe('Ada')
    expect(form.meta.value.fields.name?.dirty).toBe(false)
    expect(form.meta.value.dirty).toBe(false)
    form.dispose()
  })

  it('keeps manual roots, errors and reset baselines when explicitly refreshing a compiled schema', async () => {
    const schema = { valueScopes: [{ nodeId: 'rows', ...rows.valueScope }], scopedFields: [{ nodeId: 'name', field: 'name', scopeId: 'rows' }] }
    const form = useForm({ initialValues: { ...initial(), title: 'Initial' }, fields: [rows], valueSchema: schema })
    const [title] = form.defineField('title', { required: true })
    const { instanceKey } = form.listFieldInstances('title')[0]!
    title.value = 'Edit'
    form.setTouched('title')
    form.setErrors({ [instanceKey]: ['keep'] })
    form.updateValueSchema(structuredClone(schema))
    expect(form.getValues().title).toBe('Edit')
    expect(title.value).toBe('Edit')
    expect(form.getFieldMeta('title')).toEqual({ dirty: true, touched: true })
    expect(form.errors.value[instanceKey]).toEqual(['keep'])
    await form.resetForm()
    expect(title.value).toBe('Initial')
    form.dispose()
  })

  it('keeps the accepted explicit topology when registering another root', () => {
    const form = useForm<Record<string, unknown>>({ initialValues: { title: 'Initial', extra: 'Other' }, fields: [input] })
    const schema = { valueScopes: [], scopedFields: [{ nodeId: 'name', field: 'name' }, { nodeId: 'server', field: 'title' }] }
    form.updateValueSchema(schema)
    const [extra] = form.defineField('extra')
    expect(extra.value).toBe('Other')
    expect(form.getValues().title).toBe('Initial')
    expect(form.listFieldInstances('server')).toHaveLength(1)
    form.dispose()
  })

  it('rejects ambiguous node identities before they can address another field', () => {
    expect(() => useForm({
      initialValues: { name: 'A', other: 'B' },
      fields: [input, { ...input, field: 'other' }],
    })).toThrow(/duplicate|more than once/i)
  })
})

it.each([false, true])('settles in-place topology changes and manual roots before the first submit (scoped %s)', async (scoped) => {
  const fields = shallowReactive<ConfigFormNode[]>([input, ...(scoped ? [{ ...rows, slots: {} }] : [])])
  const form = useForm<Record<string, unknown>>({
    fields: () => fields,
    initialValues: { name: 'Ada', ...(scoped ? { rows: [] } : {}) },
  })
  const save = vi.fn()
  fields.push({ id: 'title', field: 'title', component: 'input', defaultValue: 'First' })
  form.defineField('name', { required: true })
  expect(await form.handleSubmit(save)()).toBe(true)
  expect(save).toHaveBeenCalledWith(expect.objectContaining({ title: 'First' }))
  fields.splice(0, 1)
  fields.push({ id: 'note', field: 'note', component: 'input', defaultValue: 'Next' })
  expect(await form.handleSubmit(save)()).toBe(true)
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Ada', note: 'Next' }))
  form.dispose()
})

it.each([false, true])('captures the first manual default as the reset baseline (scoped %s)', async (scoped) => {
  const form = useForm<Record<string, unknown>>({ initialValues: scoped ? { rows: [] } : {}, fields: scoped ? [rows] : [] })
  const [title] = form.defineField('title', { defaultValue: 'First' })
  expect(title.value).toBe('First')
  title.value = 'Edited'
  form.defineField('title', { defaultValue: 'Later' })
  expect(title.value).toBe('Edited')
  await form.resetForm('title')
  expect(title.value).toBe('First')
  expect(form.getFieldMeta('title').dirty).toBe(false)
  form.dispose()
})

it.each([false, true])('retains the policy and node id of declared roots missing from a compiled scope (manual %s)', async (manual) => {
  const schema = { valueScopes: [{ nodeId: 'rows', ...rows.valueScope }], scopedFields: [{ nodeId: 'name', field: 'name', scopeId: 'rows' }] }
  const fields = shallowRef<ConfigFormNode[]>([rows])
  const form = useForm<Record<string, unknown>>({
    initialValues: { ...initial(), title: 'private' },
    fields: () => fields.value,
    valueSchema: schema,
  })
  const title = manual ? form.defineField('title')[0] : undefined
  const first = form.listRows('rows')[0]!
  fields.value = [rows, {
    id: 'box',
    component: 'div',
    slots: { default: [{ id: 'title-node', field: 'title', component: 'input', hidden: true }] },
  }]
  const save = vi.fn()
  expect(await form.handleSubmit(save)()).toBe(true)
  expect(save).toHaveBeenCalledExactlyOnceWith(initial())
  expect(form.listFieldInstances('title-node')).toHaveLength(1)
  if (title)
    expect(title.value).toBe('private')
  expect(form.listRows('rows')[0]!.rowId).toBe(first.rowId)
  expect(schema.scopedFields).toHaveLength(1)
  form.dispose()
})

it('does not restart a pending validator for an equivalent manual reaction list', async () => {
  const gate = Promise.withResolvers<void>()
  const form = useForm({
    initialValues: { name: 'A' },
    fields: [{ ...input, reactions: [], validator: () => gate.promise }],
  })
  const result = form.handleSubmit()()
  form.defineField('name', { reactions: [] })
  gate.resolve()
  expect(await result).toBe(true)
  form.dispose()
})

it.each(['derived', 'compiled'])('invalidates the old submit if a %s schema refresh changes effective rules', async (kind) => {
  const gate = Promise.withResolvers<void>()
  const validator = () => gate.promise
  const schema = kind === 'compiled' ? { valueScopes: [], scopedFields: [{ nodeId: 'name', field: 'name' }] } : undefined
  let hidden = false
  const form = useForm({
    initialValues: { name: 'private' },
    fields: () => [{ ...input, validator, hidden }],
    valueSchema: schema,
  })
  const save = vi.fn()
  const pending = form.handleSubmit(save)()
  hidden = true
  form.updateValueSchema(schema)
  gate.resolve()
  expect(await pending).toBe(false)
  expect(save).not.toHaveBeenCalled()
  expect(await form.handleSubmit(save)()).toBe(true)
  expect(save).toHaveBeenCalledExactlyOnceWith({})
  form.dispose()
})

it('keeps an identical schema and validator active and cancels a replacement validator', async () => {
  const gate = Promise.withResolvers<void>()
  const schema = { valueScopes: [], scopedFields: [{ nodeId: 'name', field: 'name' }] }
  let validator = () => gate.promise
  const form = useForm({
    initialValues: { name: 'A' },
    fields: () => [{ ...input, validator }],
    valueSchema: schema,
  })
  const save = vi.fn()
  const pending = form.handleSubmit(save)()
  form.updateValueSchema(structuredClone(schema))
  expect(form.isValidating.value).toBe(true)
  validator = async () => {}
  form.updateValueSchema(structuredClone(schema))
  expect(form.isValidating.value).toBe(false)
  gate.resolve()
  expect(await pending).toBe(false)
  expect(save).not.toHaveBeenCalled()
  form.dispose()
})

describe('conditions while validation is pending', () => {
  it.each(['hidden', 'visible', 'disabled', 'required'] as const)('rejects submission when a stable %s condition changes its result', async (key) => {
    const flag = ref(key === 'visible')
    const gate = Promise.withResolvers<void>()
    const save = vi.fn()
    const form = useForm({
      fields: [{ ...input, [key]: () => flag.value }, { ...input, id: 'gate', field: 'gate', validator: () => gate.promise }],
      initialValues: { name: key === 'required' ? '' : 'private', gate: 'A' },
    })
    const pending = form.handleSubmit(save)()
    flag.value = !flag.value
    gate.resolve()
    expect(await pending).toBe(false)
    expect(save).not.toHaveBeenCalled()
    expect(await form.handleSubmit(save)()).toBe(key !== 'required')
    if (key !== 'required')
      expect(save).toHaveBeenCalledExactlyOnceWith({ gate: 'A' })
    form.dispose()
  })

  it('drops stale issues and rechecks a row container before invoking the submit handler', async () => {
    const locked = ref(false)
    const gate = Promise.withResolvers<string>()
    const save = vi.fn()
    const form = useForm({
      initialValues: initial(),
      fields: [{
        ...rows,
        props: { disabled: () => locked.value },
        slots: { default: [{ ...input, validator: () => gate.promise }] },
      }],
    })
    const pending = form.validateInstance(form.listFieldInstances('name')[0]!.address)
    locked.value = true
    gate.resolve('outdated')
    expect(await pending).toBe(false)
    expect(form.errors.value).toEqual({})
    expect(await form.handleSubmit(save)()).toBe(true)
    expect(save).toHaveBeenCalledExactlyOnceWith({ rows: [{ id: 'a' }, { id: 'b' }] })
    form.dispose()
  })

  it('preserves pending validation when dynamic predicates keep the same effective flags', async () => {
    const limit = ref(1)
    const gate = Promise.withResolvers<void>()
    const form = useForm({
      initialValues: { name: 'Ada' },
      fields: [{ ...input, required: () => limit.value > 0, validator: () => gate.promise }],
    })
    const pending = form.handleSubmit()()
    limit.value = 2
    gate.resolve()
    expect(await pending).toBe(true)
    form.dispose()
  })

  it('checks the effective policy again after awaited submit hooks', async () => {
    let hidden = false
    const save = vi.fn()
    const form = useForm({
      initialValues: { name: 'private' },
      fields: [{ ...input, hidden: () => hidden }],
      onLifecycle(kind) {
        if (kind === 'form.submit')
          hidden = true
      },
    })
    expect(await form.handleSubmit(save)()).toBe(false)
    expect(save).not.toHaveBeenCalled()
    form.dispose()
  })
})

it('evaluates one row and its ancestors after reorder without visiting other fields or siblings', async () => {
  const parent = vi.fn(() => false)
  const required = vi.fn(() => true)
  const unrelated = vi.fn(() => true)
  const values = ref(initial())
  const form = useForm({
    values,
    fields: [{
      ...rows,
      props: { disabled: parent },
      slots: { default: [{ ...input, required }, { ...input, field: 'other', id: 'other', visible: unrelated }] },
    }],
  })
  const { address, instanceKey } = form.listFieldInstances('name')[0]!
  form.setInstanceValue(address, '')
  values.value.rows.reverse()
  await nextTick()
  parent.mockClear()
  required.mockClear()
  unrelated.mockClear()
  expect(await form.validateInstance(address)).toBe(false)
  expect(form.errors.value[instanceKey]).toEqual(['必填'])
  expect(form.issues.value[0]?.valuePath).toEqual(['rows', 1, 'name'])
  expect(parent).toHaveBeenCalledTimes(2)
  expect(required).toHaveBeenCalledTimes(2)
  expect(unrelated).not.toHaveBeenCalled()
  form.dispose()
})

describe('field execution across configuration and callback changes', () => {
  it.each(['array', 'getter', 'slots'])('observes untracked structure changes before validation and submit (%s)', async (source) => {
    const fields: ConfigFormNode[] = [input, { ...input, id: 'private', field: 'private' }]
    const nodes = source === 'slots' ? shallowReactive([{ id: 'box', component: 'section', slots: { default: fields } }]) : fields
    const save = vi.fn()
    const form = useForm<Record<string, unknown>>({
      fields: source === 'getter' ? () => nodes : nodes,
      initialValues: { name: 'Ada', private: 'omit', email: '' },
      onSubmit: save,
    })
    fields.push({ ...input, id: 'email', field: 'email', required: true })
    expect(await form.validate()).toBe(false)
    expect(form.errors.value.email).toHaveLength(1)
    expect(await form.handleSubmit()()).toBe(false)
    expect(save).not.toHaveBeenCalled()
    fields.pop()
    fields[1] = { ...input, id: 'private', field: 'private', hidden: true }
    expect(await form.handleSubmit()()).toBe(true)
    expect(save).toHaveBeenCalledExactlyOnceWith({ name: 'Ada' })
    fields.pop()
    expect(form.listFieldInstances('private')).toEqual([])
    expect(await form.handleSubmit()()).toBe(true)
    expect(save).toHaveBeenLastCalledWith({ name: 'Ada' })
    form.dispose()
  })

  it('rejects a stale snapshot when plain definitions change in an awaited hook', async () => {
    const fields = [input]
    const save = vi.fn()
    const form = useForm({
      fields,
      initialValues: { name: 'private' },
      onLifecycle(kind) {
        if (kind === 'form.submit')
          fields.pop()
      },
    })
    expect(await form.handleSubmit(save)()).toBe(false)
    expect(save).not.toHaveBeenCalled()
    form.dispose()
  })

  it.each(['onChange', 'onFieldChange'] as const)('retires the address synchronously removed by %s', (event) => {
    for (const scoped of [true, false]) {
      const fields = shallowReactive<ConfigFormNode[]>([scoped ? rows : input])
      let removed = false
      const form = useForm<Record<string, unknown>>({
        initialValues: scoped ? initial() : { name: 'A' },
        fields,
        [event]() {
          if (removed)
            return
          removed = true
          if (scoped)
            form.removeRow('rows', form.listRows('rows')[0]!.rowId)
          else
            fields.splice(0, 1)
        },
      })
      const { address } = form.listFieldInstances('name')[0]!
      const binding = form.bindField(address)
      const write = binding.value['onUpdate:modelValue'] as (value: string) => void
      expect(() => write('remove')).not.toThrow()
      expect(form.listFieldInstances('name').map(i => i.value)).toEqual(scoped ? ['B'] : [])
      expect(() => form.getInstanceValue(address)).toThrow()
      form.dispose()
    }
  })

  it.each(['key', 'address'])('keeps the latest projection when a scoped %s update reenters the form', async (target) => {
    const form = useForm<Record<string, unknown>>({
      initialValues: { rows: [], source: 'A', enabled: false, note: '' },
      fields: [
        rows,
        { ...input, id: 'source', field: 'source', required: true, validateOn: 'change' },
        { ...input, id: 'note', field: 'note' },
        { ...input, id: 'enabled', field: 'enabled', reactions: [{
          id: 'require-note',
          when: { kind: 'compare', operator: 'eq', left: { kind: 'field', field: 'enabled' }, right: { kind: 'literal', value: true } },
          then: [{ kind: 'setState', target: 'note', state: { required: true } }],
        }] },
      ],
      onFieldChange({ field }) {
        if (field === 'source')
          form.setValue('enabled', true)
      },
    })
    const binding = form.bindField(target === 'key' ? 'source' : { nodeId: 'source', scope: [] })
    const write = binding.value['onUpdate:modelValue'] as (value: string) => void
    write('B')
    expect(form.getReactionState('note').required).toBe(true)
    expect(await form.validateField('note')).toBe(false)
    expect(await form.validate()).toBe(false)
    form.dispose()
  })
})

it('checks a directly validated field against current plain and nested definitions', async () => {
  const fields: ConfigFormNode[] = [input]
  const form = useForm<Record<string, unknown>>({
    fields: [{ id: 'box', component: 'section', slots: { default: fields } }],
    initialValues: { name: '', email: '' },
  })
  const address = { nodeId: input.id, scope: [] }
  fields[0] = { ...input, required: true }
  expect(await form.validateInstance(address)).toBe(false)
  fields[0] = { ...input, required: true, hidden: true }
  expect(await form.validateField('name')).toBe(true)
  fields.push({ ...input, id: 'email', field: 'email', required: true })
  expect(await form.validateField('email')).toBe(false)
  fields.pop()
  expect(await form.validateField('email')).toBe(true)
  form.dispose()
})

it.each(['blur', 'commit'])('stops a %s event if touching its row retires it', (event) => {
  let first = true
  const form = useForm({
    initialValues: initial(),
    fields: [rows],
    onMetaChange(meta) {
      if (meta.touched && first) {
        first = false
        form.removeRow('rows', form.listRows('rows')[0]!.rowId)
      }
    },
  })
  const binding = form.bindField(form.listFieldInstances('name')[0]!.address, { trigger: 'commit', blurTrigger: event })
  const send = binding.value[event === 'blur' ? 'onBlur' : 'onCommit'] as (v: string) => void
  expect(() => send('stale')).not.toThrow()
  expect(form.getValues().rows).toEqual([{ id: 'b', name: 'B' }])
  form.dispose()
})

it('rechecks inherited plain rules after merging a manual field declaration', async () => {
  const name = { ...input, hidden: false }
  const form = useForm({ fields: [name], initialValues: { name: '' } })
  form.defineField('name', { required: true })
  expect(await form.validateField('name')).toBe(false)
  name.hidden = true
  expect(await form.validateField('name')).toBe(true)
  expect(await form.validate()).toBe(true)
  expect(form.errors.value).toEqual({})
  form.dispose()
})
