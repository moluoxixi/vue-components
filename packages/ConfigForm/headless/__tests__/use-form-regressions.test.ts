import type { ConfigFormNode } from '../index'
import { describe, expect, it, vi } from 'vitest'
import { computed, effectScope, isReadonly, nextTick, ref, shallowRef, watch } from 'vue'
import { z } from 'zod'
import { useForm } from '../index'
import * as controllerValues from '../src/services/controller-values'
import * as nodes from '../src/utils/node'

const nameField = { id: 'name', field: 'name', component: 'input' }
const rowField = { id: 'label', field: 'label', component: 'input' }
const rows = {
  id: 'rows',
  component: 'section',
  valueScope: { field: 'rows', kind: 'array' as const },
  slots: { default: [rowField] },
}
const initial = () => ({ name: 'Ada', rows: [{ label: 'First' }] })
const sparse: number[] = []
sparse[1] = 1

describe('field identity and host ownership', () => {
  it.each(['late root', 'unrelated nested id'])('keeps manual values, meta and reset baseline after %s', async (scenario) => {
    const host = ref(initial())
    const fields = shallowRef<ConfigFormNode<ReturnType<typeof initial>>[]>([rows])
    const form = useForm({ values: host, fields: () => fields.value })
    const [name] = form.defineField('name', { required: true })
    const address = form.listFieldInstances('name')[0]!.address
    const [byAddress] = form.defineField(address)
    const committed = form.bindField(address, { trigger: 'commit' }).value.onCommit as (value: string) => void
    const row = form.listRows('rows')[0]!
    name.value = 'Edited'
    form.setTouched('name')
    fields.value = scenario === 'late root'
      ? [rows, { ...nameField, id: 'loaded-name' }]
      : [{ ...rows, slots: { default: [rowField, { ...nameField, field: 'other' }] } }]
    expect(host.value.name).toBe('Edited')
    expect(name.value).toBe('Edited')
    expect(byAddress.value).toBe('Edited')
    expect(form.getFieldMeta('name')).toEqual({ dirty: true, touched: true })
    expect(form.listRows('rows')[0]!.rowId).toBe(row.rowId)
    expect(form.listFieldInstances().filter(item => item.field === 'name')).toHaveLength(1)
    committed('Updated')
    expect(host.value.name).toBe('Updated')
    fields.value = [rows]
    expect(name.value).toBe('Updated')
    expect(byAddress.value).toBe('Updated')
    await form.resetForm()
    expect(host.value).toEqual(initial())
    form.dispose()
  })

  it.each([
    ['File', new File(['text'], 'note.txt')],
    ['Blob', new Blob(['text'])],
    ['shared Date', Array.from({ length: 2 }).fill(new Date(0))],
    ['sparse array', sparse],
  ] as const)('validates a flat host after an external %s replacement', async (_, extra) => {
    const host = shallowRef<{ name: string, extra: unknown }>({ name: 'Ada', extra: null })
    const save = vi.fn()
    const controller = useForm({
      fields: () => [{ ...nameField, required: true }],
      values: host,
      onSubmit: save,
    })
    host.value = { name: 'Edited', extra }
    expect(await controller.validateField('name')).toBe(true)
    expect(await controller.validate()).toBe(true)
    expect(await controller.handleSubmit()()).toBe(true)
    expect(save).toHaveBeenCalledExactlyOnceWith({ name: 'Edited' })
    controller.dispose()
  })

  it('rejects an in-flight validation after a different file of equal size replaces the input', async () => {
    const first = new File(['a'], 'a.txt')
    const host = shallowRef({ name: 'Ada', file: first })
    const late = Promise.withResolvers<void>()
    const controller = useForm({
      values: host,
      fields: () => [{ ...nameField, validator: () => late.promise }],
    })
    const pending = controller.validate()
    expect(controller.getValues().file.name).toBe('a.txt')
    host.value = { name: 'Ada', file: new File(['b'], 'a.txt') }
    late.resolve()
    expect(await pending).toBe(false)
    controller.dispose()
  })

  it('distinguishes a synchronous echo from an independent replacement of equal rows', () => {
    const host = ref(initial())
    const lifecycle = vi.fn()
    const form = useForm({
      fields: [nameField, rows],
      values: host,
      onLifecycle: lifecycle,
      onChange: next => host.value = next,
    })
    const item = form.listFieldInstances('label')[0]!
    const [label] = form.defineField(item.address)
    form.setInstanceTouched(item.address)
    form.setErrors({ [item.instanceKey]: ['server'] })
    form.setValue('name', 'Edited')
    expect(form.listFieldInstances('label')[0]!.address).toEqual(item.address)
    expect(form.getInstanceMeta(item.address).touched).toBe(true)
    expect(form.getInstanceErrors(item.address)).toEqual(['server'])
    expect(lifecycle).toHaveBeenCalledOnce()
    label.value = 'Second'
    expect(host.value.rows[0]!.label).toBe('Second')
    host.value = form.getValues()
    expect(form.listFieldInstances('label')[0]!.address).not.toEqual(item.address)
    expect(label.value).toBeUndefined()
    form.dispose()
  })

  it('rejects late row operations and ignores late blur after disposal', async () => {
    const host = ref(initial())
    const scope = effectScope()
    const changed = vi.fn()
    const form = scope.run(() => useForm({
      values: host,
      fields: [nameField, rows],
      onChange: changed,
      onMetaChange: changed,
    }))!
    const [, attrs] = form.defineField('name')
    const blur = attrs.value.onBlur as () => unknown
    const id = form.listRows('rows')[0]!.rowId
    scope.stop()
    const replacement = { name: 'Other', rows: [] }
    host.value = replacement
    await blur()
    form.setTouched(true)
    expect(changed).not.toHaveBeenCalled()
    expect(() => form.appendRow('rows', {})).toThrow(/disposed/)
    expect(() => form.insertRow('rows', 0, {})).toThrow(/disposed/)
    expect(() => form.duplicateRow('rows', id)).toThrow(/disposed/)
    expect(() => form.moveRow('rows', id, 0)).toThrow(/disposed/)
    expect(() => form.removeRow('rows', id)).toThrow(/disposed/)
    expect(host.value).toEqual(replacement)
    expect(changed).not.toHaveBeenCalled()
  })

  it('overlays a configured field in another field’s static slot exactly once', async () => {
    const form = useForm({
      initialValues: { name: '', parent: '' },
      fields: [{ id: 'parent', component: 'input', field: 'parent', slots: { suffix: nameField } }],
    })
    const [name, attrs] = form.defineField('name', { required: true })
    expect(form.listFieldInstances('name')).toHaveLength(1)
    expect(attrs.value['aria-required']).toBe(true)
    expect(await form.validate()).toBe(false)
    name.value = 'Bob'
    expect(await form.validate()).toBe(true)
    form.dispose()
  })
})

