import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { readState, testId } from './support'
import {
  ASSISTANT_REPLY,
  CHARACTER_GREETING,
  CHARACTER_NAME,
  PRESET_NAME,
  WORLD_NAME,
  WORLD_TRIGGER,
  characterFilePayload,
  worldFilePayload,
} from './workspace-fixtures'

test.skip(({ browserName }) => browserName === 'webkit', 'Playwright WebKit has no working OPFS (microsoft/playwright#18235)')

const VIEWPORT = { width: 1280, height: 900 }

const assistantRows = (page: Page): Locator =>
  page.locator('[data-testid="message"][data-role="assistant"]')
const userRows = (page: Page): Locator =>
  page.locator('[data-testid="message"][data-role="user"]')

interface WorkspaceProbe {
  __dscBootstrapDone?: boolean
  __dscInflight?: number
  __dscDrained?: boolean
}

/**
 * Observes the frozen worker protocol from the test side. `__dscDrained` only flips after a
 * macrotask once no RPC is in flight, so every `.then` chain that may issue follow-up requests
 * (import -> bootstrap -> list chats) has settled before the test proceeds.
 */
const installWorkspaceProbe = (): void => {
  const scope = window as Window & WorkspaceProbe
  scope.__dscBootstrapDone = false
  scope.__dscInflight = 0
  scope.__dscDrained = true
  const NativeWorker = window.Worker
  window.Worker = new Proxy(NativeWorker, {
    construct(target, args) {
      const worker = Reflect.construct(target, args) as Worker
      const postMessage = worker.postMessage.bind(worker)
      const wrapped = (message: unknown, transfer?: readonly Transferable[]): void => {
        const data = message as { type?: unknown; id?: unknown } | null
        if (data !== null && data.type === 'tavern.rpc' && typeof data.id === 'string') {
          scope.__dscInflight = (scope.__dscInflight ?? 0) + 1
          scope.__dscDrained = false
        }
        postMessage(message, transfer as Transferable[])
      }
      worker.postMessage = wrapped as typeof worker.postMessage

      worker.addEventListener('message', (event: MessageEvent<unknown>) => {
        const data = event.data as { type?: unknown; ok?: unknown; value?: unknown } | null
        if (data === null || data.type !== 'tavern.rpc.result') {
          return
        }
        scope.__dscInflight = Math.max(0, (scope.__dscInflight ?? 0) - 1)
        if (data.ok === true) {
          const value = data.value
          if (value !== null && typeof value === 'object') {
            const record = value as Readonly<Record<string, unknown>>
            if (Array.isArray(record['characters']) && Array.isArray(record['presets'])) {
              scope.__dscBootstrapDone = true
            }
          }
        }
        window.setTimeout(() => {
          if ((scope.__dscInflight ?? 0) === 0) {
            scope.__dscDrained = true
          }
        }, 0)
      })
      return worker
    },
  })
}

/** Waits until bootstrap has rendered and every chained RPC has settled. */
const waitForSettled = async (page: Page): Promise<void> => {
  await page.waitForFunction(
    () => {
      const scope = window as Window & WorkspaceProbe
      return (
        scope.__dscBootstrapDone === true &&
        scope.__dscDrained === true &&
        (scope.__dscInflight ?? 0) === 0
      )
    },
    undefined,
    { timeout: 20_000 }
  )
}

const openWorkspace = async (page: Page): Promise<void> => {
  await page.setViewportSize(VIEWPORT)
  await page.goto('/workspace.html')
  await waitForSettled(page)
  await expect(testId(page, 'workspace-error')).toHaveText('')
}

const saveProvider = async (page: Page): Promise<void> => {
  await testId(page, 'provider-base-url').fill('http://127.0.0.1:8791/v1')
  await testId(page, 'provider-model').fill('test-model')
  await testId(page, 'provider-key').fill('test-key')
  await testId(page, 'save-provider').click()
  await expect(page.getByText('Provider 配置已保存到本地。')).toBeVisible()
}

const importCharacter = async (page: Page): Promise<void> => {
  await testId(page, 'character-file').setInputFiles(characterFilePayload())
  const select = testId(page, 'character-select')
  await expect(select.locator('option', { hasText: CHARACTER_NAME })).toHaveCount(1)
  await select.selectOption(CHARACTER_NAME)
  await expect(select).toHaveValue(CHARACTER_NAME)
  await waitForSettled(page)
}

