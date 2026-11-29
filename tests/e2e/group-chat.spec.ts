import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { addModelService, messageBodies, testId, waitForReply } from './support'

interface GroupCardFixture {
  readonly name: string
  readonly groupGreeting: string
}

/** A card whose group-only opening is the only line a group chat takes from it. */
const groupCard = ({ name, groupGreeting }: GroupCardFixture): Record<string, unknown> => ({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name,
    description: `${name} takes part in the E2E group chat.`,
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
    group_only_greetings: [groupGreeting],
  },
})

const ALICE = 'E2E Alice'
const BOB = 'E2E Bob'
const GROUP = 'E2E Party'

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
  await expect(testId(page, 'library-group-new')).toHaveCount(0)
}

const sendAndReadSpeaker = async (page: Page, text: string): Promise<string> => {
  await testId(page, 'chat-input').fill(text)
  await testId(page, 'send-message').click()
  await waitForReply(page)
  const speaker = testId(page, 'message-speaker').last()
  await expect(speaker).toBeVisible()
  return ((await speaker.textContent()) ?? '').trim()
}

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('a group chat opens with each member, lets Auto choose, and answers as the picked member', async ({
  page,
}) => {
  const pageErrors: string[] = []
  page.on('pageerror', (error) => pageErrors.push(error.message))

  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await expect(testId(page, 'import-character-primary')).toBeVisible()

  await importCard(page, { name: ALICE, groupGreeting: `${ALICE} opens the group.` })
  await importCard(page, { name: BOB, groupGreeting: `${BOB} opens the group.` })

  // The group editor creates the definition; the sidebar then offers it as an owner.
  await createGroup(page)
  await testId(page, 'group-item').first().click()
  await expect(testId(page, 'group-start-screen')).toBeVisible()
  await expect(testId(page, 'active-character')).toHaveText(GROUP)
  await expect(testId(page, 'group-start-member-name')).toHaveText([ALICE, BOB])

  // A group chat opens with one message per enabled member, each spoken under its own name.
  await testId(page, 'group-start-chat').click()
  await expect(testId(page, 'chat-input')).toBeVisible()
  await expect(messageBodies(page)).toHaveText([
    `${ALICE} opens the group.`,
    `${BOB} opens the group.`,
  ])
  await expect(testId(page, 'message-speaker')).toHaveText([ALICE, BOB])
  await expect(testId(page, 'member-picker')).toBeVisible()
  await expect(testId(page, 'member-picker')).toHaveAttribute('data-value', '')

  // Auto leaves the choice to the runtime strategy; the reply still names its member.
  await testId(page, 'chat-input').fill('Hello, who answers?')
  await testId(page, 'send-message').click()
  await waitForReply(page)
  const autoSpeaker = ((await testId(page, 'message-speaker').last().textContent()) ?? '').trim()
  expect([ALICE, BOB]).toContain(autoSpeaker)

  // Picking the other member makes the next reply come from that member explicitly.
  const other = autoSpeaker === ALICE ? BOB : ALICE
  await testId(page, 'member-picker').click()
  await page.getByRole('option', { name: other, exact: true }).click()
  await expect(testId(page, 'member-picker')).toHaveAttribute('data-value', other)
  const pickedSpeaker = await sendAndReadSpeaker(page, `Now answer as yourself, ${other}.`)
  expect(pickedSpeaker).toBe(other)

  await expect(pageErrors).toEqual([])
})

test('a group file round-trips through export and import, and delete removes only the definition', async ({
  page,
}) => {
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await importCard(page, { name: ALICE, groupGreeting: `${ALICE} opens the group.` })
  await importCard(page, { name: BOB, groupGreeting: `${BOB} opens the group.` })
  await createGroup(page)

  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-groups').click()
  const downloadPromise = page.waitForEvent('download')
  await testId(page, 'library-group-export').first().click()
  const download = await downloadPromise
  const path = await download.path()
  expect(path).not.toBeNull()
  const exported = await readFile(path as string)
  const json = JSON.parse(exported.toString('utf8')) as { name?: unknown; members?: unknown }
  expect(json.name).toBe(GROUP)
  expect(json.members).toEqual([ALICE, BOB])

  await testId(page, 'library-group-delete').first().click()
  await testId(page, 'confirm-accept').click()
  await expect(testId(page, 'library-group-item')).toHaveCount(0)

  await testId(page, 'library-group-import-input').setInputFiles({
    name: 'e2e-party.json',
    mimeType: 'application/json',
    buffer: exported,
  })
  await expect(testId(page, 'library-group-item')).toHaveCount(1)
  await expect(testId(page, 'library-group-item')).toContainText(GROUP)
})