describe('shared model and validation', () => {
  it.each(['local', 'ref', 'echo'] as const)('publishes one binding update per %s edit', (kind) => {
    const host = ref(initial())
    const form = useForm({
      ...(kind === 'local' ? { initialValues: initial() } : { values: host }),
      onChange: kind === 'echo' ? next => host.value = next : undefined,
      fields: [nameField],
    })
    const [name, attrs] = form.defineField('name')
    const bound = form.bindField('name')
    const changed = vi.fn()
    const stop = watch([attrs, bound], changed, { flush: 'sync' })
    name.value = 'New'
    expect(bound.value.modelValue).toBe('New')
    expect(changed).toHaveBeenCalledOnce()
    stop()
    form.dispose()
  })

  it('refreshes nested conditions and scoped bindings on in-place host edits', () => {
    const host = ref(initial())
    const form = useForm({
      values: host,
      fields: [rows, { ...nameField, disabled: values => !values.rows[0]!.label }],
    })
    const [label] = form.defineField(form.listFieldInstances('label')[0]!.address)
    const [, attrs] = form.defineField('name')
    expect(label.value).toBe('First')
    expect(attrs.value.disabled).toBeUndefined()
    host.value.rows[0]!.label = ''
    expect(label.value).toBe('')
    expect(attrs.value.disabled).toBe(true)
    expect(form.meta.value.dirty).toBe(true)
    form.dispose()
  })

  it('keeps condition and submission mutations out of the host and reset baseline', async () => {
    const host = ref(initial())
    const form = useForm({
      values: host,
      fields: [rows, { ...nameField, required: (values) => {
        values.rows[0]!.label = 'mutated'
        return true
      } }],
    })
    const [name] = form.defineField('name')
    expect(name.value).toBe('Ada')
    const save = vi.fn((values) => {
      expect(values.rows[0].label).toBe('First')
      values.rows[0].label = 'saved'
    })
    expect(await form.handleSubmit(save)()).toBe(true)
    expect(host.value).toEqual(initial())
    name.value = 'Edited'
    await form.resetForm()
    expect(host.value).toEqual(initial())
    form.dispose()
  })

  it.each(['refreshReactions', 'refreshMeta'] as const)('refreshes a shallow ref on %s', (refresh) => {
    const data = shallowRef(initial())
    const form = useForm({ fields: [nameField], values: data })
    const [name] = form.defineField('name')
    const displayed = computed(() => form.values.value.name)
    expect(name.value).toBe('Ada')
    expect(displayed.value).toBe('Ada')
    data.value.name = 'In place'
    form[refresh]()
    expect(displayed.value).toBe('In place')
    expect(name.value).toBe('In place')
    data.value = { ...initial(), name: 'Changed' }
    const refreshForm = form[refresh]
    refreshForm()
    expect(name.value).toBe('Changed')
    expect(form.values.value).toEqual(data.value)
    expect(form.meta.value.dirty).toBe(true)
    form.dispose()
  })

  it('captures previous mutable host values only while valuesChange has a subscriber', () => {
    const host = ref(initial())
    const enabled = ref(false)
    const lifecycle = vi.fn()
    const form = useForm({
      values: host,
      onLifecycle: lifecycle,
      shouldRunLifecycle: () => enabled.value,
    })
    const clone = vi.spyOn(controllerValues, 'cloneControllerValue')
    try {
      form.setValue('name', 'Quiet')
      expect(clone.mock.calls.filter(([value]) => value === host.value)).toHaveLength(0)
      enabled.value = true
      host.value.name = 'Published'
      expect(lifecycle).toHaveBeenCalledExactlyOnceWith('form.valuesChange', expect.objectContaining({
        previousValues: { ...initial(), name: 'Quiet' },
        values: host.value,
      }))
    }
    finally {
      clone.mockRestore()
      form.dispose()
    }
  })

  it('exposes a deep read-only view and keeps bindings writable', () => {
    const form = useForm({ initialValues: initial() })
    const [name] = form.defineField('name')
    expect(isReadonly(form.values.value)).toBe(true)
    expect(isReadonly(form.values.value.rows[0])).toBe(true)
    name.value = 'Grace'
    expect(form.values.value.name).toBe('Grace')
    if (false) {
      useForm({ initialValues: initial(), onSubmit: (result) => {
        // @ts-expect-error Default submission follows the same filtering as handleSubmit.
        result.name.trim()
      } })
      // @ts-expect-error Nested data cannot bypass the controller.
      form.values.value.rows[0]!.label = 'bad'
      // @ts-expect-error Validators expect the parsed schema to return a string.
      form.defineField('name', { schema: z.string().transform(Number), validator: value => value.trim() })
      form.handleSubmit((result) => {
        // @ts-expect-error Submission may omit or transform the model value.
        result.name.trim()
      })
    }
    form.dispose()
  })

  it('only touches on an unconfigured blur and preserves pending or displayed change errors', async () => {
    const late = Promise.withResolvers<string>()
    const form = useForm({ initialValues: { name: 'Ada' } })
    const [, attrs] = form.defineField('name', { validateOn: 'change', validator: () => late.promise })
    const blur = attrs.value.onBlur as () => Promise<boolean>
    const checking = form.validateField('name', 'change')
    await blur()
    expect(form.getFieldMeta('name').touched).toBe(true)
    late.resolve('invalid')
    expect(await checking).toBe(false)
    expect(form.errors.value.name).toEqual(['invalid'])
    await blur()
    expect(form.errors.value.name).toEqual(['invalid'])
    form.defineField('name', { disabled: true })
    await form.validateField('name', 'blur')
    expect(form.errors.value).toEqual({})
    form.dispose()
  })

  it('reads indexed bindings without rescanning the tree for each prop', () => {
    const keys = ['a', 'b', 'c', 'd']
    const form = useForm({
      initialValues: Object.fromEntries(keys.map(key => [key, key])),
      fields: keys.map(key => ({ ...nameField, id: key, field: key })),
    })
    const collect = vi.spyOn(nodes, 'collectAllConfigFormFields')
    try {
      const bindings = keys.map(key => form.bindField(key))
      expect(bindings.map(binding => binding.value.modelValue)).toEqual(keys)
      expect(collect.mock.calls.length).toBeLessThanOrEqual(1)
    }
    finally {
      collect.mockRestore()
      form.dispose()
    }
  })

  it('reuses the validation snapshot and skips transform copies without transforms', async () => {
    const data = { name: 'Ada', unrelated: { nested: true } }
    const controller = useForm({
      values: shallowRef(data),
      fields: () => [{ ...nameField, required: true }],
    })
    const clone = vi.spyOn(controllerValues, 'cloneControllerValue')
    async function copies(operation: () => Promise<boolean>) {
      clone.mockClear()
      expect(await operation()).toBe(true)
      return clone.mock.calls.filter(([value]) => value && typeof value === 'object' && Object.hasOwn(value, 'unrelated')).length
    }
    try {
      expect(await copies(() => controller.validateField('name'))).toBeLessThanOrEqual(1)
      expect(await copies(controller.validate)).toBeLessThanOrEqual(1)
      expect(await copies(controller.handleSubmit())).toBeLessThanOrEqual(2)
    }
    finally {
      clone.mockRestore()
      controller.dispose()
    }
  })
})

