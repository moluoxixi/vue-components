import type { ConfigFormLifecycleKind, FormConfiguration, UseFormReturn } from '../index'
import { describe, expect, it, vi } from 'vitest'
import { reactive, shallowReactive, shallowRef } from 'vue'
import { useForm } from '../index'

interface Values { name: string }
type Boundary = 'reset' | 'clear' | 'clear instance' | 'schema' | 'dispose'

function fixture(options: Partial<FormConfiguration<Values>> = {}) {
  const values = shallowRef<Values>({ name: 'unchanged' })
  const onSubmit = vi.fn()
  const onError = vi.fn()
  const onDiagnostic = vi.fn()
  const controller = useForm<Values>({
    values,
    fields: () => [{ id: 'name', field: 'name', component: 'input', required: true }],
    onSubmit,
    onError,
    onDiagnostic,
    ...options,
  })
  return { controller, onSubmit, onError, onDiagnostic }
}

function cancel(controller: UseFormReturn<Values>, boundary: Boundary): void {
  if (boundary === 'reset')
    void controller.resetForm()
  if (boundary === 'clear')
    controller.clearValidate()
  if (boundary === 'clear instance')
    controller.clearInstanceValidate({ nodeId: 'name', scope: [] })
  if (boundary === 'schema') {
    controller.updateValueSchema({
      valueScopes: [],
      scopedFields: [{ nodeId: 'name', field: 'name' }],
    })
  }
  if (boundary === 'dispose')
    controller.dispose()
}

const boundaries: Boundary[] = ['reset', 'clear', 'clear instance', 'schema', 'dispose']

describe('headless submit operation isolation', () => {
  it.each(boundaries)('rejects a same-value %s inside onValidatingChange(false)', async (boundary) => {
    let once = true
    const { controller, onSubmit, onError } = fixture({
      onValidatingChange: (validating) => {
        if (!validating && once) {
          once = false
          cancel(controller, boundary)
        }
      },
    })
    await expect(controller.handleSubmit()()).resolves.toBe(false)
    expect(controller.getValues()).toEqual({ name: 'unchanged' })
    expect(onSubmit).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(controller.isValidating.value).toBe(false)
    if (boundary !== 'dispose') {
      await expect(controller.handleSubmit()()).resolves.toBe(true)
      expect(onSubmit).toHaveBeenCalledOnce()
    }
  })

  it.each(boundaries)('rejects %s queued in the validation completion microtask', async (boundary) => {
    let once = true
    const { controller, onSubmit } = fixture({
      onValidatingChange: (validating) => {
        if (!validating && once) {
          once = false
          queueMicrotask(() => cancel(controller, boundary))
        }
      },
    })
    await expect(controller.handleSubmit()()).resolves.toBe(false)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(controller.getValues()).toEqual({ name: 'unchanged' })
  })

  it.each(['form.beforeSubmit', 'form.validationSuccess', 'form.submit'] as const)(
    'rejects reset from %s even when reset restores the same values',
    async (kind) => {
      let once = true
      const { controller, onSubmit } = fixture({
        onLifecycle: (current) => {
          if (current === kind && once) {
            once = false
            void controller.resetForm()
          }
        },
      })
      await expect(controller.handleSubmit()()).resolves.toBe(false)
      expect(onSubmit).not.toHaveBeenCalled()
      await expect(controller.handleSubmit()()).resolves.toBe(true)
      expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ name: 'unchanged' })
    },
  )

  const pendingCases: Array<[ConfigFormLifecycleKind, Boundary]> = [
    ['form.beforeSubmit', 'reset'],
    ['form.validationSuccess', 'reset'],
    ['form.submit', 'reset'],
    ['form.beforeSubmit', 'clear'],
    ['form.validationSuccess', 'clear instance'],
    ['form.submit', 'schema'],
    ['form.beforeSubmit', 'dispose'],
  ]
  it.each(pendingCases)('settles a permanent %s hook on %s and releases the submit lock', async (kind, boundary) => {
    let started!: () => void
    const entered = new Promise<void>(resolve => started = resolve)
    let first = true
    let signal!: AbortSignal
    const { controller, onSubmit, onDiagnostic } = fixture({
      onLifecycle: (current, context) => {
        if (current !== kind || !first)
          return
        first = false
        signal = context.signal
        started()
        return new Promise<void>(() => {})
      },
    })
    const pending = controller.handleSubmit()()
    await entered
    expect(signal.aborted).toBe(false)
    await expect(controller.handleSubmit()()).resolves.toBe(false)
    cancel(controller, boundary)
    expect(signal.aborted).toBe(true)
    await expect(pending).resolves.toBe(false)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(onDiagnostic).not.toHaveBeenCalled()
    if (boundary !== 'dispose') {
      await expect(controller.handleSubmit()()).resolves.toBe(true)
      expect(onSubmit).toHaveBeenCalledOnce()
    }
  })

  it.each(boundaries)('releases the lock after %s cancels an abort-ignoring permanent validator', async (boundary) => {
    let first = true
    const { controller, onSubmit } = fixture({ fields: () => [{
      id: 'name',
      field: 'name',
      component: 'input',
      validator: () => {
        if (!first)
          return undefined
        first = false
        return new Promise<string>(() => {})
      },
    }] })
    const pending = controller.handleSubmit()()
    expect(controller.isValidating.value).toBe(true)
    cancel(controller, boundary)
    await expect(pending).resolves.toBe(false)
    expect(controller.isValidating.value).toBe(false)
    expect(onSubmit).not.toHaveBeenCalled()
    if (boundary !== 'dispose') {
      await expect(controller.handleSubmit()()).resolves.toBe(true)
      expect(onSubmit).toHaveBeenCalledOnce()
    }
  })

  it('checks lifetime again after touched notifications and transforms', async () => {
    let resetOnTouched = true
    const { controller, onSubmit } = fixture({
      onMetaChange: (meta) => {
        if (meta.touched && resetOnTouched) {
          resetOnTouched = false
          void controller.resetForm()
        }
      },
    })
    await expect(controller.handleSubmit()()).resolves.toBe(false)
    expect(onSubmit).not.toHaveBeenCalled()
    let transformOnce = true
    const transformed = fixture({ fields: () => [{
      id: 'name',
      field: 'name',
      component: 'input',
      transform: (value) => {
        if (transformOnce) {
          transformOnce = false
          void transformed.controller.resetForm()
        }
        return value
      },
    }] })
    await expect(transformed.controller.handleSubmit()()).resolves.toBe(false)
    expect(transformed.onSubmit).not.toHaveBeenCalled()
  })
})

