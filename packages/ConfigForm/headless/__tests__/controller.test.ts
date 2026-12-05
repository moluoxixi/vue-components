import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createConfigFormController, defineFields } from '../index'
import { createControllerMetaService } from '../src/services/controller-meta'

interface UserForm {
  age: number
  name: string
}

interface DynamicForm {
  extra?: string
  name: string
}

describe('createConfigFormController', () => {
  it('reads one scoped field’s metadata without rebuilding the aggregate', () => {
    const instance = {
      address: { nodeId: 'name', scope: [] },
      field: 'name',
      instanceKey: 'name',
      value: 'Ada',
      valuePath: ['name'],
    }
    const readValues = vi.fn(() => ({ name: 'Ada' }))
    const listInstances = vi.fn(() => [instance])
    const meta = createControllerMetaService({
      listInstances,
      readResetValues: readValues,
      readValues,
      scoped: true,
    })
    meta.setTouched(['name'])
    listInstances.mockClear()
    readValues.mockClear()

    expect(meta.getFieldMeta('name', { ...instance, value: 'Grace' })).toEqual({ dirty: true, touched: true })
    expect(meta.getFieldMeta('name', instance)).toEqual({ dirty: false, touched: true })
    expect(listInstances).not.toHaveBeenCalled()
    expect(readValues).not.toHaveBeenCalled()
  })

  it('reads the latest model and writes immutable field updates', () => {
    let model: UserForm = { age: 18, name: 'Ada' }
    const initialModel = model
    const onChange = vi.fn()
    const onFieldChange = vi.fn()
    const controller = createConfigFormController<UserForm>({
      model: {
        read: () => model,
        write: (values) => {
          model = values
        },
      },
      onChange,
      onFieldChange,
    })

    controller.setValue('age', 19)

    expect(model).toEqual({ age: 19, name: 'Ada' })
    expect(model).not.toBe(initialModel)
    expect(onFieldChange).toHaveBeenCalledWith({
      field: 'age',
      value: 19,
      values: model,
    })
    expect(onChange).toHaveBeenCalledWith(model)
    expect(onFieldChange.mock.invocationCallOrder[0]).toBeLessThan(onChange.mock.invocationCallOrder[0])
  })

  it('supports merge, replace and defensive reads', () => {
    let model: UserForm = { age: 18, name: 'Ada' }
    const controller = createConfigFormController<UserForm>({
      model: {
        read: () => model,
        write: (values) => {
          model = values
        },
      },
    })

    const snapshot = controller.getValues()
    snapshot.name = 'changed outside'
    expect(model.name).toBe('Ada')

    controller.setValues({ name: 'Grace' })
    expect(model).toEqual({ age: 18, name: 'Grace' })

    controller.setValues({ age: 20, name: 'Lin' }, true)
    expect(model).toEqual({ age: 20, name: 'Lin' })
    expect(controller.getValue('name')).toBe('Lin')

    if (false) {
      controller.setValue('age', 21)
      controller.setValue('customField', { any: 'value' })

      // @ts-expect-error Known fields must preserve their value type.
      controller.setValue('age', 'invalid')
      // @ts-expect-error Replacing the model requires a complete TValues object.
      controller.setValues({ age: 21 }, true)
    }
  })

  it('tracks dirty and touched independently from validation triggers', async () => {
    let model: UserForm = { age: 18, name: 'Ada' }
    const onMetaChange = vi.fn()
    const controller = createConfigFormController<UserForm>({
      fields: () => [
        { component: 'input', field: 'age', id: 'age' },
        { component: 'input', field: 'name', id: 'name' },
      ],
      model: {
        read: () => model,
        write: values => model = values,
      },
      onMetaChange,
    })

    expect(controller.getMeta()).toEqual({
      dirty: false,
      fields: {
        age: { dirty: false, touched: false },
        name: { dirty: false, touched: false },
      },
      touched: false,
    })

    controller.applyFieldChange({ field: 'name', value: 'Grace' })
    expect(controller.getFieldMeta('name')).toEqual({ dirty: true, touched: false })
    expect(onMetaChange).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true, touched: false }))

    controller.setTouched('name')
    expect(controller.getFieldMeta('name')).toEqual({ dirty: true, touched: true })
    const metaChangeCount = onMetaChange.mock.calls.length
    controller.setTouched('name')
    expect(onMetaChange).toHaveBeenCalledTimes(metaChangeCount)

    const snapshot = controller.getMeta()
    snapshot.fields.name.dirty = false
    expect(controller.getFieldMeta('name').dirty).toBe(true)

    controller.setValue('name', 'Ada')
    expect(controller.getFieldMeta('name')).toEqual({ dirty: false, touched: true })

    controller.setValue('age', 19)
    controller.setTouched('age')
    controller.resetFields('name')
    expect(controller.getMeta()).toMatchObject({
      dirty: true,
      fields: {
        age: { dirty: true, touched: true },
        name: { dirty: false, touched: false },
      },
      touched: true,
    })

    controller.resetFields()
    expect(controller.getMeta()).toEqual({
      dirty: false,
      fields: {
        age: { dirty: false, touched: false },
        name: { dirty: false, touched: false },
      },
      touched: false,
    })

    await controller.submit()
    expect(controller.getMeta().fields).toMatchObject({
      age: { touched: true },
      name: { touched: true },
    })

    controller.setTouched(false)
    model = { ...model, name: 'External' }
    expect(controller.refreshMeta()).toMatchObject({ dirty: true, touched: false })
    expect(onMetaChange).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: true, touched: false }))

    controller.setValue('name', 'Ada')
    expect(controller.getMeta()).toMatchObject({ dirty: false, touched: false })
    expect(onMetaChange).toHaveBeenLastCalledWith(expect.objectContaining({ dirty: false, touched: false }))
  })

  it('tracks model-only fields without a declared field tree', async () => {
    let model: UserForm = { age: 18, name: 'Ada' }
    const onMetaChange = vi.fn()
    const controller = createConfigFormController<UserForm>({
      model: { read: () => model, write: values => model = values },
      onMetaChange,
    })

    controller.setValue('name', 'Grace')
    controller.setValues({ age: 20 })
    controller.setTouched('name')
    expect(controller.getFieldMeta('name')).toEqual({ dirty: true, touched: true })
    expect(controller.getMeta()).toEqual({
      dirty: true,
      fields: {
        age: { dirty: true, touched: false },
        name: { dirty: true, touched: true },
      },
      touched: true,
    })
    expect(onMetaChange).toHaveBeenLastCalledWith(controller.getMeta())
    controller.setTouched()
    expect(controller.getFieldMeta('age')).toEqual({ dirty: true, touched: true })

    await controller.resetFields('name')
    expect(controller.getFieldMeta('name')).toEqual({ dirty: false, touched: false })
    expect(controller.getFieldMeta('age')).toEqual({ dirty: true, touched: true })
    await controller.resetFields()
    expect(controller.getMeta()).toMatchObject({ dirty: false, touched: false })
    expect(controller.getFieldMeta('age')).toEqual({ dirty: false, touched: false })
  })

  it('includes declared, current, reset and explicitly touched flat fields in meta', async () => {
    interface PartialFields { name?: string, extra?: string, declared?: string }
    let model: PartialFields = { name: 'Ada' }
    const controller = createConfigFormController<PartialFields>({
      fields: () => [{ component: 'input', field: 'declared', id: 'declared-node' }],
      model: { read: () => model, write: values => model = values },
    })
    expect(controller.getMeta().fields).toEqual({
      declared: { dirty: false, touched: false },
      name: { dirty: false, touched: false },
    })

    controller.setValues({ extra: undefined }, true)
    controller.setTouched('missing')
    expect(controller.getMeta().fields).toEqual({
      declared: { dirty: false, touched: false },
      extra: { dirty: true, touched: false },
      missing: { dirty: false, touched: true },
      name: { dirty: true, touched: false },
    })
    const snapshot = controller.getMeta()
    snapshot.fields.name.dirty = false
    expect(controller.getFieldMeta('name').dirty).toBe(true)
    await controller.resetFields()
    expect(controller.getMeta().fields).toEqual({
      declared: { dirty: false, touched: false },
      name: { dirty: false, touched: false },
    })
  })

  it('stores __proto__ as a regular own field', () => {
    let model: ConfigFormPrototypeField = { name: 'Ada' }
    const controller = createConfigFormController<ConfigFormPrototypeField>({
      fields: () => [{
        component: 'input',
        defaultValue: 'initial',
        field: '__proto__',
        id: 'prototype-field',
      }],
      model: {
        read: () => model,
        write: values => model = values,
      },
    })

    expect(Object.hasOwn(model, '__proto__')).toBe(true)
    expect(Object.getOwnPropertyDescriptor(model, '__proto__')?.value).toBe('initial')
    expect(Object.getPrototypeOf(model)).toBe(Object.prototype)

    controller.setValue('__proto__', 'changed')
    expect(Object.hasOwn(model, '__proto__')).toBe(true)
    expect(Object.getOwnPropertyDescriptor(model, '__proto__')?.value).toBe('changed')
    expect(Object.getPrototypeOf(model)).toBe(Object.prototype)

    const meta = controller.getMeta()
    expect(Object.hasOwn(meta.fields, '__proto__')).toBe(true)
    expect(Object.getOwnPropertyDescriptor(meta.fields, '__proto__')?.value)
      .toEqual({ dirty: true, touched: false })
    expect(Object.getPrototypeOf(meta.fields)).toBe(Object.prototype)
  })

  it('owns Zod validation, readonly submission and reset lifecycle', async () => {
    let model: UserForm = { age: 17, name: '' }
    const onError = vi.fn()
    const onSubmit = vi.fn()
    const onErrorsChange = vi.fn()
    const controller = createConfigFormController<UserForm>({
      fields: () => [
        {
          component: 'input',
          field: 'age',
          id: 'age',
          readonly: true,
          schema: z.number().min(18),
        },
        {
          component: 'input',
          defaultValue: 'initial',
          field: 'name',
          id: 'name',
          required: true,
          requiredMessage: '请输入姓名',
          schema: z.string().min(2, '至少两个字符'),
        },
      ],
      model: {
        read: () => model,
        write: (values) => {
          model = values
        },
      },
      onError,
      onErrorsChange,
      onSubmit,
    })

    await expect(controller.submit()).resolves.toBe(false)
    expect(controller.getErrors()).toEqual({ name: ['请输入姓名'] })
    expect(onError).toHaveBeenCalledWith({ name: ['请输入姓名'] })

    controller.setValue('name', 'Ada')
    await expect(controller.submit()).resolves.toBe(true)
    expect(onSubmit).toHaveBeenCalledWith({ age: 17, name: 'Ada' })

    controller.resetFields('name')
    expect(model).toEqual({ age: 17, name: '' })
    expect(controller.getErrors()).toEqual({})
    expect(onErrorsChange).toHaveBeenCalled()
  })

  it('does not commit stale async cross-field validation results', async () => {
    let model: UserForm = { age: 18, name: 'Ada' }
    let releaseValidation!: () => void
    const controller = createConfigFormController<UserForm>({
      fields: () => [{
        component: 'input',
        field: 'name',
        id: 'name',
        validator: async (_value, values) => {
          await new Promise<void>((resolve) => {
            releaseValidation = resolve
          })
          return values.age >= 18 ? undefined : '未成年'
        },
      }],
      model: {
        read: () => model,
        write: (values) => {
          model = values
        },
      },
    })

    const pending = controller.validateField('name')
    controller.setValue('age', 16)
    releaseValidation()

    await expect(pending).resolves.toBe(false)
    expect(controller.getErrors()).toEqual({})
  })

  it('restores an error snapshot and rejects an older async validation result', async () => {
    let model: UserForm = { age: 18, name: 'Ada' }
    let releaseValidation!: () => void
    const controller = createConfigFormController<UserForm>({
      fields: () => [{
        component: 'input',
        field: 'name',
        id: 'name',
        validator: async () => {
          await new Promise<void>((resolve) => {
            releaseValidation = resolve
          })
          return 'Late error'
        },
      }],
      model: {
        read: () => model,
        write: values => model = values,
      },
    })

    const pending = controller.validateField('name')
    controller.setErrors({ name: ['Restored error'] })
    releaseValidation()

    await expect(pending).resolves.toBe(false)
    expect(controller.getErrors()).toEqual({ name: ['Restored error'] })
  })

  it('keeps validating active until overlapping field requests settle and only commits the latest result', async () => {
    let model: UserForm = { age: 18, name: 'Ada' }
    const releases: Array<(message?: string) => void> = []
    const onValidatingChange = vi.fn()
    const controller = createConfigFormController<UserForm>({
      fields: () => [{
        component: 'input',
        field: 'name',
        id: 'name',
        validator: () => new Promise<string | undefined>((resolve) => {
          releases.push(resolve)
        }),
      }],
      model: {
        read: () => model,
        write: values => model = values,
      },
      onValidatingChange,
    })

    const first = controller.validateField('name')
    const second = controller.validateField('name')
    expect(controller.getValidating()).toBe(true)
    expect(controller.isFieldValidating('name')).toBe(true)
    expect(onValidatingChange).toHaveBeenCalledTimes(1)
    expect(onValidatingChange).toHaveBeenLastCalledWith(true)

    releases[0]!('Stale error')
    await expect(first).resolves.toBe(false)
    expect(controller.getValidating()).toBe(true)
    expect(controller.isFieldValidating('name')).toBe(true)
    expect(onValidatingChange).toHaveBeenCalledTimes(1)
    expect(controller.getErrors()).toEqual({})

    releases[1]!('Latest error')
    await expect(second).resolves.toBe(false)
    expect(controller.getErrors()).toEqual({ name: ['Latest error'] })
    expect(controller.getValidating()).toBe(false)
    expect(controller.isFieldValidating('name')).toBe(false)
    expect(onValidatingChange.mock.calls).toEqual([[true], [false]])
  })

  it('invalidates active field validation when the field tree is refreshed', async () => {
    let model: UserForm = { age: 18, name: 'Ada' }
    let releaseValidation!: () => void
    const controller = createConfigFormController<UserForm>({
      fields: () => [{
        component: 'input',
        field: 'name',
        id: 'name',
        validator: async () => {
          await new Promise<void>((resolve) => {
            releaseValidation = resolve
          })
          return 'Stale field error'
        },
      }],
      model: {
        read: () => model,
        write: values => model = values,
      },
    })

    const pending = controller.validateField('name')
    controller.refreshReactions()
    releaseValidation()

    await expect(pending).resolves.toBe(false)
    expect(controller.getErrors()).toEqual({})
  })

  it('does not submit a model that replaced the validated snapshot', async () => {
    let model: UserForm = { age: 18, name: 'Ada' }
    let releaseValidation!: () => void
    const onError = vi.fn()
    const onSubmit = vi.fn()
    const controller = createConfigFormController<UserForm>({
      fields: () => [{
        component: 'input',
        field: 'name',
        id: 'name',
        validator: async () => {
          await new Promise<void>((resolve) => {
            releaseValidation = resolve
          })
        },
      }],
      model: {
        read: () => model,
        write: values => model = values,
      },
      onError,
      onSubmit,
    })

    const pending = controller.submit()
    model = { age: 18, name: '' }
    releaseValidation()

    await expect(pending).resolves.toBe(false)
    expect(onSubmit).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('applies hidden and disabled submission filters before readonly semantics', async () => {
    let model: UserForm = { age: 18, name: 'private' }
    const onSubmit = vi.fn()
    const controller = createConfigFormController<UserForm>({
      fields: () => [
        { component: 'input', field: 'age', id: 'age' },
        { component: 'input', field: 'name', hidden: true, id: 'name', readonly: true },
      ],
      model: {
        read: () => model,
        write: values => model = values,
      },
      onSubmit,
    })

    await expect(controller.submit()).resolves.toBe(true)
    expect(onSubmit).toHaveBeenCalledWith({ age: 18 })
  })

  it('uses defaults from fields added after controller creation when resetting', () => {
    let model: DynamicForm = { name: 'Ada' }
    const fields: Array<Record<string, unknown>> = [
      { component: 'input', field: 'name', id: 'name' },
    ]
    const controller = createConfigFormController<DynamicForm>({
      fields: () => fields as never,
      model: {
        read: () => model,
        write: values => model = values,
      },
    })

    fields.push({ component: 'input', defaultValue: 'new default', field: 'extra', id: 'extra' })
    controller.setValue('extra', 'changed')
    controller.resetFields('extra')
    expect(model).toEqual({ extra: 'new default', name: 'Ada' })

    controller.setValue('extra', 'changed again')
    controller.resetFields()
    expect(model).toEqual({ extra: 'new default', name: 'Ada' })
  })

  it('keeps field helpers typed against the model', () => {
    const { defineField } = defineFields<UserForm>()
    const field = defineField({
      component: 'input',
      field: 'age',
      id: 'age',
      schema: z.number(),
    })

    expect(field.field).toBe('age')

    if (false) {
      // @ts-expect-error The schema output must match the model field type.
      defineField({
        component: 'input',
        field: 'age',
        id: 'age-invalid',
        schema: z.string(),
      })
    }
  })
})

interface ConfigFormPrototypeField {
  [field: string]: unknown
  name: string
}
