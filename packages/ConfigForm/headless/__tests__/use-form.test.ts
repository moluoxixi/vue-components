import type { ComputedRef, DeepReadonly, WritableComputedRef } from 'vue'
import type { ConfigFormLifecycleKind, ConfigFormNode, UseFormOptions } from '../index'
import { describe, expect, expectTypeOf, it, vi } from 'vitest'
import { effectScope, isReadonly, nextTick, ref, shallowRef } from 'vue'
import { z } from 'zod'
import { useForm } from '../index'
import * as controllerValues from '../src/services/controller-values'

describe('useForm', () => {
  it('keeps destructured methods bound and exposes read-only computed state', async () => {
    const initial = { name: 'Ada', age: 20 }
    const form = useForm({ initialValues: initial })
    const { defineField, values, errors, issues, meta, isSubmitting, isValidating, validate, validateField, clearValidate, setValues, resetForm } = form
    const [name, attrs] = defineField('name', { required: true, validateOn: 'blur' })
    const [age] = form.defineField('age')
    expectTypeOf(name).toEqualTypeOf<WritableComputedRef<string>>()
    expectTypeOf(age).toEqualTypeOf<WritableComputedRef<number>>()
    expectTypeOf(values).toEqualTypeOf<ComputedRef<DeepReadonly<typeof initial>>>()
    expect([values, errors, issues, meta, isSubmitting, isValidating].every(isReadonly)).toBe(true)
    expect(attrs.value).toMatchObject({ 'onBlur': expect.any(Function), 'aria-required': true })
    expect(attrs.value).not.toHaveProperty('modelValue')
    expect(attrs.value).not.toHaveProperty('onUpdate:modelValue')
    name.value = ''
    expect(values.value.name).toBe('')
    expect(form.values.value).toEqual(form.getValues())
    expect(meta.value).toMatchObject({ dirty: true, touched: false })
    expect(await (attrs.value.onBlur as () => Promise<boolean>)()).toBe(false)
    expect(errors.value.name).toEqual(['必填'])
    expect(issues.value).toMatchObject([{ code: 'required', instanceKey: 'name' }])
    expect(attrs.value['aria-invalid']).toBe(true)
    expect(meta.value.fields.name.touched).toBe(true)
    clearValidate('name')
    expect(issues.value).toHaveLength(0)
    expect(await validateField('name')).toBe(false)
    setValues({ name: 'Grace', age: 36 })
    expect(await validate()).toBe(true)
    expect(age.value).toBe(36)
    expect(initial).toEqual({ name: 'Ada', age: 20 })
    await resetForm('age')
    expect(values.value).toEqual({ name: 'Grace', age: 20 })
    await resetForm()
    expect(values.value).toEqual(initial)
    expect(meta.value).toMatchObject({ dirty: false, touched: false })
    if (false) {
      // @ts-expect-error Unknown root field.
      defineField('typo')
      // @ts-expect-error A numeric binding cannot be assigned text.
      age.value = 'wrong'
      // @ts-expect-error Model and initialValues would give two sources of truth.
      useForm({ initialValues: initial, values: ref(initial) })
    }
    form.dispose()
  })

  it('binds custom events and extracts one value without replacing configured rules', async () => {
    const validator = vi.fn()
    const onChange = vi.fn()
    const field = { component: 'Switch', id: 'active-node', field: 'active', validator, validateOn: 'change' as const }
    const form = useForm({
      initialValues: { active: false },
      fields: [{ component: 'section', id: 'section', slots: { default: [field] } }],
      onChange,
    })
    const { bindField, defineField } = form
    const control = bindField('active', {
      valueProp: 'checked',
      trigger: 'value-change',
      blurTrigger: 'focus-out',
      getValueFromEvent: (_, value) => Boolean(value),
    })
    const [active, attrs] = defineField('active', { blurTrigger: 'focus-out' })
    const standard = bindField('active')
    expect(standard.value).toMatchObject({ 'modelValue': false, 'onUpdate:modelValue': expect.any(Function), 'onBlur': expect.any(Function) })
    expect(standard.value).not.toHaveProperty('checked')
    expect(form.listFieldInstances()).toHaveLength(1)
    expect(control.value.checked).toBe(false)
    expect(control.value).not.toHaveProperty('onUpdate:modelValue')
    expect(Object.keys(attrs.value)).toEqual(['onFocusOut'])
    ;(control.value.onValueChange as (...args: unknown[]) => void)('event', true)
    expect(active.value).toBe(true)
    expect(control.value.checked).toBe(true)
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ active: true })
    expect(validator).toHaveBeenCalledTimes(1)
    await (control.value.onFocusOut as () => Promise<boolean>)()
    expect(form.getFieldMeta('active').touched).toBe(true)
    expect(field).not.toHaveProperty('trigger')
    form.dispose()
  })

  it('combines configured nodes, manual declarations and chained reactions in a single write', async () => {
    const onChange = vi.fn()
    const onMetaChange = vi.fn()
    const form = useForm({
      initialValues: { enabled: false, name: '', status: '' },
      fields: [
        { component: 'input', id: 'toggle', field: 'enabled', reactions: [{
          id: 'enable',
          when: { kind: 'compare', operator: 'eq', left: { kind: 'field', field: 'enabled' }, right: { kind: 'literal', value: true } },
          then: [
            { kind: 'setValue', target: 'status', value: { kind: 'literal', value: 'active' } },
            { kind: 'setProps', target: 'name', props: { placeholder: { kind: 'field', field: 'status' } } },
            { kind: 'setState', target: 'name', state: { required: true } },
          ],
          else: [{ kind: 'setState', target: 'name', state: { disabled: true } }],
        }] },
        { component: 'input', id: 'status', field: 'status' },
      ],
      onChange,
      onMetaChange,
    })
    const [enabled] = form.defineField('enabled')
    const [name, attrs] = form.defineField('name')
    const same = form.bindField('name')
    expect(attrs.value.disabled).toBe(true)
    name.value = 'ignored'
    expect(onChange).not.toHaveBeenCalled()
    onMetaChange.mockClear()
    enabled.value = true
    expect(onChange).toHaveBeenCalledExactlyOnceWith({ enabled: true, name: '', status: 'active' })
    expect(onMetaChange).toHaveBeenCalledOnce()
    expect(attrs.value).toMatchObject({ 'aria-required': true, 'placeholder': 'active' })
    expect(await form.validate()).toBe(false)
    ;(same.value['onUpdate:modelValue'] as (value: string) => void)('Grace')
    expect(name.value).toBe('Grace')
    expect(await form.validate()).toBe(true)
    expect(form.listFieldInstances().map(item => item.address.nodeId)).toEqual(['toggle', 'status', 'name'])
    form.dispose()
  })

  it('cancels async Zod validation and never publishes an older validator result', async () => {
    const late = Promise.withResolvers<string>()
    const signals: AbortSignal[] = []
    const form = useForm({ initialValues: { name: ' a ' } })
    const [name, attrs] = form.defineField('name', {
      schema: z.string().trim().min(2, 'too short'),
      validator: (value, _, { signal }) => {
        signals.push(signal)
        return value === 'old' ? late.promise : undefined
      },
      validateOn: 'submit',
    })
    expect(await form.validate()).toBe(false)
    expect(signals).toHaveLength(0)
    expect(form.issues.value[0]).toMatchObject({ code: 'too_small', message: 'too short' })
    name.value = ' old '
    const pending = form.validateField('name')
    await vi.waitFor(() => expect(signals).toHaveLength(1))
    expect(form.isValidating.value).toBe(true)
    expect(attrs.value['aria-busy']).toBe(true)
    name.value = 'new'
    expect(signals[0]!.aborted).toBe(true)
    expect(await pending).toBe(false)
    expect(await form.validate()).toBe(true)
    late.resolve('late error')
    await nextTick()
    expect(form.errors.value).toEqual({})
    expect(form.isValidating.value).toBe(false)
    form.dispose()
  })

  it('retains identity and errors across two levels of row edits, ignoring retired bindings', async () => {
    const form = useForm({
      initialValues: { groups: [
        { items: [{ label: '' }, { label: 'B' }] },
        { items: [{ label: 'C' }] },
      ] },
      fields: [{
        component: 'section',
        id: 'groups',
        valueScope: { field: 'groups', kind: 'array' },
        slots: { default: [{
          component: 'section',
          id: 'items',
          valueScope: { field: 'items', kind: 'array' },
          slots: { default: [{ component: 'input', id: 'item', field: 'label', required: true }] },
        }] },
      }],
    })
    const { listRows, moveRow, appendRow, removeRow, defineField, bindField } = form
    const parent = listRows('groups')[0]!
    const row = listRows('items', parent.scope)[0]!
    const address = { nodeId: 'item', scope: row.scope }
    const instanceKey = form.getInstanceKey(address)
    const [value, attrs] = defineField(address)
    const control = bindField(address, { valueProp: 'text', trigger: 'commit' })
    await (attrs.value.onBlur as () => Promise<boolean>)()
    expect(await form.validateInstance(address)).toBe(false)
    const saved = control.value.onCommit as (text: string) => void
    moveRow('groups', parent.rowId, 1)
    moveRow('items', row.rowId, 1, parent.scope)
    expect(form.errors.value[instanceKey]).toEqual(['必填'])
    expect(form.issues.value[0]?.valuePath).toEqual(['groups', 1, 'items', 1, 'label'])
    expect(form.meta.value.fields[instanceKey].touched).toBe(true)
    saved('A')
    expect(value.value).toBe('A')
    expect(form.values.value.groups[1]!.items[1]!.label).toBe('A')
    appendRow('items', { label: 'D' }, parent.scope)
    removeRow('items', row.rowId, parent.scope)
    saved('stale')
    expect(value.value).toBeUndefined()
    expect(form.values.value.groups[1]!.items).toEqual([{ label: 'B' }, { label: 'D' }])
    expect(form.meta.value.fields).not.toHaveProperty(instanceKey)
    form.dispose()
  })

  it('shares one submission lock across custom and default handlers', async () => {
    const stages: ConfigFormLifecycleKind[] = []
    const gate = Promise.withResolvers<void>()
    const fallback = vi.fn()
    const save = vi.fn(() => gate.promise)
    const form = useForm({
      initialValues: { name: ' Ada ', hidden: '', locked: '', keep: 'ok' },
      onLifecycle: kind => void stages.push(kind),
      onSubmit: fallback,
    })
    const { defineField, handleSubmit, isSubmitting } = form
    defineField('name', { transform: value => value.trim() })
    defineField('hidden', { visible: false, required: true })
    defineField('locked', { disabled: true, required: true })
    defineField('keep', { disabled: true, submitWhenDisabled: true })
    const submit = handleSubmit(save)
    const first = submit()
    expect(isSubmitting.value).toBe(true)
    expect(await handleSubmit(fallback)()).toBe(false)
    expect(await form.handleSubmit()()).toBe(false)
    await vi.waitFor(() => expect(save).toHaveBeenCalledExactlyOnceWith({ name: 'Ada', keep: 'ok' }))
    expect(stages).toEqual(['form.beforeSubmit', 'form.validationSuccess', 'form.submit'])
    expect(form.meta.value.fields.hidden.touched).toBe(false)
    expect(form.meta.value.fields.locked.touched).toBe(false)
    expect(isSubmitting.value).toBe(true)
    gate.resolve()
    expect(await first).toBe(true)
    expect(isSubmitting.value).toBe(false)
    expect(fallback).not.toHaveBeenCalled()
    expect(await form.handleSubmit()()).toBe(true)
    expect(fallback).toHaveBeenCalledOnce()
    form.dispose()
  })

  it('stops pending work and subscriptions with an effect scope, without a component', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const scope = effectScope()
    const host = ref({ name: 'Ada' })
    const lifecycle = vi.fn()
    let signal!: AbortSignal
    try {
      const form = scope.run(() => useForm({ values: host, onLifecycle: lifecycle }))!
      form.defineField('name', {
        validator: (_, __, context) => {
          signal = context.signal
          return new Promise<never>(() => {})
        },
      })
      const pending = form.validate()
      expect(signal.aborted).toBe(false)
      scope.stop()
      expect(signal.aborted).toBe(true)
      expect(await pending).toBe(false)
      expect(form.isValidating.value).toBe(false)
      host.value.name = 'external'
      expect(lifecycle).not.toHaveBeenCalled()
      expect(warn).not.toHaveBeenCalled()
    }
    finally {
      scope.stop()
      warn.mockRestore()
    }
  })

  it('tracks host replacements and in-place edits without echoing controller writes', () => {
    const host = ref({ name: 'Ada' })
    const changed = vi.fn((next: typeof host.value) => {
      host.value = next
    })
    const lifecycle = vi.fn()
    const form = useForm({ values: host, onChange: changed, onLifecycle: lifecycle })
    const [name] = form.defineField('name')
    name.value = 'Grace'
    expect(host.value.name).toBe('Grace')
    expect(changed).toHaveBeenCalledTimes(1)
    expect(lifecycle).toHaveBeenCalledTimes(1)
    host.value.name = 'Lin'
    expect(name.value).toBe('Lin')
    expect(lifecycle).toHaveBeenLastCalledWith('form.valuesChange', expect.objectContaining({
      previousValues: { name: 'Grace' },
      values: { name: 'Lin' },
    }))
    form.setErrors({ name: ['server'] })
    host.value = { name: 'external' }
    expect(form.errors.value).toEqual({})
    expect(name.value).toBe('external')
    expect(changed).toHaveBeenCalledTimes(1)
    form.dispose()
    host.value.name = 'detached'
    expect(lifecycle).toHaveBeenCalledTimes(3)
  })

  it('distinguishes a manual root from a nested field with the same name and node id', () => {
    const form = useForm({
      initialValues: { name: 'root', items: [{ name: 'item' }] },
      fields: [{
        component: 'section',
        id: 'items',
        valueScope: { field: 'items', kind: 'array' },
        slots: { default: [{ id: 'name', field: 'name', component: 'input' }] },
      }],
    })
    const item = form.listFieldInstances('name')[0]!
    const [nested] = form.defineField(item.address)
    const [root] = form.defineField('name')
    root.value = 'edited'
    expect(nested.value).toBe('item')
    nested.value = 'nested'
    expect(form.values.value).toEqual({ name: 'edited', items: [{ name: 'nested' }] })
    form.dispose()
  })

  it('refreshes lifecycle consumers when equal external rows have new identities', () => {
    const host = ref({ items: [{ name: 'Ada' }] })
    const onLifecycle = vi.fn()
    const form = useForm({
      values: host,
      onLifecycle,
      fields: [{
        component: 'section',
        id: 'items',
        valueScope: { field: 'items', kind: 'array' },
        slots: { default: [{ id: 'name', field: 'name', component: 'input' }] },
      }],
    })
    const before = form.listRows('items')[0]!
    host.value = { items: [{ name: 'Ada' }] }
    expect(form.listRows('items')[0]!.rowId).not.toBe(before.rowId)
    expect(onLifecycle).toHaveBeenCalledExactlyOnceWith('form.valuesChange', expect.anything())
    form.dispose()
  })

  it('retains a compiled scope and a manual root through a schema refresh', () => {
    interface Values { title: string, rows: { title: string }[], extra?: string }
    const fields = shallowRef<ConfigFormNode<Values, string>[]>([
      { id: 'row-title', field: 'title', component: 'input' },
    ])
    const options: UseFormOptions<Values> = {
      initialValues: { title: 'Root', rows: [{ title: 'Item' }] },
      fields: () => fields.value,
      valueSchema: {
        valueScopes: [{ nodeId: 'rows', kind: 'array', field: 'rows' }],
        scopedFields: [{ nodeId: 'row-title', field: 'title', scopeId: 'rows' }],
      },
    }
    const form = useForm(options)
    const item = form.listFieldInstances('row-title')[0]!
    const [title] = form.defineField('title')
    const [extra] = form.defineField('extra', { defaultValue: 'New' })
    title.value = 'Edited'
    fields.value = [...fields.value]
    expect(extra.value).toBe('New')
    expect(form.getInstanceValue(item.address)).toBe('Item')
    expect(form.getValue('title')).toBe('Edited')
    form.dispose()
  })
})