describe('validation freshness at submission boundaries', () => {
  it.each(['sync', 'microtask'])('rejects a server error added at validation completion (%s)', async (timing) => {
    const { controller, onSubmit } = fixture({
      onValidatingChange(active) {
        if (active)
          return
        const reject = () => controller.setErrors({ name: ['taken'] })
        if (timing === 'sync')
          reject()
        else
          queueMicrotask(reject)
      },
    })
    expect(await controller.validate()).toBe(false)
    expect(await controller.handleSubmit()()).toBe(false)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(controller.errors.value.name).toEqual(['taken'])
    controller.dispose()
  })

  it.each([
    ['validate', 'form.validationSuccess'],
    ['submit', 'form.validationSuccess'],
    ['submit', 'form.submit'],
  ] as const)('checks %s again after %s without a value change', async (action, stage) => {
    for (const update of ['server', 'field', 'rule']) {
      const entered = Promise.withResolvers<void>()
      const wait = Promise.withResolvers<void>()
      let rejected = false
      const { controller, onSubmit } = fixture({
        fields: [{ id: 'name', field: 'name', component: 'input', validator: () => rejected ? 'taken' : undefined }],
        onLifecycle(kind) {
          if (kind === stage) {
            entered.resolve()
            return wait.promise
          }
        },
      })
      const result = action === 'validate' ? controller.validate() : controller.handleSubmit()()
      await entered.promise
      if (update === 'server') {
        controller.setErrors({ name: ['taken'] })
      }
      else if (update === 'field') {
        rejected = true
        expect(await controller.validateField('name')).toBe(false)
      }
      else {
        controller.defineField('name', { validator: () => 'taken' })
      }
      wait.resolve()
      expect(await result, update).toBe(false)
      expect(onSubmit).not.toHaveBeenCalled()
      expect(controller.isSubmitting.value).toBe(false)
      if (update !== 'rule')
        expect(controller.errors.value.name).toEqual(['taken'])
      controller.dispose()
    }
  })

  it.each(['validator', 'form.validationSuccess', 'form.submit'])('releases the submit lock when a newer request supersedes a pending %s', async (stage) => {
    const entered = Promise.withResolvers<AbortSignal>()
    const wait = Promise.withResolvers<void>()
    let first = true
    const { controller, onSubmit } = fixture({
      fields: [{
        component: 'input',
        field: 'name',
        id: 'name',
        validator(_value, _values, context) {
          if (first && stage === 'validator') {
            entered.resolve(context.signal)
            return wait.promise
          }
          return first ? undefined : 'taken'
        },
      }],
      onLifecycle(kind, context) {
        if (first && kind === stage) {
          entered.resolve(context.signal)
          return wait.promise
        }
      },
    })
    const result = controller.handleSubmit()()
    const signal = await entered.promise
    first = false
    try {
      expect(await controller.validateField('name')).toBe(false)
      expect(signal.aborted).toBe(true)
      expect(await Promise.race([result, new Promise(resolve => setTimeout(resolve, 0))])).toBe(false)
      expect(controller.isSubmitting.value).toBe(false)
      expect(controller.isValidating.value).toBe(false)
      expect(controller.errors.value.name).toEqual(['taken'])
      expect(onSubmit).not.toHaveBeenCalled()
    }
    finally {
      wait.resolve()
      controller.dispose()
    }
  })
})