describe('submission, identity and reactive ownership', () => {
  it.each(['required', 'hidden', 'disabled'] as const)('evaluates %s after submit marks fields as touched', async (rule) => {
    let touched = false
    const save = vi.fn()
    const form = useForm({
      initialValues: { name: rule === 'required' ? '' : 'private' },
      fields: [{ ...nameField, [rule]: () => touched }],
      onMetaChange: meta => touched = meta.touched,
    })
    expect(await form.handleSubmit(save)()).toBe(rule !== 'required')
    if (rule === 'required') {
      expect(form.errors.value.name).toEqual(['必填'])
      expect(save).not.toHaveBeenCalled()
    }
    else {
      expect(save).toHaveBeenCalledExactlyOnceWith({})
    }
    form.dispose()
  })

  it.each([undefined, 'label'])('reconciles reactive array swaps after the mutation, with itemKey %s', async (itemKey) => {
    const host = ref({ rows: [{ label: 'A' }, { label: 'B' }] })
    const retired = vi.fn()
    const form = useForm({
      values: host,
      fields: [{ ...rows, valueScope: { ...rows.valueScope, itemKey } }],
      onScopeInvalidated: retired,
    })
    const before = form.listRows('rows')
    const [first] = form.defineField(form.listFieldInstances('label')[0]!.address)
    expect(() => host.value.rows.reverse()).not.toThrow()
    expect(host.value.rows.map(row => row.label)).toEqual(['B', 'A'])
    expect(form.listRows('rows').map(row => row.rowId)).toEqual(before.map(row => row.rowId).reverse())
    expect(first.value).toBe('A')
    expect(await form.validate()).toBe(true)
    expect(retired).not.toHaveBeenCalled()
    form.dispose()
  })

  it('observes the final synchronous host correction and ignores detached objects', () => {
    const host = ref({ name: 'Ada' })
    const form = useForm({ values: host, fields: [nameField] })
    const [name] = form.defineField('name')
    const stop = watch(form.values, (value) => {
      if (value.name !== value.name.trim())
        host.value = { name: value.name.trim() }
    }, { flush: 'sync' })
    name.value = ' B '
    expect(host.value.name).toBe('B')
    expect(form.getValue('name')).toBe('B')
    expect(form.values.value.name).toBe('B')
    expect(name.value).toBe('B')
    stop()
    form.dispose()
  })

  it('preserves root binding ownership regardless of rule options', async () => {
    const fields = shallowRef([{ ...nameField, id: 'first' }])
    const form = useForm({ initialValues: { name: 'Initial' }, fields: () => fields.value })
    const [name] = form.defineField('name', { blurTrigger: 'focusout' })
    name.value = 'Edited'
    form.setTouched('name')
    fields.value = [{ ...nameField, id: 'second' }]
    expect(name.value).toBe('Edited')
    expect(form.getFieldMeta('name')).toEqual({ dirty: true, touched: true })
    await form.resetForm()
    expect(name.value).toBe('Initial')
    form.dispose()
  })

  it('reserves scope ids that exist only in a compiled schema', async () => {
    const form = useForm({
      initialValues: { rows: 'manual', items: [{ label: 'child' }] },
      fields: [rowField],
      valueSchema: {
        valueScopes: [{ nodeId: 'rows', kind: 'array', field: 'items' }],
        scopedFields: [{ nodeId: 'label', field: 'label', scopeId: 'rows' }],
      },
    })
    const [root] = form.defineField('rows', { required: true })
    expect(root.value).toBe('manual')
    expect(form.listFieldInstances('label')[0]!.value).toBe('child')
    expect(await form.validate()).toBe(true)
    form.dispose()
  })

  it('isolates File metadata in validation and submit callbacks and retains file identity for comparison', async () => {
    const file = Object.assign(new File(['a'], 'a.txt', { lastModified: 9 }), { status: 'new' })
    const host = shallowRef({ file })
    const form = useForm({ values: host })
    form.defineField('file', { validator: (input, all) => {
      expect(input.name).toBe('a.txt')
      expect(input.lastModified).toBe(9)
      expect(input.status).toBe('new')
      input.status = 'checked'
      all.file.status = 'changed'
    } })
    const save = vi.fn((values) => {
      expect(values.file.status).toBe('new')
      values.file.status = 'saved'
    })
    expect(await form.handleSubmit(save)()).toBe(true)
    expect(save).toHaveBeenCalledOnce()
    expect(file.status).toBe('new')
    expect(form.meta.value.dirty).toBe(false)
    form.dispose()
  })

  it('isolates mutable builtin values and supports frozen input objects', () => {
    const host = shallowRef(Object.freeze({ item: { qty: 1 }, date: new Date(1), bytes: new Uint8Array([1]) }))
    const form = useForm({ values: host })
    const current = form.values.value
    current.date.setTime(7)
    Reflect.set(current.bytes, '0', 7)
    expect(host.value.date.getTime()).toBe(1)
    expect(host.value.bytes[0]).toBe(1)
    expect(isReadonly(current.item)).toBe(true)
    const local = useForm({ initialValues: host.value })
    expect(local.values.value.item.qty).toBe(1)
    expect(form.meta.value.dirty).toBe(false)
    local.dispose()
    form.dispose()
  })

  it('invalidates cached binding conditions on explicit refresh and stops publishing after disposal', () => {
    let disabled = false
    const notify = vi.fn()
    const form = useForm({
      initialValues: { name: 'Initial' },
      fields: [{ ...nameField, disabled: () => disabled }],
      onMetaChange: notify,
    })
    const [name, attrs] = form.defineField('name')
    expect(attrs.value.disabled).toBeUndefined()
    disabled = true
    form.refreshReactions()
    expect(attrs.value.disabled).toBe(true)
    name.value = 'Ignored'
    expect(name.value).toBe('Initial')
    form.dispose()
    form.refreshMeta()
    expect(notify).not.toHaveBeenCalled()
  })

  it('retires rows removed by schema changes, including arrays without declared children', () => {
    const fields = shallowRef([{ ...rows, slots: {} }])
    const retired = vi.fn()
    const form = useForm({ initialValues: initial(), fields: () => fields.value, onScopeInvalidated: retired })
    const row = form.listRows('rows')[0]!
    fields.value = []
    expect(retired).toHaveBeenCalledExactlyOnceWith(row.scope)
    form.dispose()
  })

  it.each(['defineField', 'bindField'] as const)('does not rebuild a schema for every manual %s', (method) => {
    const keys = Array.from({ length: 16 }, (_, index) => String(index))
    const form = useForm({ initialValues: Object.fromEntries(keys.map(key => [key, key])) })
    const collect = vi.spyOn(nodes, 'collectAllConfigFormNodes')
    try {
      const bindings = keys.map(key => form[method](key, { required: true }))
      expect(bindings.map(binding => 'value' in binding ? binding.value.modelValue : binding[0].value)).toEqual(keys)
      expect(collect.mock.calls.reduce((total, [fields]) => total + fields.length, 0)).toBeLessThanOrEqual(keys.length * 4)
    }
    finally {
      collect.mockRestore()
      form.dispose()
    }
  })
})

