import type { ConfigFormNode, ConfigFormReactionError } from '../index'
import { describe, expect, it, vi } from 'vitest'
import { shallowRef } from 'vue'
import { applyConfigFormReactions, useForm } from '../index'

interface ReactionForm {
  enabled: boolean
  mode?: string
  name?: string
  summary?: string
}

function reactionFields(): ConfigFormNode<ReactionForm, string>[] {
  return [
    {
      component: 'input',
      field: 'enabled',
      id: 'enabled',
      reactions: [{
        id: 'enable-mode',
        when: {
          kind: 'compare',
          operator: 'eq',
          left: { kind: 'field', field: 'enabled' },
          right: { kind: 'literal', value: true },
        },
        then: [
          { kind: 'setValue', target: 'mode', value: { kind: 'literal', value: 'active' } },
          { kind: 'setState', target: 'name', state: { disabled: false, required: true } },
          { kind: 'setProps', target: 'name', props: { placeholder: { kind: 'field', field: 'mode' } } },
          { kind: 'validate', target: 'name' },
        ],
        else: [
          { kind: 'clearValue', target: 'mode' },
          { kind: 'setState', target: 'name', state: { disabled: true, required: false } },
        ],
      }],
    },
    {
      component: 'input',
      field: 'mode',
      id: 'mode',
      reactions: [{
        id: 'copy-mode',
        when: {
          kind: 'compare',
          operator: 'eq',
          left: { kind: 'field', field: 'mode' },
          right: { kind: 'literal', value: 'active' },
        },
        then: [{ kind: 'setValue', target: 'summary', value: { kind: 'field', field: 'mode' } }],
        else: [{ kind: 'clearValue', target: 'summary' }],
      }],
    },
    { component: 'input', field: 'name', id: 'name', required: true, validateOn: 'change' },
    { component: 'input', field: 'summary', id: 'summary' },
  ]
}

describe('configForm reactions', () => {
  it('projects chained values, branch state, props and validation targets without mutating nodes', () => {
    const fields = reactionFields()
    const result = applyConfigFormReactions(fields, { enabled: true })

    expect(result.values).toEqual({ enabled: true, mode: 'active', summary: 'active' })
    expect(result.states.name).toEqual({ disabled: false, required: true })
    expect(result.props.name).toEqual({ placeholder: 'active' })
    expect(result.validate).toEqual(['name'])
    expect(fields[0]).not.toHaveProperty('disabled')

    const disabled = applyConfigFormReactions(fields, {
      enabled: false,
      mode: 'stale',
      summary: 'stale',
    })
    expect(disabled.values).toEqual({ enabled: false })
    expect(disabled.states.name).toEqual({ disabled: true, required: false })
  })

  it('commits one stable model and exposes reaction projections from the controller', async () => {
    const model = shallowRef<ReactionForm>({ enabled: false })
    const onChange = vi.fn()
    const onFieldChange = vi.fn()
    const controller = useForm<ReactionForm>({
      fields: reactionFields,
      values: model,
      onChange,
      onFieldChange,
    })

    controller.setValue('enabled', true)
    expect(model.value).toEqual({ enabled: true, mode: 'active', summary: 'active' })
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onFieldChange).toHaveBeenCalledWith({
      field: 'enabled',
      value: true,
      values: model.value,
    })
    expect(controller.getReactionState('name')).toEqual({ disabled: false, required: true })
    expect(controller.getReactionProps('name')).toEqual({ placeholder: 'active' })

    await vi.waitFor(() => expect(controller.errors.value).toEqual({ name: ['必填'] }))
  })

  it('fails explicitly when value effects do not converge', () => {
    const fields: ConfigFormNode<Record<string, unknown>, string>[] = [{
      component: 'input',
      field: 'a',
      id: 'a',
      reactions: [
        {
          id: 'a-to-b',
          when: { kind: 'literal', value: true },
          then: [{ kind: 'setValue', target: 'b', value: { kind: 'field', field: 'a' } }],
        },
        {
          id: 'flip-a',
          when: {
            kind: 'compare',
            operator: 'eq',
            left: { kind: 'field', field: 'b' },
            right: { kind: 'literal', value: 1 },
          },
          then: [{ kind: 'setValue', target: 'a', value: { kind: 'literal', value: 2 } }],
          else: [{ kind: 'setValue', target: 'a', value: { kind: 'literal', value: 1 } }],
        },
      ],
    }]

    expect(() => applyConfigFormReactions(fields, { a: 1, b: 1 }))
      .toThrowError(expect.objectContaining<Partial<ConfigFormReactionError>>({
        code: 'CONFIG_FORM_REACTION_CYCLE',
      }))
  })

  it('keeps prototype-like field and prop keys as own data properties', () => {
    const fields: ConfigFormNode<Record<string, unknown>, string>[] = [{
      component: 'input',
      field: 'source',
      id: 'source',
      reactions: [{
        id: 'prototype-keys',
        when: { kind: 'literal', value: true },
        then: [
          { kind: 'setValue', target: '__proto__', value: { kind: 'literal', value: 'field' } },
          {
            kind: 'setProps',
            target: '__proto__',
            props: Object.fromEntries([['__proto__', { kind: 'literal', value: 'prop' }]]),
          },
        ],
      }],
    }]
    const result = applyConfigFormReactions(fields, { source: true })

    expect(Object.getOwnPropertyDescriptor(result.values, '__proto__')?.value).toBe('field')
    expect(Object.getOwnPropertyDescriptor(result.props, '__proto__')?.value)
      .toEqual(Object.fromEntries([['__proto__', 'prop']]))
    expect(Object.getPrototypeOf(result.props)).toBeNull()
  })

  it('refreshes reaction values and projections after a dynamic field-tree replacement', () => {
    const model = shallowRef<ReactionForm>({ enabled: true })
    let fields: ConfigFormNode<ReactionForm, string>[] = reactionFields()
      .map(field => ({ ...field, reactions: undefined }))
    const onChange = vi.fn()
    const controller = useForm<ReactionForm>({
      fields: () => fields,
      values: model,
      onChange,
    })

    fields = reactionFields()
    controller.refreshReactions()

    expect(model.value).toEqual({ enabled: true, mode: 'active', summary: 'active' })
    expect(controller.getReactionProps('name')).toEqual({ placeholder: 'active' })
    expect(controller.getReactionState('name')).toEqual({ disabled: false, required: true })
    expect(onChange).toHaveBeenCalledOnce()
  })
})

