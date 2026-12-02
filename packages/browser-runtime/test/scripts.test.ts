import { describe, expect, it } from 'vitest'
import type { CharacterCardIR } from '@dsh-soulmojito/format'
import { buildCardScriptDocument, collectCardScripts } from '../src/tavern/scripts.js'

const card = {
  spec: 'chara_card_v2',
  spec_version: '2.0',
  data: {
    name: 'Script Hero',
    description: '',
    personality: '',
    scenario: '',
    first_mes: '',
    mes_example: '',
    creator_notes: '',
    system_prompt: '',
    post_history_instructions: '',
    alternate_greetings: [],
    tags: [],
    creator: '',
    character_version: '',
    extensions: {
      world: 'Script World',
      tavern_helper: {
        scripts: [
          {
            type: 'folder',
            scripts: [
              { type: 'script', id: 'one', name: 'One', info: 'first', content: 'console.log(1)' },
              {
                type: 'script',
                id: 'two',
                name: 'Two',
                content: 'console.log(2)',
                enabled: false,
              },
            ],
          },
        ],
      },
    },
  },
} as unknown as CharacterCardIR

describe('card scripts', () => {
  it('flattens folders and filters disabled scripts on request', () => {
    const enabled = collectCardScripts(card, false)
    expect(enabled.world).toBe('Script World')
    expect(enabled.scripts.map((entry) => entry.id)).toEqual(['one'])

    const all = collectCardScripts(card, true)
    expect(all.scripts.map((entry) => entry.id)).toEqual(['one', 'two'])
    expect(all.scripts[1]?.enabled).toBe(false)
  })

  it('builds a sandbox document with the token and script body', () => {
    const script = collectCardScripts(card, false).scripts[0]
    expect(script).toBeDefined()
    if (script === undefined) {
      return
    }
    const html = buildCardScriptDocument(script, 'token-123', {})
    expect(html).toContain('token-123')
    expect(html).toContain('console.log(1)')
    expect(html).toContain('dsh-soulmojito:helper')
    expect(html).toContain('soulmojito:ejs')
    expect(html).toContain('__dshTavernStorage')
    expect(html).toContain('storage.set')
    expect(html).toContain('<script defer src="https://cdn.jsdelivr.net')
    // A classic card script still needs the deferred helper globals.
    expect(html).not.toContain('<script>console.log(1)</script>')
    expect(html).toContain('data-dsh-deferred-scripts')
    expect(html).toContain('readystatechange')
    expect(html).toContain('console.log(1)')
  })

  it('runs static import and export syntax as a module script', () => {
    const content = [
      "import { registerMvuSchema } from 'https://testingcf.jsdelivr.net/example.js'",
      'export const Schema = registerMvuSchema({})',
    ].join('\n')
    const html = buildCardScriptDocument(
      { id: 'module-probe', name: 'Module probe', content, info: '', enabled: true },
      'token-module',
      {}
    )
    expect(html).toContain('data-dsh-deferred-scripts')
    expect(html).toContain('\"module\":true')
    expect(html).toContain('registerMvuSchema')
  })
})