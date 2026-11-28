import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { buildChatRequest } from '../../packages/browser-runtime/src/tavern/prompt.js'
import {
  CHAT_MESSAGES,
  COMPASS_CONTENT,
  COMPASS_ENTRY_UID,
  CONSTANT_ENTRY_UID,
  HERON_CONTENT,
  HERON_ENTRY_UID,
  LAMP_CONTENT,
  PERSONA_DESCRIPTION,
  USER_NAME,
  createSyntheticCard,
  createSyntheticChat,
  createSyntheticPreset,
} from './fixtures.js'

const build = (contextSize: number, maxResponseTokens: number) =>
  buildChatRequest({
    card: createSyntheticCard(),
    preset: createSyntheticPreset(),
    worlds: [],
    messages: createSyntheticChat(),
    userName: USER_NAME,
    personaDescription: PERSONA_DESCRIPTION,
    contextSize,
    maxResponseTokens,
    localVariables: {},
    globalVariables: {},
  })

const joined = (messages: readonly { content: string }[]): string =>
  messages.map((message) => message.content).join('\n')

const messageIndex = (messages: readonly { content: string }[], needle: string): number =>
  messages.findIndex((message) => message.content.includes(needle))

const SCRIPT_PATH = fileURLToPath(new URL('../../scripts/compare-prompts.mjs', import.meta.url))
const fixturePath = (relative: string): string =>
  fileURLToPath(new URL(`../fixtures/parity/${relative}`, import.meta.url))

const runCli = (...args: readonly string[]) =>
  spawnSync(process.execPath, [SCRIPT_PATH, ...args], { encoding: 'utf8' })

describe('tavern prompt parity', () => {
  it('expands {{char}} and {{user}} in every assembled segment', () => {
    const { messages } = build(4096, 512)
    const text = joined(messages)
    expect(text).not.toContain('{{char}}')
    expect(text).not.toContain('{{user}}')
    expect(text).toContain('Mira Voss')
    expect(text).toContain(USER_NAME)

    const main = messages.find((message) => message.content.includes("Write Mira Voss's next reply"))
    expect(main?.role).toBe('system')
    expect(main?.content).toContain('between Mira Voss and Robin')

    expect(text).toContain('Mira Voss is a wandering cartographer')
    expect(text).toContain(`Mira Voss and ${USER_NAME} shelter in a cliffside lighthouse`)
    expect(text).toContain(`Continue the roleplay as Mira Voss`)
  })

  it('activates constant and keyword world entries at the before-char position', () => {
    const result = build(4096, 512)
    const activated = result.lore.activated
    const uids = activated.map((entry) => entry.uid)
    expect(uids).toContain(CONSTANT_ENTRY_UID)
    expect(uids).toContain(COMPASS_ENTRY_UID)
    expect(uids).not.toContain(HERON_ENTRY_UID)
    expect(joined(result.messages)).not.toContain(HERON_CONTENT)

    const beforeChar = activated.filter((entry) => entry.position === 0)
    expect(beforeChar).toHaveLength(2)
    expect(beforeChar.map((entry) => entry.uid).sort()).toEqual([CONSTANT_ENTRY_UID, COMPASS_ENTRY_UID])

    const worldMessage = result.messages.find((message) => message.content.includes(COMPASS_CONTENT))
    expect(worldMessage?.content).toContain(LAMP_CONTENT)
    const worldContent = worldMessage?.content ?? ''
    expect(worldContent.indexOf(COMPASS_CONTENT)).toBeLessThan(worldContent.indexOf(LAMP_CONTENT))

    const descriptionIndex = messageIndex(result.messages, 'wandering cartographer')
    const worldIndex = messageIndex(result.messages, COMPASS_CONTENT)
    expect(worldIndex).toBeGreaterThanOrEqual(0)
    expect(worldIndex).toBeLessThan(descriptionIndex)
  })

  it('keeps the whole history when the context budget allows it', () => {
    const result = build(4096, 512)
    expect(result.stats.historyKept).toBe(CHAT_MESSAGES.length)
    expect(result.stats.historyDropped).toBe(0)
    expect(result.warnings).toEqual([])
    const text = joined(result.messages)
    for (const message of CHAT_MESSAGES) {
      expect(text).toContain(message.mes)
    }
  })

  it('trims the oldest history messages when maxContextTokens is tight', () => {
    const result = build(450, 100)
    expect(result.stats.historyDropped).toBeGreaterThan(0)
    expect(result.stats.historyKept).toBeLessThan(CHAT_MESSAGES.length)
    expect(result.warnings.length).toBeGreaterThan(0)
    const text = joined(result.messages)
    expect(text).toContain(CHAT_MESSAGES[2]?.mes)
    expect(text).not.toContain(CHAT_MESSAGES[0]?.mes)
  })

  it('assembles segments in preset marker order', () => {
    const { messages } = build(4096, 512)
    const ordered = [
      messageIndex(messages, 'never speak for Robin'),
      messageIndex(messages, COMPASS_CONTENT),
      messageIndex(messages, 'wandering cartographer'),
      messageIndex(messages, 'cliffside lighthouse'),
      messageIndex(messages, 'The coastline, as it will be tomorrow.'),
      messageIndex(messages, CHAT_MESSAGES[0]?.mes ?? ''),
      messageIndex(messages, 'Output only the next in-character reply'),
    ]
    for (const index of ordered) {
      expect(index).toBeGreaterThanOrEqual(0)
    }
    expect(ordered).toEqual([...ordered].sort((left, right) => left - right))
  })
})

describe('compare-prompts CLI', () => {
  it('passes the positive fixture pair at the default threshold', () => {
    const result = runCli(
      fixturePath('positive/candidate.txt'),
      fixturePath('positive/oracle.txt')
    )
    expect(result.status).toBe(0)
    expect(result.stdout).toContain('segment worldInfoBefore:')
    expect(result.stdout).toContain('overall charRatio:')
    expect(result.stdout).toContain('RESULT: PASS')
  })

  it('fails the negative fixture pair with exit code 1', () => {
    const result = runCli(
      fixturePath('negative/candidate.txt'),
      fixturePath('negative/oracle.txt')
    )
    expect(result.status).toBe(1)
    expect(result.stdout).toContain('RESULT: FAIL')
  })

  it('honours an explicit threshold instead of a fixed verdict', () => {
    const lenient = runCli(
      '--threshold',
      '0.005',
      fixturePath('negative/candidate.txt'),
      fixturePath('negative/oracle.txt')
    )
    expect(lenient.status).toBe(0)
    expect(lenient.stdout).toContain('threshold 0.0050')
    expect(lenient.stdout).toContain('RESULT: PASS')

    const strict = runCli(
      '--threshold',
      '0.999',
      fixturePath('positive/candidate.txt'),
      fixturePath('positive/oracle.txt')
    )
    expect(strict.status).toBe(1)
    expect(strict.stdout).toContain('RESULT: FAIL')
  })
})
