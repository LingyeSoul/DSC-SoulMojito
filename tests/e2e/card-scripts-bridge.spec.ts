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
})