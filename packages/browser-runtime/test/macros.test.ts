import { describe, expect, it } from 'vitest'
import { expandDisplayMacros } from '../src/tavern/macros.js'

describe('display macros', () => {
  it('resolves the user and character names case-insensitively', () => {
    expect(expandDisplayMacros('{{user}} meets {{char}}; {{USER}} / {{Char}}', 'Aki', 'Kurumi')).toBe(
      'Aki meets Kurumi; Aki / Kurumi'
    )
  })

  it('leaves unknown macros and prose untouched', () => {
    expect(expandDisplayMacros('{{time}} stays {{user}}', 'Aki', 'Kurumi')).toBe(
      '{{time}} stays Aki'
    )
  })
})
