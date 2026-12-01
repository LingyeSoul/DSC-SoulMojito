import { expect, test } from '@playwright/test'
import { testId } from './support'

/**
 * The card-script iframe is a token-checked helper client: its prelude posts
 * `dsh-soulmojito:helper` requests and this app answers from the Tavern RPCs.
 * One script proves a supported op round-trips a real card value into the frame;
 * another proves an unimplemented op rejects visibly instead of hanging.
 */
const CARD = JSON.stringify({
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'E2E Bridge',
    description: '',
    personality: '',
    scenario: '',
    first_mes: 'A quiet room.',
    alternate_greetings: [],
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    tags: ['e2e'],
    creator: 'e2e',
    character_version: '1',
    extensions: {
      tavern_helper: {
        scripts: [
          {
            type: 'script',
            id: 'bridge-probe',
            name: 'Bridge probe',
            content: [
              "TavernHelper.getCharacter('current').then(function (character) {",
              "  document.body.innerHTML = '<div id=\"jsr-bridge\">bridged:' + character.name + '</div>'",
              '}, function (error) {',
              "  document.body.innerHTML = '<div id=\"jsr-bridge\">failed:' + error.message + '</div>'",
              '})',
            ].join('\n'),
          },
          {
            type: 'script',
            id: 'unsupported-probe',
            name: 'Unsupported probe',
            content: [
              'TavernHelper.getModelList().then(function () {',
              "  document.body.innerHTML = '<div id=\"jsr-unsupported\">unexpected-success</div>'",
              '}, function (error) {',
              "  document.body.innerHTML = '<div id=\"jsr-unsupported\">rejected:' + error.message + '</div>'",
              '})',
            ].join('\n'),
          },
          {
            type: 'script',
            id: 'write-probe',
            name: 'Write probe',
            content: [
              'Promise.all([',
              '  TavernHelper.updateScriptTreesWith(function (trees) { return trees }),',
              "  TavernHelper.replacePreset('in_use', TavernHelper.getPreset('in_use')),",
              ']).then(function () {',
              "  document.body.innerHTML = '<div id=\"jsr-write\">saved</div>'",
              '}, function (error) {',
              "  document.body.innerHTML = '<div id=\"jsr-write\">failed:' + error.message + '</div>'",
              '})',
            ].join('\n'),
          },
          {
            type: 'script',
            id: 'asset-probe',
            name: 'Asset probe',
            content: [
              '(async function () {',
              '  try {',
              "    const created = await TavernHelper.createCharacter('JSR Asset.png', {",
              "      description: 'asset',",
              "      first_messages: ['Asset opening'],",
              "      extensions: { tavern_helper: { variables: { hp: 3 } } },",
              "      avatar: new Blob([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='), function (c) { return c.charCodeAt(0) })], { type: 'image/png' }),",
              '    })',
              "    const got = await TavernHelper.getCharacter('JSR Asset.png')",
              "    await TavernHelper.replaceVariables({ hp: 4, nested: { a: 1 } }, { type: 'character' })",
              "    await TavernHelper.replaceVariables({ affection: 2 }, { type: 'message', message_id: 0 })",
              "    const preset = await TavernHelper.updateScriptTreesWith(function () {",
              "      return [{ type: 'script', id: 'preset-probe', name: 'Preset probe', content: 'void 0' }]",
              "    }, { type: 'preset' })",
              "    const globalTrees = await TavernHelper.updateScriptTreesWith(function () {",
              "      return [{ type: 'script', id: 'global-probe', name: 'Global probe', content: 'void 0' }]",
              "    }, { type: 'global' })",
              "    await TavernHelper.updateCharacterWith('JSR Asset', function (character) {",
              "      character.description = 'updated'",
              '      return character',
              '    })',
              "    const updated = await TavernHelper.getCharacter('JSR Asset')",
              "    const deleted = await TavernHelper.deleteCharacter('JSR Asset')",
              '    document.body.innerHTML = \'<div id="jsr-assets">\' + JSON.stringify({',
              '      created: created,',
              '      got: got.description,',
              '      preset: preset[0].id,',
              '      global: globalTrees[0].id,',
              '      updated: updated.description,',
              '      deleted: deleted,',
              '    }) + \'</div>\'',
              '  } catch (error) {',
              "    document.body.innerHTML = '<div id=\"jsr-assets\">failed:' + error.message + '</div>'",
              '  }',
              '})()',
            ].join('\n'),
          },
          {
            type: 'script',
            id: 'ejs-probe',
            name: 'EJS probe',
            content: [
              "EjsTemplate.evalTemplate('<%= typeof window %>|<%= char %>', {}).then(function (text) {",
              "  document.body.innerHTML = '<div id=\"jsr-ejs\">' + text + '</div>'",
              '}, function (error) {',
              "  document.body.innerHTML = '<div id=\"jsr-ejs\">failed:' + error.message + '</div>'",
              '})',
            ].join('\n'),
          },
          {
            type: 'script',
            id: 'readback-probe',
            name: 'Readback probe',
            content: [
              '(async function () {',
              '  try {',
              "    await TavernHelper.updateScriptTreesWith(function (trees) { return trees }, { type: 'global' })",
              "    const current = await TavernHelper.getCharacter('current')",
              "    const messageVars = TavernHelper.getVariables({ type: 'message', message_id: 0 })",
              "    const presetTrees = TavernHelper.getScriptTrees({ type: 'preset' })",
              "    const globalTrees = TavernHelper.getScriptTrees({ type: 'global' })",
              "    let regexError = ''",
              '    try {',
              "      await TavernHelper.replaceTavernRegexes([], { type: 'character' })",
              '    } catch (error) {',
              '      regexError = error.message',
              '    }',
              '    document.body.innerHTML = \'<div id="jsr-readback">\' + JSON.stringify({',
              '      currentVariables: current.extensions.tavern_helper.variables,',
              '      messageVars: messageVars,',
              '      preset: presetTrees[0].id,',
              '      global: globalTrees[0].id,',
              '      regexError: regexError,',
              '    }) + \'</div>\'',
              '  } catch (error) {',
              "    document.body.innerHTML = '<div id=\"jsr-readback\">failed:' + error.message + '</div>'",
              '  }',
              '})()',
            ].join('\n'),
          },
        ],
      },
    },
  },
})

