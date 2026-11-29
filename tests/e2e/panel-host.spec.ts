import { expect, test } from '@playwright/test'
import { testId } from './support'

interface PanelTestContext {
  readonly slots: {
    readonly register: (descriptor: { readonly name: string }, component: () => unknown) => () => void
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
 * The panel shim is mounted even with no bundle shipped: a bundle that follows
 * the DSH ModuleLoader contract can register a slot and the shell renders it.
 * This test loads a tiny bundle through the real loader and checks three mounts.
 */
test('a DSH-style panel bundle mounts into the shell slots', async ({ page }) => {
  await page.goto('/')
  await expect(testId(page, 'open-settings')).toBeVisible()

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
          readonly createElement: (type: string, props: Record<string, unknown>, child: string) => unknown
        }
        return {
          apply: (ctx) => {
            const disposeSettings = ctx.slots.register({ name: 'settings.section' }, () =>
              React.createElement('div', { id: 'e2e-panel-settings' }, 'panel settings')
            )
            const disposeFooter = ctx.slots.register({ name: 'sidebar.footer.action' }, () =>
              React.createElement('button', { id: 'e2e-panel-footer', type: 'button' }, 'panel')
            )
            const disposeOverlay = ctx.slots.register({ name: 'shell.overlay' }, () =>
              React.createElement('div', { id: 'e2e-panel-overlay' }, 'overlay')
            )
            return () => {
              disposeSettings()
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

  await testId(page, 'open-settings').click()
  await expect(testId(page, 'settings-tab-panel')).toBeVisible()
  await testId(page, 'settings-tab-panel').click()
  await expect(page.locator('#e2e-panel-settings')).toBeVisible()
})

test('the panel shim applies the --dsw palette map to the document', async ({ page }) => {
  await page.goto('/')
  await expect(testId(page, 'open-library')).toBeVisible()
  await page.waitForFunction(() => document.getElementById('dsw-panel-theme') !== null)
  const value = await page.evaluate(() =>
    getComputedStyle(document.body).getPropertyValue('--dsw-alias-state-business-primary').trim()
  )
  expect(value).not.toBe('')
})