describe('host transaction boundaries', () => {
  it('reports a single stable valuesChange for in-place row swaps', async () => {
    const host = ref({ rows: ['A', 'B', 'C', 'D'].map(label => ({ label })) })
    const lifecycle = vi.fn()
    const form = useForm({ values: host, fields: [rows], onLifecycle: lifecycle })
    const previousValues = form.getValues()
    const before = form.listRows('rows')
    host.value.rows.reverse()
    expect(form.listRows('rows').map(row => row.rowId)).toEqual(before.map(row => row.rowId).reverse())
    expect(await form.validate()).toBe(true)
    expect(lifecycle.mock.calls.map(([kind]) => kind)).toEqual(['form.valuesChange', 'form.validationSuccess'])
    expect(lifecycle).toHaveBeenCalledWith('form.valuesChange', expect.objectContaining({
      previousValues,
      values: host.value,
    }))
    form.dispose()
  })

  it.each(['replacement', 'in place'])('uses the accepted values of a writable computed for scoped validation and changes (%s)', async (mode) => {
    const host = ref(initial())
    const changed = vi.fn()
    const form = useForm({
      values: computed({
        get: () => host.value,
        set: (proposed) => {
          if (mode === 'replacement') {
            host.value = { ...proposed, name: proposed.name.trim() }
          }
          else {
            host.value = proposed
            host.value.name = host.value.name.trim()
          }
        },
      }),
      fields: [nameField, rows],
      onChange: changed,
    })
    const first = form.listRows('rows')[0]!
    const [name] = form.defineField('name', { required: true })
    name.value = '  '
    expect(host.value.name).toBe('')
    expect(name.value).toBe('')
    expect(form.getValues()).toEqual(host.value)
    expect(changed).toHaveBeenCalledExactlyOnceWith(host.value)
    expect(await form.validate()).toBe(false)
    expect(form.listRows('rows')[0]!.rowId).toBe(first.rowId)
    form.dispose()
  })

  it('does not clone the complete model just to notify absent listeners', () => {
    const form = useForm({ initialValues: { name: 'A', unrelated: { count: 1 } } })
    const [name] = form.defineField('name')
    const clone = vi.spyOn(controllerValues, 'cloneControllerValue')
    try {
      name.value = 'B'
      expect(clone.mock.calls.filter(([value]) => value && typeof value === 'object' && Object.hasOwn(value, 'unrelated')).length).toBeLessThanOrEqual(2)
    }
    finally {
      clone.mockRestore()
      form.dispose()
    }
  })
})

