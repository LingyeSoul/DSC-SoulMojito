import { expect, test, type Page } from '@playwright/test'
import { addModelService, testId } from './support'

const ALICE = 'E2E Group Alice'
const BOB = 'E2E Group Bob'
const GROUP = 'E2E Frontend Party'

const FRONTEND = '<!doctype html><html><body><div id="group-probe">pending</div></body></html>'

const SCRIPT = [
  'function probe() {',
  "  TavernHelper.getCharacter('current').then(function (character) {",
  "    document.getElementById('group-probe').textContent =",
  "      'card:' + character.name + '|messages:' + TavernHelper.getChatMessages('0-{{lastMessageId}}').length",
  '  }, function (error) {',
  "    document.getElementById('group-probe').textContent = 'failed:' + error.message",
  '  })',
  '}',
  "eventOn('app_ready', probe)",
  'setTimeout(probe, 800)',
].join('\n')

interface GroupCardFixture {
  readonly name: string
  readonly groupGreeting: string
  readonly scripts?: readonly Readonly<Record<string, unknown>>[]
}

const groupCard = (fixture: GroupCardFixture): Record<string, unknown> => ({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: fixture.name,
    description: `${fixture.name} takes part in the E2E group frontend.`,
    personality: 'Concise',
    scenario: 'A shared room.',
    first_mes: `Solo opening of ${fixture.name}.`,
    alternate_greetings: [],
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    tags: ['e2e', 'group'],
    creator: 'e2e',
    character_version: '1',
    extensions:
      fixture.scripts === undefined
        ? {}
        : { tavern_helper: { scripts: fixture.scripts } },
    group_only_greetings: [fixture.groupGreeting],
  },
})

const importCard = async (page: Page, fixture: GroupCardFixture): Promise<void> => {
  await testId(page, 'import-character').setInputFiles({
    name: `${fixture.name}.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(groupCard(fixture))),
  })
  await expect(testId(page, 'active-character')).toHaveText(fixture.name)
}

const createGroup = async (page: Page): Promise<void> => {
  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-groups').click()
  await testId(page, 'library-group-new').click()
  await testId(page, 'group-name').fill(GROUP)
  await testId(page, `group-member-${ALICE}`).click()
  await testId(page, `group-member-${BOB}`).click()
  await testId(page, 'group-save').click()
  await expect(testId(page, 'groups-section')).toBeVisible()
  await expect(testId(page, 'library-group-item')).toContainText(GROUP)
  await page.keyboard.press('Escape')
}

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('a group floor renders its frontend and runs the speaker card scripts', async ({ page }) => {
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await expect(testId(page, 'import-character-primary')).toBeVisible()

  await importCard(page, {
    name: ALICE,
    groupGreeting: FRONTEND,
    scripts: [{ type: 'script', id: 'group-probe', name: 'Group probe', info: '', content: SCRIPT }],
  })
  await importCard(page, { name: BOB, groupGreeting: `${BOB} opens the group.` })
  await createGroup(page)

  await testId(page, 'group-item').first().click()
  await expect(testId(page, 'group-start-screen')).toBeVisible()
  await testId(page, 'group-start-chat').click()
  await expect(testId(page, 'chat-input')).toBeVisible()
  await expect(testId(page, 'message-speaker')).toHaveText([ALICE, BOB])

  const frame = testId(page, 'message-0').getByTestId('frontend-frame')
  await expect(frame).toBeVisible({ timeout: 30_000 })
  const inner = testId(page, 'message-0').frameLocator('[data-testid="frontend-frame"]')
  await expect(inner.locator('#group-probe')).toHaveText(`card:${ALICE}|messages:2`)
})
