import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { startEndpointWithModels, testId } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Mobile Composer',
    description: 'A character for the phone composer.',
    personality: 'Quiet',
    scenario: 'A quiet room.',
    first_mes: 'Ready on the phone.',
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

/** A card whose group-only opening is the line a group chat takes from it. */
const groupCard = (name: string): Record<string, unknown> => ({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name,
    description: `${name} takes part in the phone group.`,
    personality: 'Concise',
    scenario: 'A shared room.',
    first_mes: `Solo opening of ${name}.`,
    alternate_greetings: [],
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    tags: ['e2e', 'group'],
    creator: 'e2e',
    character_version: '1',
    extensions: {},
    group_only_greetings: [`${name} opens the group.`],
  },
})

const ALICE = 'Phone Alice'
const BOB = 'Phone Bob'

/** The composer is the one surface the keyboard works on; its controls must stay reachable. */
const fullyVisible = (page: Page, id: string): Promise<boolean> =>
  testId(page, id).evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return (
      rect.top >= 0 &&
      rect.bottom <= window.innerHeight &&
      rect.left >= 0 &&
      rect.right <= window.innerWidth
    )
  })

const openDrawer = async (page: Page): Promise<void> => {
  await testId(page, 'open-mobile-sider').click()
}

const addModelFromDrawer = async (page: Page, baseUrl: string): Promise<void> => {
  await openDrawer(page)
  await testId(page, 'open-management-panel').click()
  await testId(page, 'full-panel-tab-settingsModels').click()
  await testId(page, 'model-add').click()
  await testId(page, 'model-name').fill('e2e')
  await testId(page, 'model-base-url').fill(`${baseUrl}/v1`)
  await testId(page, 'model-model').fill('probe-model')
  await testId(page, 'model-api-key').fill('probe')
  await testId(page, 'model-profile-form').locator('button[type="submit"]').click()
  await expect(testId(page, 'model-profile').first()).toBeVisible()
  await page.keyboard.press('Escape')
}

const importFromDrawer = async (page: Page, name: string, payload: unknown): Promise<void> => {
  await openDrawer(page)
  await testId(page, 'import-character').setInputFiles({
    name: `${name}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(payload)),
  })
  await expect(testId(page, 'active-character')).toHaveText(name)
  await page.keyboard.press('Escape')
}

const DRAFT = Array.from({ length: 26 }, () => 'this draft line keeps growing').join(' ')

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('the phone composer shows both readouts and never grows out of the frame', async ({
  page,
}) => {
  const endpoint = await startEndpointWithModels(['probe-model'])
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  await addModelFromDrawer(page, endpoint.origin)
  await page.reload()

  await expect(testId(page, 'import-character-primary')).toBeVisible()
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-mobile-composer.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  // The context ring is a readout on a phone, not a hidden desktop-only glyph.
  const ring = testId(page, 'context-ring')
  await expect(ring).toBeVisible()
  await expect(ring).toHaveAttribute('data-percent', /^\d+$/)

  // The narrowest phone still lays the row out without a sideways scroll.
  const noSideScroll = await page.evaluate(
    () => document.documentElement.scrollWidth === window.innerWidth
  )
  expect(noSideScroll).toBe(true)

  // A draft at the row limit scrolls inside the box instead of pushing the
  // composer past a short viewport.
  await page.setViewportSize({ width: 320, height: 300 })
  await testId(page, 'chat-input').fill(DRAFT)
  await expect.poll(() => fullyVisible(page, 'send-message')).toBe(true)
  await expect.poll(() => fullyVisible(page, 'composer-caveat')).toBe(true)

  // While a reply streams, the speed joins the same line as the ring.
  await page.setViewportSize({ width: 320, height: 568 })
  await testId(page, 'chat-input').fill('measure the live speed')
  await testId(page, 'send-message').click()
  await expect(testId(page, 'stop-message')).toBeVisible()
  const speed = testId(page, 'output-speed')
  await expect(speed).toBeVisible()
  await expect(speed).toHaveText(/tok\/s/)
  await expect(ring).toBeVisible()
  await expect.poll(() => fullyVisible(page, 'output-speed')).toBe(true)

  await endpoint.close()
})

test('a group chat keeps the composer on screen when the viewport is short', async ({
  page,
}) => {
  const endpoint = await startEndpointWithModels(['probe-model'])
  await page.setViewportSize({ width: 320, height: 568 })
  await page.goto('/')
  await addModelFromDrawer(page, endpoint.origin)
  await page.reload()

  await expect(testId(page, 'import-character-primary')).toBeVisible()
  await importFromDrawer(page, ALICE, groupCard(ALICE))
  await importFromDrawer(page, BOB, groupCard(BOB))

  await openDrawer(page)
  await testId(page, 'open-management-panel').click()
  await testId(page, 'full-panel-tab-groups').click()
  await testId(page, 'library-group-new').click()
  await testId(page, 'group-name').fill('Phone Party')
  await testId(page, `group-member-${ALICE}`).click()
  await testId(page, `group-member-${BOB}`).click()
  await testId(page, 'group-save').click()
  await expect(testId(page, 'library-group-item')).toContainText('Phone Party')
  await page.keyboard.press('Escape')

  await openDrawer(page)
  await testId(page, 'group-item').first().click()
  await testId(page, 'group-start-chat').click()
  await expect(testId(page, 'chat-input')).toBeVisible()
  // The member picker makes this the tallest button row the composer can have.
  await expect(testId(page, 'member-picker')).toBeVisible()

  await testId(page, 'chat-input').fill(DRAFT)
  await page.setViewportSize({ width: 320, height: 300 })
  await expect.poll(() => fullyVisible(page, 'send-message')).toBe(true)
  await expect.poll(() => fullyVisible(page, 'composer-caveat')).toBe(true)
  await expect.poll(() => fullyVisible(page, 'member-picker')).toBe(true)

  await endpoint.close()
})