describe('field definition changes', () => {
  it('never prunes fields while the host is reversing a reactive configuration array', async () => {
    const fields = ref([nameField, rowField])
    const original = { name: 'Ada', label: 'Name' }
    const form = useForm({ initialValues: original, fields: () => fields.value })
    form.setTouched('name')
    form.setErrors({ name: ['server'] })
    fields.value.reverse()
    await nextTick()
    expect(form.getValues()).toEqual(original)
    expect(form.errors.value.name).toEqual(['server'])
    expect(form.getFieldMeta('name').touched).toBe(true)
    form.dispose()
  })

  it('cancels pending submission when a hand-written rule changes the submission policy', async () => {
    const save = vi.fn()
    const form = useForm({ initialValues: { name: 'private' } })
    const gate = Promise.withResolvers<void>()
    let signal!: AbortSignal
    form.defineField('name', {
      validator: (_value, _values, context) => {
        signal = context.signal
        return gate.promise
      },
    })
    const pending = form.handleSubmit(save)()
    form.defineField('name', { hidden: true })
    gate.resolve()
    expect(signal.aborted).toBe(true)
    expect(await pending).toBe(false)
    expect(save).not.toHaveBeenCalled()
    expect(await form.handleSubmit(save)()).toBe(true)
    expect(save).toHaveBeenCalledExactlyOnceWith({})
    form.dispose()
  })

  it('binds configured roots next to a row scope without refreshing the tree for each key', () => {
    const keys = Array.from({ length: 16 }, (_, index) => `field${index}`)
    const form = useForm<Record<string, unknown>>({
      initialValues: { ...Object.fromEntries(keys.map(key => [key, key])), rows: [] },
      fields: [rows, ...keys.map(key => ({ ...nameField, id: key, field: key }))],
    })
    const collect = vi.spyOn(nodes, 'collectAllConfigFormNodes')
    try {
      const controls = keys.map(key => form.bindField(key))
      expect(controls.map(control => control.value.modelValue)).toEqual(keys)
      expect(collect.mock.calls.reduce((sum, [nodes]) => sum + nodes.length, 0)).toBeLessThanOrEqual(2 * keys.length)
    }
    finally {
      collect.mockRestore()
      form.dispose()
    }
  })
})

