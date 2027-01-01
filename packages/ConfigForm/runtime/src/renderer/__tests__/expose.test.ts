import type { ConfigFormRendererExpose } from '../types'
import { useForm } from '@moluoxixi/config-form-headless'
import { describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { createConfigFormRendererExpose } from '../services'

interface TestValues {
  age: number
  name: string
}

describe('createConfigFormRendererExpose', () => {
  it('exposes the current form by identity and delegates only UI and data actions', async () => {
    const form = useForm({ initialValues: { age: 18, name: 'Ada' } })
    const data = {
      scrollToField: vi.fn(),
      scrollToFirstError: vi.fn(),
      getVariables: vi.fn(() => ({ count: 1 })),
      getDataSourceState: vi.fn(() => ({ sourceId: 'source', status: 'idle' as const })),
      getOptionState: vi.fn(() => undefined),
      loadDataSource: vi.fn(async () => ({ sourceId: 'source', status: 'empty' as const, data: [] })),
      submit: vi.fn(async () => true),
    }
    const renderer = shallowRef<ConfigFormRendererExpose<TestValues> | null>(null)
    const expose = createConfigFormRendererExpose(renderer)
    expect(() => expose.form).toThrow('ConfigFormRenderer is not mounted.')
    renderer.value = { form, ...data }
    expect(expose.form).toBe(form)
    expose.form.setValue('name', 'Grace')
    expect(form.getValues()).toEqual({ age: 18, name: 'Grace' })
    expose.scrollToField('name')
    expose.scrollToFirstError()
    expect(data.scrollToField).toHaveBeenCalledWith('name')
    expect(data.scrollToFirstError).toHaveBeenCalledOnce()
    expect(expose.getVariables()).toEqual({ count: 1 })
    expect(expose.getDataSourceState('source')).toMatchObject({ status: 'idle' })
    expect(expose.getOptionState({ nodeId: 'name', scope: [] })).toBeUndefined()
    await expect(expose.loadDataSource('source', { force: true })).resolves.toMatchObject({ status: 'empty' })
    expect(data.loadDataSource).toHaveBeenCalledWith('source', { force: true })

    const replacement = useForm({ initialValues: { age: 30, name: 'Lin' } })
    renderer.value = { ...data, form: replacement, getVariables: () => ({ count: 2 }) }
    expect(expose.form).toBe(replacement)
    expect(expose.getVariables()).toEqual({ count: 2 })
    await expect(expose.submit()).resolves.toBe(true)
    expect(data.submit).toHaveBeenCalledOnce()
    renderer.value = null
    expect(() => expose.form).toThrow('ConfigFormRenderer is not mounted.')
    form.dispose()
    replacement.dispose()
    if (false) {
      // @ts-expect-error Known fields must preserve their value type.
      expose.form.setValue('age', 'invalid')
      // @ts-expect-error Replacing values requires a complete model.
      expose.form.setValues({ age: 21 }, true)
    }
  })
})
