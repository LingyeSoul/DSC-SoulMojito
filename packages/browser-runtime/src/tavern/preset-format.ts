/**
 * Chat-completion preset ↔ wire mapping. The preset file is the authority: the
 * named sampler fields are read from their ST file keys (or the `openai_`-
 * prefixed spelling), every other top-level value that can travel goes to
 * `extra`, and saving rebuilds the file from the body while keeping the values
 * the wire cannot carry.
 */

import type {
  PresetBody,
  PresetDetailView,
  PresetOrderEntryView,
  PresetOrderSetView,
  PresetPromptRole,
  PresetPromptView,
  PresetSampler,
  SamplerValue,
} from '@dsc/contracts'
import type { PresetPrompt } from '@dsh-soulmojito/format'
import { detectPresetKind, parsePreset } from '@dsh-soulmojito/format'
import type { Decoder } from '../protocol/decode.js'
import {
  array,
  boolean,
  DecodeError,
  integer,
  nonEmptyString,
  nullable,
  number,
  object,
  oneOf,
  record,
  rawObject,
  string,
} from '../protocol/decode.js'

type SamplerField = Exclude<keyof PresetSampler, 'extra'>

interface SamplerSpec {
  /** The ST file key the field is written under; `openai_<key>` is accepted when reading. */
  readonly fileKey: string
  readonly kind: 'number' | 'boolean' | 'string' | 'string[]'
}

const SAMPLER_SPECS: Readonly<Record<SamplerField, SamplerSpec>> = {
  temperature: { fileKey: 'temperature', kind: 'number' },
  topP: { fileKey: 'top_p', kind: 'number' },
  topK: { fileKey: 'top_k', kind: 'number' },
  minP: { fileKey: 'min_p', kind: 'number' },
  frequencyPenalty: { fileKey: 'frequency_penalty', kind: 'number' },
  presencePenalty: { fileKey: 'presence_penalty', kind: 'number' },
  repetitionPenalty: { fileKey: 'repetition_penalty', kind: 'number' },
  maxContextTokens: { fileKey: 'openai_max_context', kind: 'number' },
  maxResponseTokens: { fileKey: 'openai_max_tokens', kind: 'number' },
  stream: { fileKey: 'stream', kind: 'boolean' },
  stop: { fileKey: 'stop', kind: 'string[]' },
  squashSystemMessages: { fileKey: 'squash_system_messages', kind: 'boolean' },
  wiFormat: { fileKey: 'wi_format', kind: 'string' },
  scenarioFormat: { fileKey: 'scenario_format', kind: 'string' },
  personalityFormat: { fileKey: 'personality_format', kind: 'string' },
  groupNudgePrompt: { fileKey: 'group_nudge_prompt', kind: 'string' },
}

const SAMPLER_FIELDS = Object.keys(SAMPLER_SPECS) as readonly SamplerField[]

const isFiniteNumber = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

const isNumberArray = (value: unknown): value is readonly number[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'number')

const isStringArray = (value: unknown): value is readonly string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')

/** True when a top-level preset value fits `sampler.extra` on the wire. */
export const isSamplerValue = (value: unknown): value is SamplerValue =>
  isFiniteNumber(value) ||
  typeof value === 'string' ||
  typeof value === 'boolean' ||
  isNumberArray(value) ||
  isStringArray(value)

/* ------------------------------- reading ------------------------------- */

/** The two spellings a named sampler field is read from: the ST file key, then its `openai_` prefix. */
const fileKeysOf = (field: SamplerField): readonly [string, string] => {
  const key = SAMPLER_SPECS[field].fileKey
  return [key, `openai_${key}`]
}

/** The key that decides a field: the first of its two spellings the file holds. */
const decidingKeyOf = (sampler: Readonly<Record<string, unknown>>, field: SamplerField): string | null => {
  const [bare, prefixed] = fileKeysOf(field)
  if (Object.hasOwn(sampler, bare)) {
    return bare
  }
  return Object.hasOwn(sampler, prefixed) ? prefixed : null
}

/** Preset keys the app never carries: the provider adapter cannot send a seed. */
const DROPPED_SAMPLER_KEYS = { seed: true, openai_seed: true } as const

/** Every carryable top-level value except the keys that were consumed into named fields. */
const carryableOf = (
  values: Readonly<Record<string, unknown>>,
  consumed: ReadonlySet<string>
): Readonly<Record<string, SamplerValue>> => {
  const extra: Record<string, SamplerValue> = {}
  for (const [key, value] of Object.entries(values)) {
    if (!consumed.has(key) && !Object.hasOwn(DROPPED_SAMPLER_KEYS, key) && isSamplerValue(value)) {
      extra[key] = value
    }
  }
  return extra
}