it('writes, touches and validates only once for a single combined commit event', async () => {
  const onChange = vi.fn()
  const validator = vi.fn()
  const form = useForm({ initialValues: { name: 'Ada' }, onChange })
  const bound = form.bindField('name', {
    trigger: 'commit',
    blurTrigger: 'commit',
    validateOn: ['blur', 'change'],
    validator,
  })
  await (bound.value.onCommit as (value: string) => unknown)('Grace')
  expect(onChange).toHaveBeenCalledOnce()
  expect(validator).toHaveBeenCalledOnce()
  expect(form.getFieldMeta('name')).toEqual({ touched: true, dirty: true })
  form.dispose()
})

it('exposes untouched optional manual keys before their first write without changing the model', async () => {
  const form = useForm<{ email?: string }>({ initialValues: {} })
  form.defineField('email', { required: true })
  expect(form.meta.value.fields.email).toEqual({ touched: false, dirty: false })
  expect(form.getValues()).toEqual({})
  expect(await form.handleSubmit()()).toBe(false)
  expect(form.meta.value.fields.email).toEqual({ touched: true, dirty: false })
  expect(form.errors.value.email).toEqual(['必填'])
  form.dispose()
})

it.each(['disabled', 'readonly', 'hidden'] as const)('enforces inherited %s on scoped controls, validation and submission', async (policy) => {
  const save = vi.fn()
  const form = useForm({
    initialValues: { rows: [{ label: '' }] },
    fields: [{
      ...rows,
      hidden: policy === 'hidden',
      props: { disabled: policy === 'disabled', readonly: policy === 'readonly' },
      slots: { default: [{ ...rowField, required: true }] },
    }],
    reactionProjection: () => ({
      states: { label: { disabled: false, readonly: false, visible: true } },
    }),
  })
  const [field, attrs] = form.defineField(form.listFieldInstances('label')[0]!.address)
  expect(attrs.value[policy]).toBe(true)
  field.value = 'blocked'
  expect(form.getValues().rows[0]?.label).toBe('')
  expect(await form.handleSubmit(save)()).toBe(true)
  expect(save).toHaveBeenCalledExactlyOnceWith({ rows: [policy === 'readonly' ? { label: '' } : {}] })
  form.dispose()
})