test.skip(
  ({ browserName }) => browserName === 'webkit',
  'Playwright WebKit has no working OPFS (microsoft/playwright#18235)'
)

test('card scripts reach the host bridge for supported ops and see a clear rejection otherwise', async ({
  page,
}) => {
  // The srcdoc prelude loads helper libraries from a CDN; neither probe uses them.
  await page.route('https://cdn.jsdelivr.net/**', (route) =>
    route.fulfill({ contentType: 'application/javascript', body: '' })
  )
  await page.goto('/')
  await testId(page, 'import-character-primary-input').setInputFiles({
    name: 'e2e-bridge.json',
    mimeType: 'application/json',
    buffer: Buffer.from(CARD),
  })
  await expect(testId(page, 'start-screen')).toBeVisible()
  await testId(page, 'greeting-0').click()
  await expect(testId(page, 'chat-input')).toBeVisible()

  await testId(page, 'open-library').click()
  await testId(page, 'library-tab-characters').click()
  await testId(page, 'character-scripts').click()
  await expect(testId(page, 'card-scripts-dialog')).toBeVisible()

  await testId(page, 'script-run-bridge-probe').click()
  const frame = testId(page, 'script-frame')
  await expect(frame).toBeVisible()
  await expect(frame).toHaveAttribute('sandbox', 'allow-scripts allow-modals allow-forms')
  expect(await frame.getAttribute('sandbox')).not.toContain('allow-same-origin')

  const frameBody = page.frameLocator('[data-testid="script-frame"]')
  await expect(frameBody.locator('#jsr-bridge')).toHaveText('bridged:E2E Bridge')

  await testId(page, 'script-stop').click()
  await expect(frame).toHaveCount(0)
  await expect(testId(page, 'card-scripts-dialog')).toBeVisible()

  await testId(page, 'script-run-unsupported-probe').click()
  await expect(testId(page, 'card-scripts-dialog')).toBeVisible()
  await expect(frame).toBeVisible()
  await expect(frameBody.locator('#jsr-unsupported')).toHaveText(
    'rejected:TavernHelper getModelList needs custom_api.apiurl'
  )

  await testId(page, 'script-stop').click()
  await testId(page, 'script-run-write-probe').click()
  await expect(frameBody.locator('#jsr-write')).toHaveText('saved')

  await testId(page, 'script-stop').click()
  await testId(page, 'script-run-asset-probe').click()
  const assets = frameBody.locator('#jsr-assets')
  await expect(assets).toContainText('"created":true')
  await expect(assets).toContainText('"got":"asset"')
  await expect(assets).toContainText('"preset":"preset-probe"')
  await expect(assets).toContainText('"global":"global-probe"')
  await expect(assets).toContainText('"updated":"updated"')
  await expect(assets).toContainText('"deleted":true')

  await testId(page, 'script-stop').click()
  await testId(page, 'script-run-readback-probe').click()
  const readback = frameBody.locator('#jsr-readback')
  await expect(readback).toContainText('"currentVariables":{"hp":4,"nested":{"a":1}}')
  await expect(readback).toContainText('"messageVars":{"affection":2}')
  await expect(readback).toContainText('"preset":"preset-probe"')
  await expect(readback).toContainText('"global":"global-probe"')
  await expect(readback).toContainText('global table only')

  await testId(page, 'script-stop').click()
  await testId(page, 'script-run-ejs-probe').click()
  await expect(frameBody.locator('#jsr-ejs')).toHaveText('object|E2E Bridge')
})