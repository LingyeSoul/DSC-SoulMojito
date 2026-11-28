import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { DSH_PANEL_VARIABLES, DSW_VARIABLE_MAP } from '../src/theme.js'

const themeCss = readFileSync(
  fileURLToPath(new URL('../../web/src/app/theme.css', import.meta.url)),
  'utf8',
)

const defined = new Set<string>()
for (const match of themeCss.matchAll(/(--[a-z0-9-]+)\s*:/g)) {
  const name = match[1]
  if (name !== undefined) defined.add(name)
}

describe('DSW_VARIABLE_MAP', () => {
  it('covers exactly the 29 variables the DSH panel reads', () => {
    expect(DSH_PANEL_VARIABLES).toHaveLength(29)
    expect(new Set(DSH_PANEL_VARIABLES).size).toBe(29)
    expect(Object.keys(DSW_VARIABLE_MAP).sort()).toEqual([...DSH_PANEL_VARIABLES].sort())
    for (const name of DSH_PANEL_VARIABLES) expect(name.startsWith('--dsw-')).toBe(true)
  })

  it('targets only tokens the chat-demo theme defines', () => {
    const missing: string[] = []
    for (const [source, target] of Object.entries(DSW_VARIABLE_MAP)) {
      expect(target.startsWith('--')).toBe(true)
      if (!defined.has(target)) missing.push(`${source} -> ${target}`)
    }
    expect(missing).toEqual([])
  })

  it('reuses chat-demo tokens that already exist and aliases only the gaps', () => {
    const existing = DSH_PANEL_VARIABLES.filter((name) => defined.has(name))
    const absent = DSH_PANEL_VARIABLES.filter((name) => !defined.has(name))
    expect(existing).toHaveLength(16)
    expect(absent).toHaveLength(13)
    for (const name of existing) expect(DSW_VARIABLE_MAP[name]).toBe(name)
    for (const name of absent) expect(DSW_VARIABLE_MAP[name]).not.toBe(name)
  })
})