it.each(['key', 'address'])('evaluates only the target and its ancestor while validating by %s', async (kind) => {
  const unrelated = vi.fn(() => true)
  const readUnrelatedRule = vi.fn(() => false)
  const parent = vi.fn(() => true)
  const target = vi.fn(() => true)
  const child = { id: 'name-id', field: 'name', component: 'input', required: target, validateOn: 'submit' as const }
  const address = { nodeId: child.id, scope: [] }
  const form = useForm({
    initialValues: { name: '', other: '' },
    fields: [
      { id: 'section', component: 'section', visible: parent, slots: { default: [child] } },
      { id: 'other', component: 'input', field: 'other', visible: unrelated, get required() { return readUnrelatedRule() } },
    ],
  })
  const binding = form.bindField(kind === 'key' ? 'name' : address)
  const blur = binding.value.onBlur as () => Promise<void>
  await nextTick()
  void binding.value
  unrelated.mockClear()
  readUnrelatedRule.mockClear()
  parent.mockClear()
  target.mockClear()
  await blur()
  expect(form.meta.value.fields.name?.touched).toBe(true)
  expect(target).not.toHaveBeenCalled()
  expect(parent).not.toHaveBeenCalled()
  expect(unrelated).not.toHaveBeenCalled()

  expect(await (kind === 'key' ? form.validateField('name') : form.validateInstance(address))).toBe(false)
  expect(form.errors.value.name).toEqual(['必填'])
  expect(target).toHaveBeenCalled()
  expect(parent).toHaveBeenCalled()
  expect(unrelated).not.toHaveBeenCalled()
  expect(readUnrelatedRule).not.toHaveBeenCalled()
  form.dispose()
})