it.each(['sync', 'microtask'])('rejects a manual rule replaced at validation completion (%s)', async (timing) => {
  let first = true
  const { controller } = fixture({
    onValidatingChange(active) {
      if (active || !first)
        return
      first = false
      const update = () => controller.defineField('name', { validator: () => 'new rule' })
      if (timing === 'sync')
        update()
      else
        queueMicrotask(update)
    },
  })
  expect(await controller.validate()).toBe(false)
  expect(await controller.validateField('name')).toBe(false)
  expect(controller.errors.value.name).toEqual(['new rule'])
  controller.dispose()
})

it('does not abort a completed form request when another field is checked later', async () => {
  let completed!: AbortSignal
  const { controller } = fixture({
    onLifecycle(kind, context) {
      if (kind === 'form.validationSuccess')
        completed = context.signal
    },
  })
  expect(await controller.handleSubmit()()).toBe(true)
  expect(await controller.validateField('name')).toBe(true)
  expect(completed.aborted).toBe(false)
  controller.dispose()
})

it.each(['validator', 'form.validationSuccess', 'form.submit'])('does not let blur cancel a valid pending %s', async (stage) => {
  const entered = Promise.withResolvers<AbortSignal>()
  const gate = Promise.withResolvers<void>()
  const validator = vi.fn((_value: unknown, _values: unknown, context: { signal: AbortSignal }) => {
    if (stage === 'validator') {
      entered.resolve(context.signal)
      return gate.promise
    }
  })
  const { controller, onSubmit } = fixture({
    fields: [{ id: 'name', component: 'input', field: 'name', validator, validateOn: 'blur' }],
    onLifecycle(kind, context) {
      if (kind === stage) {
        entered.resolve(context.signal)
        return gate.promise
      }
    },
  })
  const binding = controller.bindField('name')
  const blur = binding.value.onBlur as () => void
  const result = controller.handleSubmit()()
  const signal = await entered.promise
  blur()
  expect(signal.aborted).toBe(false)
  gate.resolve()
  expect(await result).toBe(true)
  expect(validator).toHaveBeenCalledOnce()
  expect(onSubmit).toHaveBeenCalledExactlyOnceWith({ name: 'unchanged' })
  controller.dispose()
})