const readNumber = (value: unknown): number | null => (isFiniteNumber(value) ? value : null)
const readBoolean = (value: unknown): boolean | null => (typeof value === 'boolean' ? value : null)
const readString = (value: unknown): string | null => (typeof value === 'string' ? value : null)
const readStringArray = (value: unknown): readonly string[] | null => (isStringArray(value) ? [...value] : null)

/**
 * The sampler view of a chat-completion preset. A named field takes the first
 * value its two spellings hold when that value has the right type; a value of
 * the wrong type stays in `extra` under its file key and the field reads null.
 */
export const toPresetSampler = (sampler: Readonly<Record<string, unknown>>): PresetSampler => {
  const consumed = new Set<string>()
  const pick = <A>(field: SamplerField, read: (value: unknown) => A | null): A | null => {
    const key = decidingKeyOf(sampler, field)
    if (key === null) {
      return null
    }
    const value = read(sampler[key])
    if (value !== null) {
      consumed.add(key)
    }
    return value
  }
  const temperature = pick('temperature', readNumber)
  const topP = pick('topP', readNumber)
  const topK = pick('topK', readNumber)
  const minP = pick('minP', readNumber)
  const frequencyPenalty = pick('frequencyPenalty', readNumber)
  const presencePenalty = pick('presencePenalty', readNumber)
  const repetitionPenalty = pick('repetitionPenalty', readNumber)
  const maxContextTokens = pick('maxContextTokens', readNumber)
  const maxResponseTokens = pick('maxResponseTokens', readNumber)
  const stream = pick('stream', readBoolean)
  const stop = pick('stop', readStringArray)
  const squashSystemMessages = pick('squashSystemMessages', readBoolean)
  const wiFormat = pick('wiFormat', readString)
  const scenarioFormat = pick('scenarioFormat', readString)
  const personalityFormat = pick('personalityFormat', readString)
  const groupNudgePrompt = pick('groupNudgePrompt', readString)
  return {
    temperature,
    topP,
    topK,
    minP,
    frequencyPenalty,
    presencePenalty,
    repetitionPenalty,
    maxContextTokens,
    maxResponseTokens,
    stream,
    stop,
    squashSystemMessages,
    wiFormat,
    scenarioFormat,
    personalityFormat,
    groupNudgePrompt,
    extra: carryableOf(sampler, consumed),
  }
}

const EMPTY_SAMPLER: Omit<PresetSampler, 'extra'> = {
  temperature: null,
  topP: null,
  topK: null,
  minP: null,
  frequencyPenalty: null,
  presencePenalty: null,
  repetitionPenalty: null,
  maxContextTokens: null,
  maxResponseTokens: null,
  stream: null,
  stop: null,
  squashSystemMessages: null,
  wiFormat: null,
  scenarioFormat: null,
  personalityFormat: null,
  groupNudgePrompt: null,
}

/* ------------------------------- prompts ------------------------------- */

const PROMPT_KEYS: ReadonlySet<string> = new Set([
  'name',
  'identifier',
  'role',
  'content',
  'system_prompt',
  'marker',
  'injection_position',
  'injection_depth',
  'forbid_overrides',
])

const isPromptRole = (value: unknown): value is PresetPromptRole =>
  value === 'system' || value === 'user' || value === 'assistant'

const promptLabel = (prompt: Readonly<Record<string, unknown>>): string =>
  typeof prompt['identifier'] === 'string' ? prompt['identifier'] : typeof prompt['name'] === 'string' ? prompt['name'] : '(unnamed)'

/**
 * One prompt as the wire sees it. Known keys whose stored value the view cannot
 * hold ride along in `extra`, so an untouched value survives a round trip.
 */
