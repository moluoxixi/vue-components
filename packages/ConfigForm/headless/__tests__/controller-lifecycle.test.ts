import type {
  ConfigFormDiagnostic,
  ConfigFormLifecycleKind,
  UseFormReturn,
} from '../index'
import { describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { useForm } from '../index'

interface LifecycleValues {
  name: string
  nested?: { label: string }
}

describe('configForm controller lifecycle', () => {
  it('runs successful and failed validation lifecycles in submit order', async () => {
    const validModel = shallowRef<LifecycleValues>({ name: 'Ada' })
    const order: string[] = []
    const valid = useForm<LifecycleValues>({
      fields: () => [{ component: 'input', field: 'name', id: 'name', required: true }],
      values: validModel,
      onLifecycle: async (kind) => { order.push(kind) },
      onSubmit: async () => order.push('host.submit'),
    })

    await expect(valid.handleSubmit()()).resolves.toBe(true)
    expect(order).toEqual([
      'form.beforeSubmit',
      'form.validationSuccess',
      'form.submit',
      'host.submit',
    ])

    const invalidModel = shallowRef<LifecycleValues>({ name: '' })
    const invalidOrder: string[] = []
    const onSubmit = vi.fn()
    const invalid = useForm<LifecycleValues>({
      fields: () => [{ component: 'input', field: 'name', id: 'name', required: true }],
      values: invalidModel,
      onLifecycle: (kind) => { invalidOrder.push(kind) },
      onSubmit,
    })

    await expect(invalid.handleSubmit()()).resolves.toBe(false)
    expect(invalidOrder).toEqual(['form.beforeSubmit', 'form.validationFailure'])
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it.each(['form.beforeSubmit', 'form.submit'] as const)('blocks host submission when %s returns false', async (blockedKind) => {
    const model = shallowRef<LifecycleValues>({ name: 'Ada' })
    const onSubmit = vi.fn()
    const controller = useForm<LifecycleValues>({
      fields: () => [{ component: 'input', field: 'name', id: 'name' }],
      values: model,
      onLifecycle: kind => kind === blockedKind ? false : undefined,
      onSubmit,
    })

    await expect(controller.handleSubmit()()).resolves.toBe(false)
    expect(onSubmit).not.toHaveBeenCalled()
  })

  it('validates values written by beforeSubmit and rejects changes made after validation', async () => {
    const model = shallowRef<LifecycleValues>({ name: '' })
    const validated = vi.fn()
    const onSubmit = vi.fn()
    const controller: UseFormReturn<LifecycleValues> = useForm<LifecycleValues>({
      fields: () => [{
        component: 'input',
        field: 'name',
        id: 'name',
        validator: (value) => {
          validated(value)
          return value === 'Grace' ? undefined : 'invalid'
        },
      }],
      values: model,
      onLifecycle: (kind) => {
        if (kind === 'form.beforeSubmit')
          controller.setValue('name', 'Grace')
      },
      onSubmit,
    })

    await expect(controller.handleSubmit()()).resolves.toBe(true)
    expect(validated).toHaveBeenLastCalledWith('Grace')
    expect(onSubmit).toHaveBeenCalledWith({ name: 'Grace' })

    const staleModel = shallowRef<LifecycleValues>({ name: 'Ada' })
    const staleSubmit = vi.fn()
    const stale: UseFormReturn<LifecycleValues> = useForm<LifecycleValues>({
      fields: () => [{ component: 'input', field: 'name', id: 'name' }],
      values: staleModel,
      onLifecycle: (kind) => {
        if (kind === 'form.submit')
          stale.setValue('name', 'changed after validation')
      },
      onSubmit: staleSubmit,
    })

    await expect(stale.handleSubmit()()).resolves.toBe(false)
    expect(staleSubmit).not.toHaveBeenCalled()
  })

  it('ignores a repeated submit while the first submission is pending', async () => {
    const model = shallowRef<LifecycleValues>({ name: 'Ada' })
    let release!: () => void
    const onSubmit = vi.fn()
    const controller = useForm<LifecycleValues>({
      fields: () => [{ component: 'input', field: 'name', id: 'name' }],
      values: model,
      onLifecycle: async (kind) => {
        if (kind === 'form.beforeSubmit')
          await new Promise<void>(resolve => release = resolve)
      },
      onSubmit,
    })

    const first = controller.handleSubmit()()
    await expect(controller.handleSubmit()()).resolves.toBe(false)
    release()
    await expect(first).resolves.toBe(true)
    expect(onSubmit).toHaveBeenCalledOnce()
  })

  it('restores deep reset snapshots and clears errors and touched state atomically', async () => {
    const initial = { name: 'Ada', nested: { label: 'baseline' } }
    const model = shallowRef<LifecycleValues>(initial)
    const lifecycle = vi.fn()
    const controller = useForm<LifecycleValues>({
      fields: () => [
        { component: 'input', field: 'name', id: 'name' },
        { component: 'input', field: 'nested', id: 'nested' },
      ],
      values: model,
      onLifecycle: lifecycle,
    })

    const valuesSnapshot = controller.getValues()
    valuesSnapshot.nested!.label = 'outside mutation'
    expect(model.value.nested?.label).toBe('baseline')

    initial.nested.label = 'mutated source'
    controller.setValue('nested', { label: 'changed' })
    controller.setTouched()
    controller.setErrors({ nested: ['invalid'] })
    const reset = controller.resetForm()

    expect(model.value).toEqual({ name: 'Ada', nested: { label: 'baseline' } })
    expect(controller.errors.value).toEqual({})
    expect(controller.meta.value).toMatchObject({ dirty: false, touched: false })
    await expect(reset).resolves.toBe(true)
    expect(lifecycle).toHaveBeenLastCalledWith('form.reset', expect.objectContaining({
      errors: {},
      values: { name: 'Ada', nested: { label: 'baseline' } },
    }))
  })

  it('aborts custom async validation on reset and never publishes its late result', async () => {
    const model = shallowRef<LifecycleValues>({ name: 'Ada' })
    const onErrorsChange = vi.fn()
    let validationSignal!: AbortSignal
    const controller = useForm<LifecycleValues>({
      fields: () => [{
        component: 'input',
        field: 'name',
        id: 'name',
        validator: (_value, _values, context) => new Promise<string>((_resolve, reject) => {
          validationSignal = context.signal
          context.signal.addEventListener('abort', () => reject(context.signal.reason), { once: true })
        }),
      }],
      values: model,
      onErrorsChange,
    })

    const pending = controller.validate()
    expect(validationSignal.aborted).toBe(false)
    await expect(controller.resetForm()).resolves.toBe(true)
    expect(validationSignal.aborted).toBe(true)
    await expect(pending).resolves.toBe(false)
    expect(controller.errors.value).toEqual({})
    expect(onErrorsChange).not.toHaveBeenCalled()
  })

  it('dispatches explicit validation lifecycle and reports awaited host failures', async () => {
    const model = shallowRef<LifecycleValues>({ name: '' })
    const kinds: ConfigFormLifecycleKind[] = []
    const diagnostics: ConfigFormDiagnostic[] = []
    const controller = useForm<LifecycleValues>({
      fields: () => [{ component: 'input', field: 'name', id: 'name', required: true }],
      values: model,
      onDiagnostic: diagnostic => diagnostics.push(diagnostic),
      onLifecycle: (kind) => { kinds.push(kind) },
      onSubmit: async () => { throw new Error('host failed') },
    })

    await expect(controller.validate()).resolves.toBe(false)
    controller.setValue('name', 'Ada')
    await expect(controller.validate()).resolves.toBe(true)
    await expect(controller.handleSubmit()()).resolves.toBe(false)
    expect(kinds.filter(kind => kind.startsWith('form.validation'))).toEqual([
      'form.validationFailure',
      'form.validationSuccess',
      'form.validationSuccess',
    ])
    expect(diagnostics).toEqual([expect.objectContaining({
      code: 'CONFIG_FORM_SUBMIT_ERROR',
      message: 'host failed',
    })])
  })

  it('bounds lifecycle reentry and reports a stable diagnostic', async () => {
    const model = shallowRef({ count: 0 })
    const diagnostics: ConfigFormDiagnostic[] = []
    const controller: UseFormReturn<{ count: number }> = useForm({
      values: model,
      onDiagnostic: diagnostic => diagnostics.push(diagnostic),
      onLifecycle: (kind) => {
        if (kind === 'form.valuesChange')
          controller.setValue('count', controller.getValue('count') + 1)
      },
    })

    controller.setValue('count', 1)
    await Promise.resolve()
    expect(model.value.count).toBeLessThanOrEqual(33)
    expect(diagnostics).toContainEqual(expect.objectContaining({
      code: 'CONFIG_FORM_LIFECYCLE_REENTRY_LIMIT',
      kind: 'form.valuesChange',
    }))
  })
})