it.each(['key', 'address'])('keeps the %s result revocable through validation completion', async (target) => {
  for (const sync of [true, false]) {
    let first = true
    const { controller } = fixture({
      onValidatingChange(active) {
        if (active || !first)
          return
        first = false
        const replace = () => controller.defineField('name', { validator: () => 'new rule' })
        if (sync)
          replace()
        else
          queueMicrotask(replace)
      },
    })
    const pending = target === 'key' ? controller.validateField('name') : controller.validateInstance({ nodeId: 'name', scope: [] })
    expect(await pending).toBe(false)
    expect(await controller.validateField('name')).toBe(false)
    expect(controller.errors.value.name).toEqual(['new rule'])
    controller.dispose()
  }
})

it('keeps explicit blur validation independent from the automatic blur of a submitting control', async () => {
  const entered = Promise.withResolvers<void>()
  const gate = Promise.withResolvers<void>()
  let denied = false
  const { controller, onSubmit } = fixture({
    fields: [{ id: 'name', field: 'name', component: 'input', validateOn: 'blur', validator: () => denied ? 'taken' : undefined }],
    onLifecycle(kind) {
      if (kind === 'form.submit') {
        entered.resolve()
        return gate.promise
      }
    },
  })
  const pending = controller.handleSubmit()()
  await entered.promise
  denied = true
  expect(await controller.validateField('name', 'blur')).toBe(false)
  gate.resolve()
  expect(await pending).toBe(false)
  expect(onSubmit).not.toHaveBeenCalled()
  expect(controller.errors.value.name).toEqual(['taken'])
  controller.dispose()
})

it.each(['beforeSubmit', 'touch'])('keeps server errors received during %s before validation starts', async (stage) => {
  let first = true
  const gate = Promise.withResolvers<void>()
  const { controller, onSubmit } = fixture({
    onLifecycle(kind) {
      if (stage === 'beforeSubmit' && kind === 'form.beforeSubmit')
        return gate.promise
    },
    onMetaChange(meta) {
      if (stage === 'touch' && first && meta.touched) {
        first = false
        controller.setErrors({ name: ['taken'] })
      }
    },
  })
  const pending = controller.handleSubmit()()
  if (stage === 'beforeSubmit')
    controller.setErrors({ name: ['taken'] })
  gate.resolve()
  expect(await pending).toBe(false)
  expect(controller.errors.value.name).toEqual(['taken'])
  expect(onSubmit).not.toHaveBeenCalled()
  expect(controller.isSubmitting.value).toBe(false)
  expect(await controller.handleSubmit()()).toBe(true)
  expect(onSubmit).toHaveBeenCalledOnce()
  controller.dispose()
})

it.each(['field', 'submit'])('retires a hanging field validator when a newer %s covers it', async (next) => {
  const gate = Promise.withResolvers<void>()
  let first: AbortSignal | undefined
  const onValidatingChange = vi.fn()
  const { controller } = fixture({
    fields: [{
      id: 'name',
      field: 'name',
      component: 'input',
      validator(_value, _values, context) {
        if (!first) {
          first = context.signal
          return gate.promise
        }
      },
    }],
    onValidatingChange,
  })
  try {
    const previous = controller.validateField('name')
    const valid = next === 'field' ? await controller.validateField('name') : await controller.handleSubmit()()
    expect(valid).toBe(true)
    expect(first?.aborted).toBe(true)
    expect(controller.isValidating.value).toBe(false)
    expect(controller.isFieldValidating('name')).toBe(false)
    expect(onValidatingChange.mock.calls).toEqual([[true], [false]])
    expect(await previous).toBe(false)
  }
  finally {
    gate.resolve()
    controller.dispose()
  }
})

it.each(['plain', 'reactive', 'shallow'])('does not publish success after a %s rule changes at field completion', async (mode) => {
  const nodes = [{ id: 'name', field: 'name' as const, component: 'input', required: true, validator: (): string | undefined => undefined }]
  const fields = mode === 'reactive' ? reactive(nodes) : mode === 'shallow' ? shallowReactive(nodes) : nodes
  let first = true
  const { controller } = fixture({
    fields,
    onValidatingChange(active) {
      if (active || !first)
        return
      first = false
      queueMicrotask(() => {
        fields[0]!.validator = () => 'taken'
      })
    },
  })
  expect(await controller.validateField('name')).toBe(false)
  expect(await controller.validateField('name')).toBe(false)
  expect(controller.errors.value.name).toEqual(['taken'])
  controller.dispose()
})