export const toPresetPromptView = (prompt: Readonly<Record<string, unknown>>): PresetPromptView => {
  const marker = prompt['marker'] === true
  const role = prompt['role']
  if (!marker && !isPromptRole(role)) {
    throw new Error(`Preset prompt "${promptLabel(prompt)}" has an invalid role: ${JSON.stringify(role) ?? 'undefined'}`)
  }
  const injectionPosition = readNumber(prompt['injection_position'])
  const injectionDepth = readNumber(prompt['injection_depth'])
  const extra: Record<string, unknown> = Object.fromEntries(
    Object.entries(prompt).filter(([key]) => !PROMPT_KEYS.has(key))
  )
  // A known key is either usable as it is or absent; otherwise its raw value is kept in `extra`.
  const keepUnusable = (key: string, usable: boolean): void => {
    if (!usable && Object.hasOwn(prompt, key)) {
      extra[key] = prompt[key]
    }
  }
  keepUnusable('name', typeof prompt['name'] === 'string')
  keepUnusable('identifier', typeof prompt['identifier'] === 'string')
  keepUnusable('system_prompt', typeof prompt['system_prompt'] === 'boolean')
  keepUnusable('injection_position', injectionPosition !== null)
  keepUnusable('injection_depth', injectionDepth !== null)
  keepUnusable('forbid_overrides', typeof prompt['forbid_overrides'] === 'boolean')
  if (marker) {
    // A marker has no role or content of its own; whatever it carries is passed through.
    keepUnusable('role', false)
    keepUnusable('content', false)
  }
  return {
    name: typeof prompt['name'] === 'string' ? prompt['name'] : '',
    identifier: typeof prompt['identifier'] === 'string' ? prompt['identifier'] : '',
    role: marker || !isPromptRole(role) ? 'system' : role,
    content: typeof prompt['content'] === 'string' ? prompt['content'] : '',
    systemPrompt: prompt['system_prompt'] === true,
    marker,
    injectionPosition,
    injectionDepth,
    forbidOverrides: prompt['forbid_overrides'] === true,
    extra,
  }
}

export const toPresetPromptRecord = (view: PresetPromptView): Record<string, unknown> => {
  const { extra, ...fields } = view
  const named: Record<string, unknown> = { name: fields.name, identifier: fields.identifier, system_prompt: fields.systemPrompt }
  if (fields.marker) {
    named['marker'] = true
  } else {
    named['role'] = fields.role
    named['content'] = fields.content
  }
  if (fields.injectionPosition !== null) {
    named['injection_position'] = fields.injectionPosition
  }
  if (fields.injectionDepth !== null) {
    named['injection_depth'] = fields.injectionDepth
  }
  if (fields.forbidOverrides) {
    named['forbid_overrides'] = true
  }
  return { ...extra, ...named }
}

/** One order slot. A slot without a boolean `enabled` follows its prompt's own `enabled`, as in ST. */
export const toPresetOrderEntryView = (
  slot: Readonly<Record<string, unknown>>,
  prompt: Readonly<Record<string, unknown>> | undefined
): PresetOrderEntryView => {
  const { identifier, enabled, ...rest } = slot
  const extra: Record<string, unknown> = { ...rest }
  const hasIdentifier = typeof identifier === 'string'
  if (!hasIdentifier && Object.hasOwn(slot, 'identifier')) {
    extra['identifier'] = identifier
  }
  let viewEnabled: boolean
  if (typeof enabled === 'boolean') {
    viewEnabled = enabled
  } else {
    if (Object.hasOwn(slot, 'enabled')) {
      extra['enabled'] = enabled
    }
    viewEnabled = prompt === undefined || prompt['enabled'] !== false
  }
  return { identifier: hasIdentifier ? identifier : '', enabled: viewEnabled, extra }
}

const toPresetOrderSetView = (
  set: Readonly<Record<string, unknown>>,
  prompts: readonly PresetPrompt[]
): PresetOrderSetView => {
  const { character_id, order, ...extra } = set
  if (!isFiniteNumber(character_id)) {
    throw new Error(`Preset prompt_order has an invalid character_id: ${JSON.stringify(character_id) ?? 'undefined'}`)
  }
  const byIdentifier = new Map<string, Readonly<Record<string, unknown>>>()
  for (const prompt of prompts) {
    if (!byIdentifier.has(prompt.identifier)) {
      byIdentifier.set(prompt.identifier, prompt)
    }
  }
  const slots: readonly unknown[] = Array.isArray(order) ? order : []
  return {
    characterId: character_id,
    order: slots.map((slot, index) => {
      if (typeof slot !== 'object' || slot === null || Array.isArray(slot)) {
        throw new Error(`Preset prompt_order for character ${String(character_id)} has a slot that is not an object at index ${String(index)}`)
      }
      const record = slot as Record<string, unknown>
      const identifier = record['identifier']
      return toPresetOrderEntryView(
        record,
        typeof identifier === 'string' ? byIdentifier.get(identifier) : undefined
      )
    }),
    extra,
  }
}

export const toPresetOrderEntryRecord = (view: PresetOrderEntryView): Record<string, unknown> => ({
  ...view.extra,
  identifier: view.identifier,
  enabled: view.enabled,
})