const importWorld = async (page: Page): Promise<void> => {
  await testId(page, 'world-file').setInputFiles(worldFilePayload())
  const select = testId(page, 'world-select')
  await expect(select.locator('option', { hasText: WORLD_NAME })).toHaveCount(1)
  await select.selectOption(WORLD_NAME)
  await expect(select).toHaveValue(WORLD_NAME)
  await waitForSettled(page)
}

/** Creates a fresh chat and returns its id from the newest `chat-list` entry. */
const createChat = async (page: Page): Promise<string> => {
  const entries = testId(page, 'chat-list').locator('[data-chat-id]')
  const before = await entries.count()

  await testId(page, 'create-chat').click()
  await expect(entries).toHaveCount(before + 1)

  await expect.poll(() => readState(testId(page, 'chat-status'))).toMatch(/^(idle|finished)$/)
  await expect(assistantRows(page).filter({ hasText: CHARACTER_GREETING })).toHaveCount(1)
  await waitForSettled(page)

  const chatIds = await entries.evaluateAll((elements) =>
    elements.map((element) => element.getAttribute('data-chat-id') ?? '')
  )
  const newest = chatIds.sort().at(-1)
  expect(typeof newest).toBe('string')
  return newest ?? ''
}

/** Selects a chat from `chat-list` and waits until its greeting is on screen. */
const openChat = async (page: Page, chatId: string): Promise<void> => {
  await page.locator(`[data-testid="chat-list"] [data-chat-id="${chatId}"]`).click()
  await expect(assistantRows(page).filter({ hasText: CHARACTER_GREETING })).toHaveCount(1)
}

test('workspace imports assets, chats and persists the reply across a reload', async ({ page }) => {
  await page.addInitScript(installWorkspaceProbe)

  await openWorkspace(page)
  await saveProvider(page)

  // Reload before importing anything: the saved provider must hydrate from IndexedDB.
  await page.reload()
  await openWorkspace(page)
  await expect(testId(page, 'provider-base-url')).toHaveValue('http://127.0.0.1:8791/v1')
  await expect(testId(page, 'provider-model')).toHaveValue('test-model')
  await expect(testId(page, 'provider-key')).toHaveValue('test-key')

  await importCharacter(page)
  await importWorld(page)
  await testId(page, 'preset-select').selectOption(PRESET_NAME)
  await expect(testId(page, 'preset-select')).toHaveValue(PRESET_NAME)
  await waitForSettled(page)

  const chatId = await createChat(page)
  expect(chatId).toMatch(/^chat-\d+\.jsonl$/)

  const userText = `Tell me about the ${WORLD_TRIGGER}.`
  const input = testId(page, 'chat-input')
  await input.pressSequentially(userText)
  await expect(input).toHaveValue(userText)
  await waitForSettled(page)
  await testId(page, 'send-message').click()

  await expect.poll(() => readState(testId(page, 'chat-status'))).toBe('finished')
  await expect
    .poll(async () => {
      const streaming = testId(page, 'streaming-text')
      return (
        (await streaming.count()) === 0 || (await streaming.first().innerText()).trim() === ''
      )
    })
    .toBe(true)
  await expect(testId(page, 'workspace-error')).toHaveText('')

  await expect(userRows(page).filter({ hasText: userText })).toHaveCount(1)
  await expect(assistantRows(page).filter({ hasText: ASSISTANT_REPLY })).toHaveCount(1)

  // Reload: OPFS persistence only counts if the reply survives a full page cycle.
  await page.reload()
  await openWorkspace(page)

  await testId(page, 'character-select').selectOption(CHARACTER_NAME)
  await expect(testId(page, 'character-select')).toHaveValue(CHARACTER_NAME)
  await openChat(page, chatId)

  await expect(userRows(page).filter({ hasText: userText })).toHaveCount(1)
  await expect(assistantRows(page).filter({ hasText: ASSISTANT_REPLY })).toHaveCount(1)

  const downloadPromise = page.waitForEvent('download')
  await testId(page, 'export-backup').click()
  const download = await downloadPromise
  const backupPath = await download.path()
  if (backupPath === null) {
    throw new Error('ZIP backup download did not produce a local path')
  }
  await testId(page, 'import-backup').setInputFiles(backupPath)
  await expect(page.getByText(/已导入 \d+ 个文件/)).toBeVisible()
  await waitForSettled(page)
  await openChat(page, chatId)
  await expect(assistantRows(page).filter({ hasText: ASSISTANT_REPLY })).toHaveCount(1)
})
