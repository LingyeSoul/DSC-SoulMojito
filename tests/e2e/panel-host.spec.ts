import { expect, test } from '@playwright/test'
import { openManagementSection, testId } from './support'

interface PanelTestContext {
  readonly slots: {
    readonly replace: (
      descriptor: { readonly name: string },
      component: () => unknown
    ) => () => void
  }
}

interface PanelTestWindow {
  readonly __ModuleLoader__: {
    readonly load: (registration: {
      readonly id: string
      readonly factory: (require: (specifier: string) => unknown) => {
        readonly apply: (ctx: PanelTestContext) => () => void
      }
    }) => void
  }
  readonly __SoulMojitoPanelHost__: { readonly mount: (id: string) => void }
}

/**
 * A bundle that follows the DSH ModuleLoader contract can replace host slots.
 * This tiny bundle replaces the footer and overlay and proves the loader and
 * registry hand both mounts to the shell.
 */
test('a DSH-style panel bundle mounts into the shell slots', async ({ page }) => {
  await page.goto('/')
  await expect(testId(page, 'open-management-panel')).toBeVisible()

  const loaderKind = await page.evaluate(
    () => typeof (window as unknown as PanelTestWindow).__ModuleLoader__?.load
  )
  expect(loaderKind).toBe('function')

  await page.evaluate(() => {
    const host = window as unknown as PanelTestWindow
    host.__ModuleLoader__.load({
      id: 'e2e-panel',
      factory: (require) => {
        // The loader's built-in react module is the same React copy the shell renders.
        const React = require('react') as {
          readonly createElement: (
            type: string,
            props: Record<string, unknown>,
            child: string
          ) => unknown
        }
        return {
          apply: (ctx) => {
            const disposeFooter = ctx.slots.replace({ name: 'sidebar.footer.action' }, () =>
              React.createElement('button', { id: 'e2e-panel-footer', type: 'button' }, 'panel')
            )
            const disposeOverlay = ctx.slots.replace({ name: 'shell.overlay' }, () =>
              React.createElement('div', { id: 'e2e-panel-overlay' }, 'overlay')
            )
            return () => {
              disposeFooter()
              disposeOverlay()
            }
          },
        }
      },
    })
    host.__SoulMojitoPanelHost__.mount('e2e-panel')
  })

  await expect(page.locator('#e2e-panel-footer')).toBeVisible()
  await expect(page.locator('#e2e-panel-overlay')).toBeAttached()
})

test('the panel shim applies the --dsw palette map to the document', async ({ page }) => {
  await page.goto('/')
  await expect(testId(page, 'open-management-panel')).toBeVisible()
  await page.waitForFunction(() => document.getElementById('dsw-panel-theme') !== null)
  const value = await page.evaluate(() =>
    getComputedStyle(document.body).getPropertyValue('--dsw-alias-state-business-primary').trim()
  )
  expect(value).not.toBe('')
})

/** The shipped bundle registers a footer entry, the full panel and a settings section. */
test('the shipped panel bundle opens the full management panel', async ({ page }) => {
  await page.goto('/')
  await expect(testId(page, 'open-management-panel')).toBeVisible()
  await testId(page, 'open-management-panel').click()
  await expect(testId(page, 'full-panel')).toBeAttached()
  await expect(testId(page, 'full-panel-tab-overview')).toBeVisible()
  await testId(page, 'full-panel-tab-scripts').click()
  await expect(testId(page, 'full-panel-jsr')).toBeVisible()
})

/** Saving the global JSR tree goes through the typed RPC and survives a reload. */
test('the JSR section saves the global script tree to the runtime', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName === 'webkit',
    'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
  )
  await page.goto('/')
  await expect(testId(page, 'open-management-panel')).toBeVisible()
  await testId(page, 'open-management-panel').click()
  await testId(page, 'full-panel-tab-scripts').click()
  await page.getByTestId('jsr-global-add-script').click()
  const name = page.locator('input[data-testid^="jsr-global-name-"]').first()
  await expect(name).toBeVisible()
  await name.fill('e2e-panel-script')
  await page.getByTestId('jsr-global-save').click()
  // Wait for the RPC to land (the section reloads and the count follows) before reloading the page.
  await expect(page.getByTestId('jsr-global-count')).toHaveAttribute('data-count', '1')
  await page.reload()
  await expect(testId(page, 'open-management-panel')).toBeVisible()
  await testId(page, 'open-management-panel').click()
  await testId(page, 'full-panel-tab-scripts').click()
  await expect(page.locator('input[data-testid^="jsr-global-name-"]').first()).toHaveValue(
    'e2e-panel-script'
  )
})

/** Settings are merged into the panel, About is last, and the entry spans the footer. */
test('the management panel merges settings without duplicate entries', async ({ page }) => {
  await page.goto('/')
  await expect(testId(page, 'open-management-panel')).toBeVisible()
  const widths = await testId(page, 'open-management-panel').evaluate((element) => ({
    button: element.clientWidth,
    parent: element.parentElement?.clientWidth ?? 0,
  }))
  expect(widths.button).toBe(widths.parent)

  await openManagementSection(page, 'settingsModels')
  await expect(testId(page, 'full-panel-tab-settingsModels')).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await expect(testId(page, 'full-panel-tab-settingsPanel')).toHaveCount(0)
  const nav = page.locator('[data-testid^="full-panel-tab-"]')
  await expect(nav.last()).toHaveAttribute('data-testid', 'full-panel-tab-settingsAbout')
})

/** The shell's settings and library CTAs use the one management surface. */
test('shell CTAs open the management panel on the requested section', async ({ page }) => {
  await page.goto('/')
  await expect(testId(page, 'import-character-primary')).toBeVisible()

  await testId(page, 'open-settings-cta').click()
  await expect(testId(page, 'full-panel-tab-settingsModels')).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await expect(testId(page, 'settings-tab-models')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await testId(page, 'empty-create-character').click()
  await expect(testId(page, 'full-panel-tab-characters')).toHaveAttribute(
    'aria-selected',
    'true'
  )
  await expect(testId(page, 'library-tab-characters')).toHaveCount(0)
})

/** The collapsed rail is another shell surface for the same management entry. */
test('the collapsed rail opens the management panel', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('chat-demo:sider-collapsed', 'true'))
  await page.goto('/')
  await expect(testId(page, 'collapsed-sider')).toBeVisible()
  await expect(testId(page, 'open-management-panel')).toBeVisible()
  await testId(page, 'open-management-panel').click()
  await expect(testId(page, 'full-panel-tab-overview')).toBeVisible()
})
