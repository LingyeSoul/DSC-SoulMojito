import { expect, test, type Page } from '@playwright/test'
import { addModelService, testId } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Panel Bard',
    description: 'A card long enough to read in the side panel.',
    personality: 'Calm',
    scenario: 'A room.',
    first_mes: 'The panel is ready.',
    alternate_greetings: [],
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    tags: ['e2e'],
    creator: 'e2e',
    character_version: '1',
    extensions: {},
  },
}

const openPanel = async (page: Page): Promise<void> => {
  await testId(page, 'chat-menu').click()
  await page.getByRole('menuitem', { name: /Open side panel|打开侧面板/ }).click()
  await expect(testId(page, 'side-panel')).toBeVisible()
}

const panelWidth = async (page: Page): Promise<number> => {
  const width = await testId(page, 'side-panel').getAttribute('data-width')
  return Number(width)
}

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('the side panel resizes by drag and keyboard, persists, and keeps its tabs usable', async ({ page }) => {
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await expect(testId(page, 'import-character-primary')).toBeVisible()
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-panel-bard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()
  await openPanel(page)

  const initial = await panelWidth(page)
  expect(initial).toBeGreaterThanOrEqual(300)

  const handle = testId(page, 'panel-resizer')
  const box = await handle.boundingBox()
  expect(box).not.toBeNull()
  if (box === null) {
    return
  }
  await page.mouse.move(box.x + box.width / 2, box.y + 120)
  await page.mouse.down()
  await page.mouse.move(box.x - 100, box.y + 120, { steps: 5 })
  await page.mouse.up()
  await expect.poll(() => panelWidth(page)).toBeGreaterThan(initial + 50)
  const dragged = await panelWidth(page)
  expect(dragged).toBeLessThanOrEqual(720)

  await handle.focus()
  await page.keyboard.press('ArrowRight')
  await expect.poll(() => panelWidth(page)).toBe(dragged - 16)

  // The last tab is reachable even when the strip overflows, and the selected tab is visible.
  await testId(page, 'panel-tab-context').click()
  await expect(testId(page, 'panel-tab-context')).toHaveAttribute('aria-selected', 'true')
  await expect(testId(page, 'panel-context')).toBeVisible()

  await page.reload()
  await expect(testId(page, 'chat-input')).toBeVisible({ timeout: 30_000 })
  await openPanel(page)
  await expect.poll(() => panelWidth(page)).toBe(dragged - 16)

  await testId(page, 'panel-resizer').dblclick()
  await expect.poll(() => panelWidth(page)).toBe(360)
})
