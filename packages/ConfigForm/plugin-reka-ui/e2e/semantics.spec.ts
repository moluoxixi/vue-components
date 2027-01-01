import { expect, test } from '@playwright/test'

for (const mode of ['configured', 'manual']) {
  for (const named of [true, false]) {
    test(`${mode} submits required ${named ? 'named' : 'unnamed'} flags through native clicks`, async ({ page }) => {
      await page.goto(`/e2e/?semantics&${mode}${named ? '&named' : ''}`)
      const accepted = page.getByRole('checkbox', { name: '确认' })
      const enabled = page.getByRole('switch', { name: '启用' })
      const mixed = page.getByRole('checkbox', { name: '混合' })
      const save = page.getByRole('button', { name: '保存' })
      for (const flag of [accepted, enabled, mixed])
        await expect(flag).toHaveAttribute('aria-required', 'true')
      await expect(mixed).toHaveAttribute('aria-checked', 'mixed')
      await expect(page.locator('input[type=checkbox][name]')).toHaveCount(named ? 3 : 0)
      const form = page.locator('form')
      const valid = await form.evaluate(el => el instanceof HTMLFormElement && el.checkValidity())
      await save.click()
      expect(valid).toBe(true)
      await expect(page.locator('#saved')).toHaveText('[[false,false,"indeterminate"]]')
      await accepted.click()
      await enabled.click()
      await mixed.click()
      await save.click()
      await expect(page.locator('#saved')).toHaveText('[[false,false,"indeterminate"],[true,true,true]]')
      expect(await page.pageErrors()).toEqual([])
    })
  }
}

test('visible labels name the radio group and distinguish every slider thumb and PIN position', async ({ page }) => {
  await page.goto('/e2e/?semantics')
  await expect(page.getByRole('radiogroup')).toHaveAccessibleName('类型')
  await expect(page.getByRole('radio', { name: 'Alpha' })).toHaveCount(1)
  const thumbs = page.getByRole('slider')
  await expect(thumbs).toHaveCount(2)
  await expect(thumbs.first()).toHaveAccessibleName(/价格.*Minimum/i)
  await expect(thumbs.last()).toHaveAccessibleName(/价格.*Maximum/i)
  for (const thumb of await thumbs.all())
    await expect(thumb).toHaveAccessibleDescription('选择区间')
  const pins = page.locator('[data-reka-pin-input]')
  await expect(pins).toHaveCount(4)
  for (let index = 0; index < 4; index++)
    await expect(pins.nth(index)).toHaveAccessibleName(new RegExp(`验证码.*${index + 1} of 4`))
  await page.getByText('验证码', { exact: true }).click()
  await expect(pins.first()).toBeFocused()
  await page.keyboard.type('03')
  await expect(pins.nth(2)).toBeFocused()
  await expect(pins.first()).toHaveAccessibleName(/验证码.*1 of 4/i)
  const ids = await page.locator('[id]').evaluateAll(nodes => nodes.map(node => node.id))
  expect(new Set(ids).size).toBe(ids.length)
  expect(await page.pageErrors()).toEqual([])
})

for (const [override, name] of [['label', '自定义'], ['reference', '外部名称']] as const) {
  test(`prioritizes explicit ARIA ${override} for every composite part`, async ({ page }) => {
    await page.goto(`/e2e/?semantics&override=${override}`)
    const parts = page.locator('[role=radiogroup], [role=slider], [data-reka-pin-input]')
    await expect(parts).toHaveCount(7)
    for (const part of await parts.all())
      await expect(part).toHaveAccessibleName(name)
  })
}

for (const mode of ['configured', 'manual']) {
  for (const named of [true, false]) {
    test(`${mode} routes empty ${named ? 'named' : 'unnamed'} Reka controls through the same submit lifecycle`, async ({ page }) => {
      await page.goto(`/e2e/?required&${mode}${named ? '&named' : ''}`)
      const fields = ['RekaRadioGroup', 'RekaSelect', 'RekaCombobox', 'RekaNumberField', 'RekaTagsInput', 'RekaPinInput']
      const result = page.locator('#result')
      const expected = {
        failures: 1,
        saves: 0,
        touched: true,
        errors: Object.fromEntries(fields.map(field => [field, ['Fill this field']])),
      }
      const blocked = await page.locator('form').evaluate(form =>
        Array.from(form.querySelectorAll('input:invalid, select:invalid'), el => el.getAttribute('name')),
      )
      await page.getByRole('button', { name: 'Save' }).click()
      expect(blocked).toEqual([])
      await expect.poll(async () => JSON.parse((await result.textContent())!)).toEqual(expected)
      for (const field of fields) {
        const control = page.locator(`[aria-label="${field}"]`).first()
        await expect(control).toHaveAttribute('aria-required', 'true')
        await expect(control).toHaveAttribute('aria-invalid', 'true')
      }
      await page.getByRole('button', { name: 'Direct' }).click()
      await expect.poll(async () => JSON.parse((await result.textContent())!)).toEqual({ ...expected, failures: 2 })
      expect(await page.pageErrors()).toEqual([])
    })
  }
}

test('explicit native requirements still block named boolean controls before Headless', async ({ page }) => {
  await page.goto('/e2e/?semantics&manual&named&native')
  const required = page.locator('input[type=checkbox][required]:invalid')
  const save = page.getByRole('button', { name: '保存' })
  await expect(required).toHaveCount(2)
  await save.click()
  await expect(page.locator('#saved')).toHaveText('[]')
  await page.getByRole('checkbox', { name: '确认' }).click()
  await expect(required).toHaveCount(1)
  await page.getByRole('switch', { name: '启用' }).click()
  await expect(required).toHaveCount(0)
  await save.click()
  await expect(page.locator('#saved')).toHaveText('[[true,true,"indeterminate"]]')
  expect(await page.pageErrors()).toEqual([])
})