export const toPresetOrderSetRecord = (view: PresetOrderSetView): Record<string, unknown> => ({
  ...view.extra,
  character_id: view.characterId,
  order: view.order.map(toPresetOrderEntryRecord),
})

/* ------------------------------- presets ------------------------------- */

/**
 * The detail view of a stored preset object. Only a chat-completion preset has
 * prompts and an order; every other kind is stored for import and export, so
 * its carryable top-level values are shown through `sampler.extra` and nothing
 * else.
 */
export const toPresetDetailView = (name: string, file: Readonly<Record<string, unknown>>): PresetDetailView => {
  const kind = detectPresetKind(file)
  if (kind !== 'chat-completion') {
    return { name, kind, prompts: [], promptOrder: [], sampler: { ...EMPTY_SAMPLER, extra: carryableOf(file, new Set()) } }
  }
  const preset = parsePreset(file)
  const { prompts: _prompts, prompt_order: _promptOrder, ...sampler } = file
  return {
    name,
    kind,
    prompts: preset.prompts.map((prompt) => toPresetPromptView(prompt)),
    promptOrder: preset.promptOrder.map((set) => toPresetOrderSetView(set, preset.prompts)),
    sampler: toPresetSampler(sampler),
  }
}

/**
 * The file object for an edited chat-completion preset. A named sampler field is
 * written under its ST file key and omitted when null; `extra` is written back
 * as top-level keys; a top-level value the wire cannot carry is kept from the
 * stored file because the editor never saw it.
 */
export const toUpdatedPresetFile = (
  stored: Readonly<Record<string, unknown>>,
  body: PresetBody
): Record<string, unknown> => {
  const { prompts: _prompts, prompt_order: _promptOrder, ...topLevel } = stored
  const preserved = Object.fromEntries(Object.entries(topLevel).filter(([, value]) => !isSamplerValue(value)))
  const file: Record<string, unknown> = { ...preserved, ...body.sampler.extra }
  for (const field of SAMPLER_FIELDS) {
    const value = body.sampler[field]
    for (const key of fileKeysOf(field)) {
      if (!Object.hasOwn(body.sampler.extra, key)) {
        delete file[key]
      }
    }
    if (value !== null) {
      file[SAMPLER_SPECS[field].fileKey] = value
    }
  }
  return {
    ...file,
    prompts: body.prompts.map(toPresetPromptRecord),
    prompt_order: body.promptOrder.map(toPresetOrderSetRecord),
  }
}

/* ------------------------------- schemas ------------------------------- */

const samplerValueSchema: Decoder<SamplerValue> = {
  read: (input, path) => {
    if (!isSamplerValue(input)) {
      throw new DecodeError(path, 'a number, string, boolean, array of numbers or array of strings')
    }
    return input
  },
}

const presetPromptSchema: Decoder<PresetPromptView> = object({
  name: string,
  identifier: nonEmptyString,
  role: oneOf(['system', 'user', 'assistant'] as const),
  content: string,
  systemPrompt: boolean,
  marker: boolean,
  injectionPosition: nullable(number),
  injectionDepth: nullable(number),
  forbidOverrides: boolean,
  extra: rawObject,
})

const presetOrderEntrySchema: Decoder<PresetOrderEntryView> = object({
  identifier: nonEmptyString,
  enabled: boolean,
  extra: rawObject,
})

const presetOrderSetSchema: Decoder<PresetOrderSetView> = object({
  characterId: integer(null, null),
  order: array(presetOrderEntrySchema),
  extra: rawObject,
})

const presetSamplerSchema: Decoder<PresetSampler> = object({
  temperature: nullable(number),
  topP: nullable(number),
  topK: nullable(number),
  minP: nullable(number),
  frequencyPenalty: nullable(number),
  presencePenalty: nullable(number),
  repetitionPenalty: nullable(number),
  maxContextTokens: nullable(number),
  maxResponseTokens: nullable(number),
  stream: nullable(boolean),
  stop: nullable(array(string)),
  squashSystemMessages: nullable(boolean),
  wiFormat: nullable(string),
  scenarioFormat: nullable(string),
  personalityFormat: nullable(string),
  groupNudgePrompt: nullable(string),
  extra: record(samplerValueSchema),
})

/** The editable body of a chat-completion preset; every declared field is required. */
export const presetBodySchema: Decoder<PresetBody> = object({
  prompts: array(presetPromptSchema),
  promptOrder: array(presetOrderSetSchema),
  sampler: presetSamplerSchema,
})
