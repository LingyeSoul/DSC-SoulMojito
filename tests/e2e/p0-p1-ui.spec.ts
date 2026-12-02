import { expect, test } from '@playwright/test'
import { testId } from './support'

test('the panel search finds feature aliases and keeps the keyboard loop', async ({ page }) => {
  await page.goto('/')
  await testId(page, 'open-management-panel').click()
  const search = testId(page, 'panel-section-search')
  await expect(search).toBeVisible()

  await search.fill('剧本')
  await expect(testId(page, 'full-panel-tab-scriptPlay')).toBeVisible()
  await expect(testId(page, 'full-panel-tab-novels')).toHaveCount(0)

  await search.fill('workbench')
  await expect(testId(page, 'full-panel-tab-workbench')).toBeVisible()
  await expect(testId(page, 'full-panel-tab-scriptPlay')).toHaveCount(0)

  await search.fill('no-such-section')
  await expect(testId(page, 'panel-search-empty')).toBeVisible()

  // Esc clears the filter before the host modal sees it.
  await search.press('Escape')
  await expect(search).toHaveValue('')
  await expect(testId(page, 'full-panel-tab-overview')).toBeVisible()

  // Down from the search field lands on the first visible section.
  await search.focus()
  await search.press('ArrowDown')
  const first = page.locator('[data-testid^="full-panel-tab-"]').first()
  await expect(first).toBeFocused()
})

test('the phone section jump reaches a distant section', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await testId(page, 'open-mobile-sider').click()
  await testId(page, 'open-management-panel').click()
  const jump = testId(page, 'panel-section-jump')
  await expect(jump).toBeVisible()
  await jump.click()
  await testId(page, 'panel-jump-novels').click()
  await expect(testId(page, 'full-panel-tab-novels')).toHaveAttribute('aria-selected', 'true')
  await expect(testId(page, 'novel-title')).toBeVisible()
})

test('the new P1 panels render their working surfaces', async ({ page }) => {
  await page.goto('/')
  await testId(page, 'open-management-panel').click()
  await testId(page, 'full-panel-tab-scriptPlay').click()
  await expect(testId(page, 'script-play-import')).toBeVisible()
  await testId(page, 'full-panel-tab-workbench').click()
  await expect(testId(page, 'workbench-instructions')).toBeVisible()
  await testId(page, 'full-panel-tab-novels').click()
  await expect(testId(page, 'novel-title')).toBeVisible()
})

test('the sidebar has one scroll region and no nested list scrollers', async ({ page }) => {
  await page.goto('/')
  const scroll = testId(page, 'sider-scroll')
  await expect(scroll).toBeVisible()
  const styles = await scroll.evaluate((element) => ({
    overflow: getComputedStyle(element).overflowY,
    lists: [...element.querySelectorAll('[role="list"]')].map(
      (list) => getComputedStyle(list).overflowY
    ),
  }))
  expect(styles.overflow).toBe('auto')
  expect(styles.lists.every((value) => value === 'visible')).toBe(true)
})