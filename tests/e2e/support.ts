import { expect, type Locator, type Page } from '@playwright/test'

export const testId = (page: Page, id: string): Locator => page.getByTestId(id)

export const readState = async (locator: Locator): Promise<string> => {
  const attribute = await locator.getAttribute('data-status')
  if (attribute !== null) {
    return attribute.trim()
  }
  return (await locator.innerText()).trim()
}

export const expectState = async (
  page: Page,
  id: string,
  expected: string,
  timeout: number
): Promise<void> => {
  await expect.poll(() => readState(testId(page, id)), { timeout }).toBe(expected)
}

export const readTextValue = async (locator: Locator): Promise<string> =>
  locator.evaluate((element) => {
    if (element instanceof HTMLTextAreaElement) {
      return element.value
    }
    if (element instanceof HTMLInputElement) {
      return element.value
    }
    return element.textContent ?? ''
  })

export const configureOpenAiCompatibleProvider = async (page: Page): Promise<void> => {
  await testId(page, 'provider-kind').selectOption('openai-compatible')
  await testId(page, 'provider-base-url').fill('http://127.0.0.1:8791/v1')
  await testId(page, 'provider-model').fill('test-model')
  await testId(page, 'provider-key').fill('test-key')
  await testId(page, 'save-provider').click()
}

export const probeRows = (page: Page): Locator =>
  page.locator(
    '[data-testid="probe-result"][data-check], [data-testid="probe-result"] [data-check]'
  )

export const probeRow = (page: Page, check: string): Locator =>
  page.locator(
    `[data-testid="probe-result"][data-check="${check}"], [data-testid="probe-result"] [data-check="${check}"]`
  )