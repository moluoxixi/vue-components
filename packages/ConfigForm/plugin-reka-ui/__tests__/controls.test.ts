import { enableAutoUnmount, flushPromises, mount } from '@vue/test-utils'
import { ListboxRoot } from 'reka-ui'
import { afterEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { RekaCheckbox, RekaCombobox, RekaNumberField, RekaPinInput, RekaSelect, RekaSlider, RekaSwitch, RekaTagsInput } from '../index'
import { options } from './fixture'
import FocusFixture from './FocusFixture.vue'
import FormSemantics from './FormSemantics.vue'

afterEach(() => document.body.replaceChildren())
enableAutoUnmount(afterEach)

function fixture(manual = false) {
  const wrapper = mount(FocusFixture, { props: { manual }, attachTo: document.body })
  function read(key: string) {
    return JSON.parse(wrapper.get(`[data-${key}]`).text()) as Record<string, unknown>
  }
  return {
    get: (name: string) => wrapper.get<HTMLElement>(`[aria-label="${name}"]`),
    leave: async () => {
      wrapper.get<HTMLElement>('#outside').element.focus()
      await flushPromises()
    },
    calls: () => read('calls'),
    writes: () => read('writes'),
    wrapper,
  }
}

describe.each([false, true])('real Reka controls (handwritten %s)', (manual) => {
  it('checks an indeterminate value and validates once when leaving the control', async () => {
    const { get, writes, calls, leave } = fixture(manual)
    const checkbox = get('check')
    expect(checkbox.attributes('aria-checked')).toBe('mixed')
    checkbox.element.focus()
    await checkbox.trigger('click')
    expect(checkbox.attributes('aria-checked')).toBe('true')
    expect(calls()).toEqual({})
    get('enabled').element.focus()
    await get('enabled').trigger('click')
    await leave()
    expect(calls()).toEqual({ check: [true], enabled: [true] })
    expect(writes()).toEqual({ check: 1, enabled: 1 })
  })

  it('tracks the whole group including keyboard and multipart inputs', async () => {
    const { wrapper, get, leave, writes, calls } = fixture(manual)
    const radios = wrapper.findAll<HTMLElement>('[role="radio"]')
    radios[0]!.element.focus()
    radios[1]!.element.focus()
    await radios[1]!.trigger('click')
    await flushPromises()
    expect(calls()).toEqual({})
    const pins = wrapper.findAll<HTMLInputElement>('[data-reka-pin-input]')
    pins[0]!.element.focus()
    await pins[0]!.setValue('0')
    pins[1]!.element.focus()
    await pins[1]!.setValue('4')
    expect(calls()).toEqual({ radio: ['alpha'] })
    const thumbs = wrapper.findAll<HTMLElement>('[role="slider"]')
    thumbs[0]!.element.focus()
    await thumbs[0]!.trigger('keydown', { key: 'ArrowRight' })
    thumbs[1]!.element.focus()
    expect(calls()).toEqual({ radio: ['alpha'], pin: [['0', '4']] })
    const tags = get('tags')
    tags.element.focus()
    await tags.setValue('red')
    await tags.trigger('keydown', { key: 'Enter' })
    await leave()
    expect(writes()).toEqual({ radio: 1, pin: 2, range: 1, tags: 1 })
    expect(calls()).toMatchObject({ range: [[21, 80]], tags: [['blue', 'red']] })
  })

  it('commits number input before validating blur and skips repeated values', async () => {
    const { get, calls, leave, writes } = fixture(manual)
    const count = get('count')
    count.element.focus()
    await count.setValue('15')
    await count.trigger('keydown', { key: 'Enter' })
    await leave()
    expect(writes()).toEqual({ count: 1 })
    expect(calls()).toEqual({ count: [15] })
  })

  it.each(['city', 'search'])('waits for the portalled %s choice before blurring', async (key) => {
    const { get, leave, calls, writes } = fixture(manual)
    const trigger = get(key)
    trigger.element.focus()
    await trigger.trigger('keydown', { key: 'ArrowDown' })
    const option = () => document.body.querySelectorAll<HTMLElement>('[role="option"]')[1]!
    await flushPromises()
    expect(trigger.attributes('aria-expanded')).toBe('true')
    expect(option().textContent).toContain('Alpha')
    option().focus()
    await flushPromises()
    expect(calls()).toEqual({})
    if (key === 'city') {
      option().dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter' }))
    }
    else {
      option().click()
    }
    await flushPromises()
    await nextTick()
    expect(trigger.attributes('aria-expanded')).toBe('false')
    expect(calls()).toEqual({ [key]: ['alpha'] })
    await leave()
    expect(calls()).toEqual({ [key]: ['alpha'] })
    expect(writes()).toEqual({ [key]: 1 })
  })
})

it('retains a filtered keyboard choice when a layout change moves the pointer off the anchor', async () => {
  const combo = mount(RekaCombobox, { props: { options }, attachTo: document.body })
  const root = combo.getComponent(ListboxRoot)
  const input = combo.get('input')
  expect(root.element.contains(input.element)).toBe(true)
  await root.trigger('pointerleave')
  input.element.focus()
  await input.trigger('keydown', { key: 'ArrowDown' })
  await flushPromises()
  await input.setValue('Bet')
  await flushPromises()
  const active = input.attributes('aria-activedescendant')
  expect(document.getElementById(active!)?.textContent).toContain('Beta')
  await root.trigger('pointerleave')
  expect(input.attributes('aria-activedescendant')).toBe(active)
  await input.trigger('keydown', { key: 'Enter' })
  await flushPromises()
  expect(combo.emitted('update:modelValue')).toEqual([['beta']])
  expect(combo.emitted('blur')).toHaveLength(1)
})

it('uses relatedTarget before the browser has focused the next part of a closed control', async () => {
  const combo = mount(RekaCombobox, { props: { options }, attachTo: document.body })
  const toggle = combo.get('button')
  const input = combo.get('input')
  await toggle.trigger('focusin')
  toggle.element.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: input.element }))
  await nextTick()
  expect(combo.emitted('blur')).toBeUndefined()
  input.element.focus()
  input.element.blur()
  await nextTick()
  expect(combo.emitted('blur')).toHaveLength(1)
})

