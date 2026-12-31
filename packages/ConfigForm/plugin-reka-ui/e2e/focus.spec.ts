import type { Page } from '@playwright/test'
import { expect, test } from '@playwright/test'

async function expectField(page: Page, key: string, calls: unknown[], writes = 0) {
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => resolve())))
  const log = JSON.parse((await page.locator('[data-calls]').textContent())!) as Record<string, unknown[]>
  const changes = JSON.parse((await page.locator('[data-writes]').textContent())!) as Record<string, number>
  expect(log[key] ?? [], `validation of ${key}`).toEqual(calls)
  expect(changes[key] ?? 0, `writes to ${key}`).toBe(writes)
}

for (const mode of ['configured', 'manual']) {
  test.describe(mode, () => {
    const errors: string[] = []
    test.beforeEach(async ({ page }) => {
      errors.length = 0
      page.on('console', (message) => {
        if (message.type() === 'error' || message.text().includes('[Vue warn]'))
          errors.push(message.text())
      })
      await page.goto(`/e2e/?${mode}`)
      await expect(page.locator('#outside')).toBeVisible()
    })
    test.afterEach(async ({ page }) => {
      expect(await page.pageErrors()).toEqual([])
      expect(errors).toEqual([])
    })

    for (const key of ['city', 'search']) {
      test(`${key} ignores opening and portal navigation, validates the committed choice exactly once`, async ({ page }) => {
        const trigger = page.getByRole('combobox', { name: key })
        await trigger.focus()
        await trigger.press('ArrowDown')
        const option = page.getByRole('option', { name: 'Alpha' })
        await expect(option).toBeVisible()
        await expect(page.locator('#app [role="option"]')).toHaveCount(0)
        if (key === 'search') {
          await option.focus()
          await trigger.focus()
        }
        await page.keyboard.press('ArrowDown')
        await expectField(page, key, [])
        await option.click()
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await expectField(page, key, ['alpha'], 1)
        await page.locator('#outside').click()
        await expectField(page, key, ['alpha'], 1)
      })

      test(`${key} separates Escape from leaving and outside dismissal`, async ({ page }) => {
        const trigger = page.getByRole('combobox', { name: key })
        await trigger.click()
        await expect(page.getByRole('option', { name: 'Alpha' })).toBeVisible()
        await expectField(page, key, [])
        await page.keyboard.press('Escape')
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await expect(trigger).toBeFocused()
        await expectField(page, key, [])
        await page.locator('#outside').click()
        await expectField(page, key, [null])
        await trigger.click()
        await expect(page.getByRole('option', { name: 'Alpha' })).toBeVisible()
        await expectField(page, key, [null])
        await page.locator('#outside').click()
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await expect(page.locator('#outside')).toBeFocused()
        await expectField(page, key, [null, null])
        await trigger.click()
        await expect(page.getByRole('option', { name: 'Alpha' })).toBeVisible()
        await page.locator('#background').click()
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await expect(trigger).not.toBeFocused()
        await expectField(page, key, [null, null, null])
      })

      test(`${key} releases the portal when the field locks or hides`, async ({ page }) => {
        const trigger = page.getByRole('combobox', { name: key })
        for (const action of ['lock', 'visibility']) {
          await trigger.click()
          await expect(page.getByRole('option', { name: 'Alpha' })).toBeVisible()
          await page.getByText(`Toggle ${action}`).dispatchEvent('click')
          await expect(page.locator('[role="option"]')).toHaveCount(0)
          if (action === 'lock')
            await expect(trigger).toBeDisabled()
          else
            await expect(trigger).toHaveCount(0)
          await page.getByText(`Toggle ${action}`).dispatchEvent('click')
          await expect(trigger).toHaveAttribute('aria-expanded', 'false')
          await expectField(page, key, [])
        }
      })

      test(`${key} ignores late events after unmounting an open popup`, async ({ page }) => {
        await page.getByRole('combobox', { name: key }).click()
        await expect(page.getByRole('option', { name: 'Beta' })).toBeVisible()
        await page.getByText('Toggle form').dispatchEvent('click')
        await expect(page.locator('[role="option"]')).toHaveCount(0)
        await page.locator('#outside').focus()
        await expectField(page, key, [])
      })
    }

    test('keeps the combobox active when toggling its trigger, then validates on Tab', async ({ page }) => {
      const input = page.getByRole('combobox', { name: 'search' })
      const toggle = page.getByRole('button', { name: '切换选项' }).first()
      await toggle.click()
      await expect(input).toBeFocused()
      await expect(input).toHaveAttribute('aria-expanded', 'true')
      await toggle.click()
      await expect(input).toHaveAttribute('aria-expanded', 'false')
      await expectField(page, 'search', [])
      await input.click()
      await expect(input).toHaveAttribute('aria-expanded', 'true')
      await expectField(page, 'search', [])
      await input.press('Tab')
      await expect(input).toHaveAttribute('aria-expanded', 'false')
      await expect(input).not.toBeFocused()
      await expectField(page, 'search', [null])
    })

    test('moves between portals without a focus loop or crossing field events', async ({ page }) => {
      const city = page.locator('[aria-label="city"]')
      const search = page.locator('[aria-label="search"]')
      await city.click()
      await expect(page.getByRole('option', { name: 'Alpha' })).toBeVisible()
      await search.click()
      await expect(search).toBeFocused()
      await expect(city).toHaveAttribute('aria-expanded', 'false')
      await expect(search).toHaveAttribute('aria-expanded', 'true')
      await expectField(page, 'city', [null])
      await expectField(page, 'search', [])
      await search.fill('Bet')
      await expect(page.getByRole('option')).toHaveCount(1)
      await search.hover()
      await search.press('ArrowDown')
      const match = page.getByRole('option', { name: 'Beta' })
      await expect(match).toHaveAttribute('data-highlighted', '')
      await page.getByText('Toggle form').hover()
      await expect(search).toBeFocused()
      await expect(match).toHaveAttribute('data-highlighted', '')
      await search.press('Enter')
      await expect(search).toHaveValue('Beta')
      await page.locator('#outside').click()
      await expectField(page, 'search', ['beta'], 1)
      await expectField(page, 'city', [null])
    })

    for (const key of ['many', 'lookup']) {
      test(`${key} keeps focus across choices and validates the full array on exit`, async ({ page }) => {
        const trigger = page.getByRole('combobox', { name: key })
        await trigger.click()
        await expect(page.getByRole('option', { name: 'Blocked' })).toBeDisabled()
        await page.getByRole('option', { name: 'Zero' }).click()
        await page.getByRole('option', { name: 'Beta' }).click()
        await expectField(page, key, [], 2)
        await page.locator('#outside').click()
        await expect(trigger).toHaveAttribute('aria-expanded', 'false')
        await expectField(page, key, [[0, 'beta']], 2)
        if (key === 'lookup')
          await expect(trigger).toHaveValue('Zero、Beta')
        else
          await expect(trigger).toContainText('Zero, Beta')
      })
    }

    test('radio navigation and PIN auto-advance stay inside the field', async ({ page }) => {
      const first = page.getByRole('radio', { name: 'Zero' })
      await first.focus()
      await first.press('ArrowRight')
      await expect(page.getByRole('radio', { name: 'Alpha' })).toBeFocused()
      await expectField(page, 'radio', [], 1)
      await page.getByRole('radio', { name: 'Beta' }).click()
      await expectField(page, 'radio', [], 2)
      const pins = page.locator('[data-reka-pin-input]')
      await pins.first().focus()
      await expectField(page, 'radio', ['beta'], 2)
      await page.keyboard.type('03')
      await expect(pins.nth(2)).toBeFocused()
      await expectField(page, 'pin', [], 2)
      await page.locator('#outside').focus()
      await expectField(page, 'pin', [['0', '3']], 2)
    })

    test('checkbox, switch, number, slider and tags have one write per change', async ({ page }) => {
      const check = page.getByRole('checkbox', { name: 'check' })
      await expect(check).toHaveAttribute('aria-checked', 'mixed')
      await check.press('Space')
      await expect(check).toBeChecked()
      await expectField(page, 'check', [], 1)
      await page.getByRole('switch', { name: 'enabled' }).press('Space')
      await expectField(page, 'check', [true], 1)
      const count = page.getByRole('spinbutton', { name: 'count' })
      await count.fill('12')
      await expectField(page, 'enabled', [true], 1)
      await count.press('Enter')
      const sliders = page.getByRole('slider')
      await sliders.first().focus()
      await expectField(page, 'count', [12], 1)
      await sliders.first().press('ArrowRight')
      await sliders.last().focus()
      await expectField(page, 'range', [], 1)
      const tags = page.getByRole('textbox', { name: 'tags' })
      await tags.fill('red')
      await expectField(page, 'range', [[21, 80]], 1)
      await tags.press('Enter')
      await page.locator('#outside').focus()
      await expectField(page, 'tags', [['blue', 'red']], 1)
    })

    test('change validation runs once when selection also closes the popup', async ({ page }) => {
      await page.goto(`/e2e/?${mode}&change`)
      const check = page.getByRole('checkbox', { name: 'check' })
      await check.click()
      await expect(check).toHaveAttribute('aria-checked', 'true')
      await check.click()
      await expect(check).toHaveAttribute('aria-checked', 'false')
      await expectField(page, 'check', [true, false], 2)
      await page.getByRole('combobox', { name: 'city' }).click()
      await page.getByRole('option', { name: 'Beta' }).click()
      await page.locator('#outside').click()
      await expectField(page, 'city', ['beta'], 1)
    })
  })
}

test.describe('touch dismissal', () => {
  test.use({ hasTouch: true })
  for (const key of ['city', 'search']) {
    test(`${key} closes on an outside tap with one blur`, async ({ page }) => {
      await page.goto('/e2e/')
      const trigger = page.getByRole('combobox', { name: key })
      await trigger.tap()
      await expect(page.getByRole('option', { name: 'Alpha' })).toBeVisible()
      await expectField(page, key, [])
      await page.locator('#outside').tap()
      await expect(trigger).toHaveAttribute('aria-expanded', 'false')
      await expectField(page, key, [null])
      expect(await page.pageErrors()).toEqual([])
    })
  }
})
