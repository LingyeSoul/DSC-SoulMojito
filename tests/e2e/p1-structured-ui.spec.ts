import { expect, test } from '@playwright/test'
import { addModelService, testId } from './support'

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Structured Bard',
    description: 'A test character for candidates, workbench and novels.',
    personality: 'Cheerful',
    scenario: 'A candle-lit tavern.',
    first_mes: 'Welcome to the tavern!',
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

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('candidates fill the composer, workbench applies a plan, and a novel commits a scene', async ({
  page,
}) => {
  const errors: string[] = []
  page.on('pageerror', (error) => errors.push(error.message))

  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'structured-bard.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  // Candidates are suggestions; picking one only fills the composer.
  await testId(page, 'candidates-open').click()
  await expect(testId(page, 'candidate-0')).toBeVisible({ timeout: 30_000 })
  await testId(page, 'candidate-0').click()
  await expect(testId(page, 'chat-input')).toHaveValue('Ask about the road.')

  // Workbench: choose the imported card, propose, apply and confirm the plan queue empties.
  await testId(page, 'open-management-panel').click()
  await testId(page, 'full-panel-tab-workbench').click()
  await testId(page, 'workbench-select').selectOption({ label: 'Structured Bard' })
  await testId(page, 'workbench-instructions').fill('Make the personality calmer under pressure.')
  await testId(page, 'workbench-propose').click()
  await expect(testId(page, 'workbench-plans')).toBeVisible({ timeout: 30_000 })
  await expect(testId(page, 'workbench-plans')).toContainText('personality')
  await page.locator('[data-testid^="workbench-apply-"]').first().click()
  await expect(testId(page, 'workbench-plans')).toHaveCount(0)

  // Card → MVU uses the same plan/approval gate and writes the card extension.
  await testId(page, 'workbench-asset').selectOption('mvu')
  await testId(page, 'workbench-select').selectOption({ label: 'Structured Bard' })
  await testId(page, 'workbench-instructions').fill('Convert this card to MVU with a small status model.')
  await testId(page, 'workbench-propose').click()
  await expect(testId(page, 'workbench-plans')).toContainText('statusTemplate', { timeout: 30_000 })
  await page.locator('[data-testid^="workbench-apply-"]').first().click()
  await expect(testId(page, 'workbench-plans')).toHaveCount(0)

  // Native Agent mode proposes through the tool and persists its conversation.
  await testId(page, 'workbench-mode').selectOption('native')
  await testId(page, 'workbench-native-input').fill('Make the personality calmer under pressure.')
  await testId(page, 'workbench-native-send').click()
  await expect(testId(page, 'workbench-native-messages')).toContainText('workbench_propose', {
    timeout: 30_000,
  })
  await expect(testId(page, 'workbench-plans')).toContainText('personality')
  await testId(page, 'workbench-native-reset').click()
  await expect(testId(page, 'workbench-native-messages')).not.toContainText('workbench_propose')

  // Novels: plan an outline, then write and commit the first scene.
  await testId(page, 'full-panel-tab-novels').click()
  await testId(page, 'novel-title').fill('The Quiet Town')
  await testId(page, 'novel-premise').fill('A traveller follows a rumour to a town that will not speak.')
  await testId(page, 'novel-create').click()
  await expect(testId(page, 'novel-detail')).toBeVisible({ timeout: 30_000 })
  await expect(testId(page, 'novel-detail')).toContainText('Arrival')
  await testId(page, 'novel-write-next').click()
  await expect(testId(page, 'novel-detail')).toContainText('OpenAI 兼容链路', { timeout: 30_000 })
  await expect(testId(page, 'novel-detail')).toContainText('ch1 / ch1-s1', { timeout: 30_000 })

  // Revision is proposed first and only replaces the commit after approval.
  await testId(page, 'novel-revision-note').fill('Compress the narration.')
  await testId(page, 'novel-revise-ch1-s1').click()
  await expect(testId(page, 'novel-pending-revision')).toBeVisible({ timeout: 30_000 })
  await testId(page, 'novel-apply-revision').click()
  await expect(testId(page, 'novel-pending-revision')).toHaveCount(0)

  // Source import goes through the same outline planner and stores the source for continuity.
  await testId(page, 'novel-title').fill('Imported Continuation')
  await testId(page, 'novel-source').fill('Once upon a time, a traveller reached a quiet town.')
  await testId(page, 'novel-import-source').click()
  await expect(testId(page, 'novel-detail')).toContainText('Imported Continuation', { timeout: 30_000 })
  await expect(testId(page, 'novel-detail')).toContainText('Arrival', { timeout: 30_000 })

  // The scheduler writes every prepared unit in the background and commits it.
  await testId(page, 'novel-schedule').click()
  await expect(testId(page, 'novel-detail')).toContainText('ch1-s1', { timeout: 30_000 })
  await expect(testId(page, 'novel-detail')).toContainText('ch1-s2', { timeout: 30_000 })
  await expect(testId(page, 'novel-detail')).toContainText('The writer subagent advances the scene.', { timeout: 30_000 })
  await expect(testId(page, 'novel-schedule')).toBeDisabled()

  // Per-novel concurrency and cross-novel canon merge.
  await testId(page, 'novel-concurrency').selectOption('3')
  await expect(testId(page, 'novel-concurrency')).toHaveValue('3')
  await testId(page, 'novel-canon-source').selectOption({ label: 'The Quiet Town' })
  await testId(page, 'novel-canon-merge').click()
  await expect(testId(page, 'novel-canon')).toContainText('A traveller follows a rumour', {
    timeout: 30_000,
  })
  await testId(page, 'novel-canon-extract').click()
  await expect(testId(page, 'novel-canon-pending')).toContainText('never reaches the quiet town', {
    timeout: 30_000,
  })
  await testId(page, 'novel-canon-apply-safe').click()
  await expect(testId(page, 'novel-canon-pending')).toHaveCount(0)
  await expect(testId(page, 'novel-canon')).toContainText('The inn stands at the crossroads.', {
    timeout: 30_000,
  })

  expect(errors).toEqual([])
})