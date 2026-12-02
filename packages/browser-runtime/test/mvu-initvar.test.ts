import { describe, expect, it } from 'vitest'
import type { CharacterCardIR } from '@dsh-soulmojito/format'
import { initvarVariablesOf } from '../src/tavern/mvu-initvar.js'

const cardWith = (entries: unknown[]): CharacterCardIR =>
  ({
    spec: 'chara_card_v2',
    spec_version: '2.0',
    data: {
      name: 'MVU Hero',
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
      extensions: {},
      characterBook: { name: 'MVU Hero', entries },
    },
  }) as unknown as CharacterCardIR

const entry = (comment: string, content: string) => ({
  keys: [],
  content,
  enabled: false,
  insertion_order: 0,
  comment,
})

describe('MVU initvar seeding', () => {
  it('parses a [initvar] entry into stat_data and merges later entries', () => {
    const card = cardWith([
      entry('[initvar]', "世界:\n  当前地点: '学生公寓'\n人物:\n  好感度: 3"),
      entry('lore', 'not parsed'),
      entry('[INITVAR] extra', '人物:\n  压力: 20\n  好感度: 4'),
    ])
    expect(initvarVariablesOf(card)).toEqual({
      stat_data: {
        世界: { 当前地点: '学生公寓' },
        人物: { 好感度: 4, 压力: 20 },
      },
    })
  })

  it('unwraps initvar XML and fenced YAML', () => {
    const card = cardWith([
      entry('[initvar]', '<initvar>\n```yaml\n外汇市场:\n  行情:\n    USDJPY: 102.3\n```\n</initvar>'),
    ])
    expect(initvarVariablesOf(card)).toEqual({
      stat_data: { 外汇市场: { 行情: { USDJPY: 102.3 } } },
    })
  })

  it('rejects a malformed [initvar] entry instead of silently seeding nothing', () => {
    const card = cardWith([entry('[initvar]', '世界: [unclosed')])
    expect(() => initvarVariablesOf(card)).toThrow(/initvar entry "\[initvar\]" is not valid YAML/)
  })
})