it.each(['pointerup', 'pointercancel', 'unmount'] as const)('finishes outside dismissal on %s without duplicate blur', async (finish) => {
  const { get, wrapper, calls } = fixture()
  const trigger = get('city')
  trigger.element.focus()
  await trigger.trigger('keydown', { key: 'ArrowDown' })
  await flushPromises()
  // Reka subscribes on the next task so the press that opened the portal is ignored.
  await new Promise(resolve => setTimeout(resolve, 0))
  const outside = wrapper.get<HTMLElement>('#outside')
  await outside.trigger('pointerdown', { pointerType: 'mouse', button: 0 })
  outside.element.focus()
  await flushPromises()
  expect(trigger.attributes('aria-expanded')).toBe('false')
  expect(calls()).toEqual({})
  if (finish === 'unmount')
    await wrapper.get('button').trigger('click')
  await outside.trigger(finish === 'pointercancel' ? finish : 'pointerup')
  await outside.trigger('click')
  await flushPromises()
  expect(calls()).toEqual(finish === 'unmount' ? {} : { city: [null] })
})

it('does not publish a late blur when locked while open', async () => {
  const { get, wrapper, calls, writes } = fixture()
  const trigger = get('city')
  trigger.element.focus()
  await trigger.trigger('keydown', { key: 'ArrowDown' })
  await flushPromises()
  expect(document.querySelector('[role="option"]')).not.toBeNull()
  await wrapper.findAll('button')[1]!.trigger('click')
  await flushPromises()
  expect(trigger.attributes('disabled')).toBeDefined()
  expect(trigger.element.closest('[title]')?.getAttribute('title')).toContain('禁用')
  expect(document.querySelector('[role="option"]')).toBeNull()
  expect(calls()).toEqual({})
  expect(writes()).toEqual({})
})