it.each(['input', 'rule'])('agrees with form validation after untracked %s changes a reaction', async (mutation) => {
  const enabled = { kind: 'literal' as const, value: true }
  const values = shallowRef({ enabled: false, note: '' })
  const form = useForm({
    values,
    fields: [
      { id: 'enabled', field: 'enabled', component: 'input', reactions: [{
        id: 'toggle',
        when: { kind: 'compare', operator: 'eq', left: { kind: 'field', field: 'enabled' }, right: enabled },
        then: [{ kind: 'setState', target: 'note', state: { required: true } }],
      }] },
      { id: 'note', field: 'note', component: 'input', validateOn: ['blur', 'change'] },
    ],
  })
  if (mutation === 'input')
    values.value.enabled = true
  else
    enabled.value = false
  for (const trigger of ['submit', 'blur', 'change'] as const)
    expect(await form.validateField('note', trigger)).toBe(false)
  expect(await form.validate()).toBe(false)
  form.dispose()
})

it.each(['submit', 'blur', 'change'] as const)('checks %s against an added or retired reaction on another plain node', async (trigger) => {
  const fields: ConfigFormNode<ReactionForm, string>[] = [
    { id: 'name', field: 'name', component: 'input', validateOn: ['blur', 'change'] },
  ]
  const form = useForm<ReactionForm>({ fields, initialValues: { name: '', enabled: true } })
  const toggle: ConfigFormNode<ReactionForm, string> = {
    component: 'input',
    field: 'enabled',
    id: 'enabled',
    reactions: [{
      id: 'toggle',
      when: { kind: 'compare', left: { kind: 'field', field: 'enabled' }, operator: 'eq', right: { kind: 'literal', value: true } },
      then: [{ kind: 'setState', target: 'name', state: { required: true } }],
    }],
  }
  fields.push(toggle)
  expect(await form.validateField('name', trigger)).toBe(false)
  expect(await form.validate()).toBe(false)
  fields.pop()
  expect(await form.validateInstance({ nodeId: 'name', scope: [] }, trigger)).toBe(true)
  expect(await form.validate()).toBe(true)
  expect(form.errors.value).toEqual({})
  form.dispose()
})