describe('field isolation and notifications', () => {
  it('only adds a full snapshot for rules that can inspect other fields', async () => {
    const form = useForm({ initialValues: { item: { count: 1 }, unrelated: ['private'] } })
    const copy = vi.spyOn(controllerValues, 'cloneControllerValue')
    async function countFullCopies() {
      copy.mockClear()
      expect(await form.validate()).toBe(true)
      return copy.mock.calls.filter(([value]) => value && typeof value === 'object' && Object.hasOwn(value, 'unrelated')).length
    }
    try {
      form.defineField('item')
      const baseline = await countFullCopies()
      form.defineField('item', { required: true })
      expect(await countFullCopies()).toBe(baseline)
      form.defineField('item', { schema: z.object({ count: z.number() }) })
      expect(await countFullCopies()).toBe(baseline)
      form.defineField('item', { validator: () => undefined })
      expect(await countFullCopies()).toBe(baseline + 1)
    }
    finally {
      copy.mockRestore()
      form.dispose()
    }
  })

  it('isolates schema mutations and cross-field writes while preserving the parsed input', async () => {
    const form = useForm({ initialValues: { item: { count: 1 }, first: ' A ', second: 'B' } })
    const seen: unknown[] = []
    form.defineField('item', {
      schema: z.preprocess((value) => {
        ;(value as { count: number }).count = 99
        return value
      }, z.object({ count: z.number() })),
    })
    form.defineField('first', {
      schema: z.string().trim(),
      validator: (value, values) => {
        seen.push(value, values.item.count)
        values.second = 'mutated'
        values.item.count = 2
      },
    })
    form.defineField('second', {
      validator: (value, values) => {
        seen.push(value, values.item.count)
      },
    })
    const save = vi.fn()
    expect(await form.handleSubmit(save)()).toBe(true)
    expect(seen.sort()).toEqual([1, 1, 'A', 'B'])
    expect(save).toHaveBeenCalledExactlyOnceWith({ item: { count: 1 }, first: ' A ', second: 'B' })
    expect(form.getValues()).toEqual({ item: { count: 1 }, first: ' A ', second: 'B' })
    form.dispose()
  })

  it('keeps individual pending flags reactive until each overlapping request finishes', async () => {
    const first = Promise.withResolvers<string>()
    const second = Promise.withResolvers<string>()
    const onValidatingChange = vi.fn()
    const form = useForm({ initialValues: { a: '', b: '' }, onValidatingChange })
    const [, a] = form.defineField('a', { validator: () => first.promise })
    const [, b] = form.defineField('b', { validator: () => second.promise })
    const pendingA = form.validateField('a')
    expect(a.value['aria-busy']).toBe(true)
    expect(b.value).not.toHaveProperty('aria-busy')
    const pendingB = form.validateField('b')
    expect(b.value['aria-busy']).toBe(true)
    first.resolve('first')
    expect(await pendingA).toBe(false)
    expect(a.value).not.toHaveProperty('aria-busy')
    expect(b.value['aria-busy']).toBe(true)
    expect(form.isValidating.value).toBe(true)
    second.resolve('second')
    expect(await pendingB).toBe(false)
    expect(form.errors.value).toEqual({ a: ['first'], b: ['second'] })
    expect(onValidatingChange.mock.calls).toEqual([[true], [false]])
    form.dispose()
  })

  it('deduplicates metadata and external errors, including opaque property names', () => {
    const onMetaChange = vi.fn()
    const onErrorsChange = vi.fn()
    const key = '__proto__'
    const form = useForm({ initialValues: { [key]: '' }, onMetaChange, onErrorsChange })
    form.defineField(key)
    form.setTouched(key)
    form.setTouched(key)
    const snapshot = form.refreshMeta()
    snapshot.fields[key].touched = false
    expect(form.meta.value.fields[key].touched).toBe(true)
    expect(onMetaChange).toHaveBeenCalledOnce()
    const external = { [key]: ['error'] }
    form.setErrors(external)
    form.setErrors(external)
    expect(form.errors.value).toEqual(external)
    expect(onErrorsChange).toHaveBeenCalledOnce()
    form.dispose()
  })

  it('observes nested state overlays and ignores equivalent projections', async () => {
    const projection = ref({ name: { required: false } })
    const form = useForm({ initialValues: { name: '' }, reactionProjection: () => ({ states: projection.value }) })
    const [, attrs] = form.defineField('name')
    form.setErrors({ name: ['server'] })
    projection.value = { name: { required: false } }
    expect(form.errors.value.name).toEqual(['server'])
    projection.value.name.required = true
    expect(form.errors.value).toEqual({})
    expect(attrs.value['aria-required']).toBe(true)
    expect(await form.validate()).toBe(false)
    form.dispose()
  })
})