it('renders manual readonly labels instead of editable controls and handles empty values', async () => {
  const select = mount(RekaSelect, { props: { modelValue: 0, options, readonly: true }, attrs: { 'id': 'place', 'aria-label': 'Location' } })
  expect(select.get('#place').text()).toBe('Zero')
  expect(select.get('#place').attributes('aria-readonly')).toBe('true')
  expect(select.find('button').exists()).toBe(false)
  const pin = mount(RekaPinInput, { props: { modelValue: ['4', '2'], mask: true, readonly: true }, attrs: { kind: 'otp' } })
  expect(pin.text()).toBe('••')
  const check = mount(RekaCheckbox, { attrs: { 'aria-label': 'Accept' } })
  expect(check.get('[role="checkbox"]').attributes('aria-checked')).toBe('false')
  expect(check.get('[role="checkbox"]').attributes('aria-label')).toBe('Accept')
  const flag = mount(RekaSwitch, { props: { falseLabel: 'Off', trueLabel: 'On' }, attrs: { 'aria-label': 'Enable' } })
  expect(flag.get('[role="switch"]').attributes('aria-label')).toBe('Enable')
  expect(flag.text()).toBe('Off')
  await flag.setProps({ modelValue: true })
  expect(flag.text()).toBe('On')
  const number = mount(RekaNumberField, { props: { min: 1, max: 10 } })
  expect(number.get('input').element.value).toBe('')
  await number.setProps({ modelValue: 1 })
  expect(number.find('span[title]').attributes('title')).toContain('最小')
  await number.setProps({ modelValue: 10 })
  expect(number.find('span[title]').attributes('title')).toContain('最大')
  const slider = mount(RekaSlider, { props: { min: 5, modelValue: [] } })
  const defaultSlider = mount(RekaSlider)
  await flushPromises()
  expect(slider.get('[role="slider"]').attributes('aria-valuenow')).toBe('5')
  expect(defaultSlider.get('[role="slider"]').attributes('aria-valuenow')).toBe('0')
  expect(slider.emitted('update:modelValue')).toBeUndefined()
  await slider.get('[role="slider"]').trigger('keydown', { key: 'ArrowRight' })
  expect(slider.emitted('update:modelValue')).toEqual([[[6]]])
  expect(mount(RekaTagsInput).find('input').exists()).toBe(true)
  const combo = mount(RekaCombobox, { props: { multiple: true, options } })
  expect(combo.get('[role="combobox"]').attributes('aria-expanded')).toBe('false')
})

it('passes help and invalid state to every part without duplicating IDs or leaking props to a portal', async () => {
  const attrs = { 'id': 'first-digit', 'aria-label': 'Code', 'aria-invalid': 'true', 'aria-describedby': 'help' }
  const pin = mount(RekaPinInput, { props: { length: 3 }, attrs })
  const range = mount(RekaSlider, { props: { modelValue: [5, 10] }, attrs })
  await flushPromises()
  for (const control of [pin, range]) {
    expect(control.findAll('#first-digit')).toHaveLength(1)
    const parts = control.findAll('[data-reka-pin-input], [role="slider"]')
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      expect(part.attributes('aria-invalid')).toBe('true')
      expect(part.attributes('aria-describedby')).toBe('help')
    }
  }
  const select = mount(RekaSelect, { props: { options, modelValue: 'alpha' }, attrs, attachTo: document.body })
  const trigger = select.get('[role="combobox"]')
  expect(trigger.attributes('id')).toBe('first-digit')
  await trigger.trigger('keydown', { key: 'ArrowDown' })
  await flushPromises()
  expect(document.querySelector('[role="listbox"]')).not.toBeNull()
  expect(document.querySelector('[role="listbox"] [aria-invalid]')).toBeNull()
})

it('names all composite controls and keeps the part-specific Reka descriptions', async () => {
  const wrapper = mount(FormSemantics, { props: { manual: false, named: true, override: null }, attachTo: document.body })
  await flushPromises()
  const group = wrapper.get('[role="radiogroup"]')
  expect(group.attributes('aria-labelledby')).toBe(wrapper.get('[data-field="kind"] label').attributes('id'))
  for (const field of ['price', 'pin']) {
    const item = wrapper.get(`[data-field="${field}"]`)
    const label = item.get('label')
    const parts = item.findAll('[role="slider"], [data-reka-pin-input]')
    expect(parts).toHaveLength(field === 'price' ? 2 : 4)
    expect(label.attributes('for')).toBe(parts[0]!.attributes('id'))
    for (const part of parts) {
      expect(part.attributes('aria-label')).toBeTruthy()
      expect(part.attributes('aria-labelledby')).toBe(`${label.attributes('id')} ${part.attributes('id')}`)
      expect(document.getElementById(part.attributes('id')!)).toBe(part.element)
    }
  }
})
