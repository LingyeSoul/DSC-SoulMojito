import { Buffer } from 'node:buffer'
import { expect, test, type Page } from '@playwright/test'
import { addModelService, openManagementSection, testId } from './support'

const TEMPLATE = [
  '┌ 状态 · 测试 ────────┐',
  '',
  '【状态】',
  '体力 <%= status.vigor %>/100　心情 <%= status.mood %>/100',
  '服从 <%= status.obedience %>/100　羞耻 <%= status.shame %>/100',
  '亲密 <%= status.intimacy %>/100　警惕 <%= status.wariness %>/100',
  '',
  '【处境】',
  '地点：<%= current.place %>',
  '任务：熟悉走廊',
  '心绪：紧张、不确定',
  '门外的脚步声时远时近。',
  '',
  '【周期】',
  '第 12/28 日 安全期',
  '距下次发情 16 天 | 压制: true',
  '',
  '【指令】',
  '无 来源：<%= command.source %>',
  '执行度 0% | 累计完成 0',
].join('\n')

const PROSE_TEMPLATE = [
  '测试角色靠在门边，尾巴轻轻扫过地板。',
  '她还没有完全放松。',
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
          status: {
            vigor: 82,
            mood: 65,
            obedience: 25,
            shame: 10,
            intimacy: 15,
            wariness: 45,
          },
          current: { place: '玄关' },
          command: { source: '无' },
        },
      },
    },
  },
}

const PROSE_CARD = {
  ...CARD,
  data: {
    ...CARD.data,
    name: 'Prose Panel Fixture',
    extensions: {
      agentTavern: {
        statusTemplate: PROSE_TEMPLATE,
        initialVariables: CARD.data.extensions.agentTavern.initialVariables,
      },
    },
  },
}

const importCard = async (page: Page, name: string, card: typeof CARD): Promise<void> => {
  await testId(page, 'import-character-primary-input').setInputFiles({
    name,
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(card)),
  })
  await testId(page, 'greeting-0').click()
}

const openSidePanel = async (page: Page): Promise<void> => {
  await testId(page, 'chat-menu').click()
  await page.getByRole('menuitem', { name: /Open side panel|打开侧面板/ }).click()
  await expect(testId(page, 'side-panel')).toBeVisible()
}

const setStatusPlacement = async (page: Page, placement: 'chat' | 'side'): Promise<void> => {
  await openManagementSection(page, 'settingsGeneral')
  const toggle = testId(page, 'setting-status-panel-side').getByRole('switch')
  const desired = placement === 'side'
  const current = (await toggle.getAttribute('aria-checked')) === 'true'
  if (current !== desired) {
    await toggle.click()
  }
  await expect(toggle).toHaveAttribute('aria-checked', desired ? 'true' : 'false')
  await page.keyboard.press('Escape')
  await expect(testId(page, 'full-panel-tab-settingsGeneral')).toHaveCount(0)
}

test.use({ colorScheme: 'dark', locale: 'zh-CN' })

test('status panel is the second side-panel tab by default', async ({ page }) => {
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await importCard(page, 'panel-fixture.json', CARD)

  await expect(testId(page, 'status-panel')).toHaveCount(0)
  await openSidePanel(page)
  const tabs = page.locator('[data-testid^="panel-tab-"]')
  await expect(tabs.nth(1)).toHaveAttribute('data-testid', 'panel-tab-status')
  await testId(page, 'panel-tab-status').click()

  const tab = testId(page, 'status-tab')
  await expect(tab).toBeVisible()
  await expect(page.getByTestId('status-gauge')).toHaveCount(6)
  await expect(page.getByTestId('status-gauge').first()).toContainText('体力')
  await expect(page.getByRole('progressbar', { name: '体力' })).toHaveAttribute(
    'aria-valuenow',
    '82'
  )
  await expect(tab).toContainText('玄关')
  await expect(tab).toContainText('安全期')
  await expect(tab).toContainText('执行度')
  await expect(tab).toContainText('门外的脚步声时远时近。')
  await testId(page, 'side-panel').screenshot({ path: 'test-results/status-side-panel.png' })
})

test('the status placement switch moves between the side panel and the chat', async ({ page }) => {
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await importCard(page, 'panel-fixture.json', CARD)

  const panel = testId(page, 'status-panel')
  await expect(panel).toHaveCount(0)
  await setStatusPlacement(page, 'chat')
  await expect(panel).toBeVisible()
  await expect(testId(page, 'status-panel-dossier')).toBeVisible()
  await expect(page.getByTestId('status-gauge')).toHaveCount(6)
  await expect(panel).toContainText('玄关')
  await expect(panel).toContainText('安全期')
  await panel.screenshot({ path: 'test-results/status-panel.png' })

  await page.setViewportSize({ width: 390, height: 900 })
  await expect(panel).not.toHaveAttribute('open', '')
  await panel.locator('summary').click()
  await expect(panel).toHaveAttribute('open', '')
  await panel.screenshot({ path: 'test-results/status-panel-mobile.png' })
  await page.setViewportSize({ width: 1280, height: 720 })

  await openSidePanel(page)
  await expect(testId(page, 'panel-tab-status')).toHaveCount(0)
  const tabs = page.locator('[data-testid^="panel-tab-"]')
  await expect(tabs.nth(1)).toHaveAttribute('data-testid', 'panel-tab-notes')

  await setStatusPlacement(page, 'side')
  await expect(panel).toHaveCount(0)
  await expect(testId(page, 'panel-tab-status')).toBeVisible()
  await testId(page, 'panel-tab-status').click()
  await expect(testId(page, 'status-tab')).toBeVisible()

  await page.reload()
  await expect(testId(page, 'chat-input')).toBeVisible({ timeout: 30_000 })
  await expect(panel).toHaveCount(0)
  await openSidePanel(page)
  await expect(testId(page, 'panel-tab-status')).toBeVisible()
})

test('the chat placement keeps unstructured text in the terminal layout', async ({ page }) => {
  await page.goto('/')
  await addModelService(page, 'http://127.0.0.1:8791/v1', 'test-model', 'test-key')
  await setStatusPlacement(page, 'chat')
  await importCard(page, 'prose-panel-fixture.json', PROSE_CARD)

  const panel = testId(page, 'status-panel')
  await expect(panel).toBeVisible()
  await expect(testId(page, 'status-panel-dossier')).toHaveCount(0)
  const text = testId(page, 'status-panel-text')
  await expect(text).toBeVisible()
  await expect(text).toHaveCSS('white-space', 'pre')
  await expect(text).toContainText('测试角色靠在门边')
  await expect(text).toContainText('她还没有完全放松。')
})