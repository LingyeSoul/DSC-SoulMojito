import { describe, expect, it } from 'vitest'
import type { RegexScriptIR } from '@dsh-soulmojito/format'
import { displayScripts } from '../src/tavern/regex-apply.js'

const script = (patch: Partial<RegexScriptIR>): RegexScriptIR => ({
  id: 'probe',
  scriptName: 'probe',
  findRegex: '/x/g',
  replaceString: 'plain',
  trimStrings: [],
  placement: [2],
  disabled: false,
  markdownOnly: true,
  promptOnly: false,
  runOnEdit: false,
  substituteRegex: false,
  minDepth: null,
  maxDepth: null,
  ...patch,
})

describe('display regex scripts', () => {
  it('fences a display-only HTML block so the transcript can frame it', () => {
    const [html, text] = displayScripts([
      script({ replaceString: '\n<div class="card">news</div>' }),
      script({ replaceString: '**markdown**' }),
      script({ replaceString: '<div>prompt</div>', markdownOnly: false, promptOnly: true }),
      script({ replaceString: '<div>off</div>', disabled: true }),
    ])
    expect(html?.replaceString).toBe('```html\n<div class="card">news</div>\n```')
    expect(text?.replaceString).toBe('**markdown**')
    expect(displayScripts([
      script({ replaceString: '<div>prompt</div>', markdownOnly: false, promptOnly: true }),
      script({ replaceString: '<div>off</div>', disabled: true }),
    ])).toEqual([])
  })

  it('leaves an already fenced replacement and non-HTML replacements alone', () => {
    const fenced = script({ replaceString: '```html\n<div>done</div>\n```' })
    const text = script({ replaceString: '**markdown**' })
    expect(displayScripts([fenced, text]).map((entry) => entry.replaceString)).toEqual([
      '```html\n<div>done</div>\n```',
      '**markdown**',
    ])
  })
})
