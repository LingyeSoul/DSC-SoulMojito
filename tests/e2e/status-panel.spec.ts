import { Buffer } from 'node:buffer'
import { expect, test } from '@playwright/test'
import { addModelService, testId } from './support'

const TEMPLATE = [
  '┌ 状态 · 测试 ────────┐',
  '',
  '【状态】',
  '生命 <%= status.hp %>/100　心情 <%= status.mood %>/100',
  '',
  '【处境】',
  '地点：<%= current.place %>',
  '',
  '【关系】',
  '称呼：<%= relation.name %>',
].join('\n')

const CARD = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Panel Fixture',
    description: 'A status panel fixture.',
    personality: 'Calm.',
    scenario: 'A room.',
    first_mes: 'Welcome.',
    alternate_greetings: [],
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    tags: ['e2e'],
    creator: 'e2e',
    character_version: '1',
    extensions: {
      agentTavern: {
        statusTemplate: TEMPLATE,
        initialVariables: {
          status: { hp: 72, mood: 58 },
          current: { place: '入口' },
          relation: { name: '向导' },
        },
      },
    },
  },
}

test.use({ colorScheme: 'dark', locale: 'zh-CN' })

test('status panel keeps the template line layout', async ({ page }) => {
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'panel-fixture.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(CARD)),
  })
  await testId(page, 'greeting-0').click()

  const panel = testId(page, 'status-panel')
  await expect(panel).toBeVisible()
  const text = testId(page, 'status-panel-text')
  await expect(text).toContainText('生命 72/100')
  await expect(text).toHaveCSS('white-space', 'pre')
  const content = await text.textContent()
  expect(content).toContain('\n')
  expect(content).toContain('地点：入口')
  await panel.screenshot({ path: 'test-results/status-panel.png' })
})