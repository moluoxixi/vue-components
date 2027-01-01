import type * as PublicApi from '../index'
import { describe, expect, expectTypeOf, it } from 'vitest'
import {
  ConfigForm,
  ConfigFormError,
  ConfigFormRenderer,
  createConfigFormRendererExpose,
  withConfigFormInstall,
} from '../index'

describe('public api', () => {
  it('exposes the canonical Renderer entry and field helpers', () => {
    type RendererProps = PublicApi.ConfigFormProps<{ name: string }>
    type RendererExpose = PublicApi.ConfigFormExpose<{ name: string }>
    type FormContext = NonNullable<Parameters<typeof ConfigForm<{ name: string }>>[1]>

    expect(ConfigForm).toBeDefined()
    expect(ConfigFormRenderer).toBeDefined()
    expect(createConfigFormRendererExpose).toBeTypeOf('function')
    expect(withConfigFormInstall).toBeTypeOf('function')
    expectTypeOf<FormContext['emit']>().toEqualTypeOf<PublicApi.ConfigFormEmits<{ name: string }>>()
    expectTypeOf<RendererProps>().not.toHaveProperty('fields')
    expectTypeOf<RendererProps['form']['fields']>().not.toBeNever()
    expectTypeOf<RendererProps['form']>().toEqualTypeOf<PublicApi.UseFormReturn<{ name: string }>>()
    expectTypeOf<RendererExpose['scrollToField']>().toBeFunction()
  })

  it('exports the current runtime error contract', () => {
    const error = new ConfigFormError('CONFIG_FORM_TEST', 'test message', { field: 'name' })
    expect(error).toBeInstanceOf(Error)
    expect(error.code).toBe('CONFIG_FORM_TEST')
    expect(error.context).toEqual({ field: 'name' })
  })
})
