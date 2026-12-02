/**
 * Card workbench: a plan-first editor. The model proposes a partial card, the
 * runtime stores the plan with a field diff, and applying it is the only write.
 * Plans are intentionally not applied from model output directly.
 */

import type {
  AgentProvider,
  CharacterCardInput,
  CharacterSummary,
  WorkbenchAssetKind,
  WorkbenchFieldChange,
  WorkbenchPlanView,
} from '@dsc/contracts'
import { isRecord } from '@dsc/contracts'
import { decodeCharacterCard, encodeCharacterCardJson } from '@dsh-soulmojito/format'
import type { CharacterCardIR } from '@dsh-soulmojito/format'
import { characterAvatarRevision, createCharacterCard, replaceCharacterCard, updateCharacterCard } from './characters.js'
import { saveOriginalSnapshot } from './originals.js'
import { streamChatCompletion } from './generate.js'
import { renderSandboxedTemplate } from '../template/runtime.js'
import { statusTemplateInputOf } from '../template/status.js'
import type { SamplingConfig } from './prompt.js'
import {
  ensureDir,
  importPreset,
  importWorld,
  joinPath,
  listCharacterFiles,
  listChatIds,
  listPresets,
  listWorlds,
  readCharacter,
  readPresetRaw,
  readWorld,
} from './store.js'
import type { TavernContext } from './store.js'
import { readTavernState } from './state.js'
import { toCharacterSummary } from './views.js'

const PLAN_VERSION = 1
const encoder = new TextEncoder()
const decoder = new TextDecoder()

const ALLOWED_FIELDS = [
  'name', 'nickname', 'description', 'personality', 'scenario', 'firstMes',
  'alternateGreetings', 'mesExample', 'creatorNotes', 'systemPrompt',
  'postHistoryInstructions', 'tags', 'creator', 'characterVersion',
] as const

type AllowedField = (typeof ALLOWED_FIELDS)[number]

const FIELD_KIND: Readonly<Record<AllowedField, 'string' | 'strings'>> = {
  name: 'string',
  nickname: 'string',
  description: 'string',
  personality: 'string',
  scenario: 'string',
  firstMes: 'string',
  mesExample: 'string',
  creatorNotes: 'string',
  systemPrompt: 'string',
  postHistoryInstructions: 'string',
  creator: 'string',
  characterVersion: 'string',
  alternateGreetings: 'strings',
  tags: 'strings',
}

interface PlanFile {
  readonly version: 1
  readonly plans: readonly WorkbenchPlanView[]
}

const plansPath = (ctx: TavernContext): string => joinPath(ctx.root, 'workbench', 'plans.json')

const parsePlanFile = (bytes: Uint8Array): PlanFile => {
  const raw: unknown = JSON.parse(decoder.decode(bytes))
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw new Error('workbench plans file is not an object')
  }
  const record = raw as Record<string, unknown>
  if (record['version'] !== PLAN_VERSION || !Array.isArray(record['plans'])) {
    throw new Error('workbench plans file has an unsupported shape')
  }
  return { version: 1, plans: record['plans'] as WorkbenchPlanView[] }
}

const readPlanFile = async (ctx: TavernContext): Promise<PlanFile> => {
  try {
    return parsePlanFile(await ctx.fs.readFile(plansPath(ctx)))
  } catch (error) {
    if (error instanceof Error && (error.name === 'NotFoundError' || error.name === 'ENOENT')) {
      return { version: 1, plans: [] }
    }
    throw error
  }
}

const writePlanFile = async (ctx: TavernContext, plans: readonly WorkbenchPlanView[]): Promise<void> => {
  await ensureDir(ctx.fs, joinPath(ctx.root, 'workbench'))
  await ctx.writer.write(plansPath(ctx), encoder.encode(`${JSON.stringify({ version: PLAN_VERSION, plans })}\n`))
}

const cardInputOf = (card: CharacterCardIR): CharacterCardInput => ({
  name: card.data.name,
  nickname: card.data.nickname ?? card.data.name,
  description: card.data.description,
  personality: card.data.personality,
  scenario: card.data.scenario,
  firstMes: card.data.firstMes,
  alternateGreetings: [...card.data.alternateGreetings],
  mesExample: card.data.mesExample,
  creatorNotes: card.data.creatorNotes,
  systemPrompt: card.data.systemPrompt,
  postHistoryInstructions: card.data.postHistoryInstructions,
  tags: [...card.data.tags],
  creator: card.data.creator,
  characterVersion: card.data.characterVersion,
})

const blankCard = (name: string): CharacterCardInput => ({
  name,
  nickname: name,
  description: '',
  personality: '',
  scenario: '',
  firstMes: '',
  alternateGreetings: [],
  mesExample: '',
  creatorNotes: '',
  systemPrompt: '',
  postHistoryInstructions: '',
  tags: [],
  creator: '',
  characterVersion: '',
})

const planPrompt = (
  asset: WorkbenchAssetKind,
  existing: unknown | null,
  instructions: string
): string => {
  if (asset === 'mvu') {
    return [
      'You convert a SillyTavern character card to the MVU pattern. Return ONLY a JSON object.',
      'Shape: {"statusTemplate":"EJS source rendered against chat variables","initialVariables":{"stat_data":{"...":"..."},"$schema":{},"$rules":[]}}',
      'statusTemplate is required, non-empty, at most 16000 characters, and must render with initialVariables alone. Every initialVariables key is a top-level binding, alongside variables (the whole tree), char, user, character, status, stat_data, getvar(key), getglobalvar(key), getwi(title, book), getchar(name) and getpreset(name); define any other identifier inside the template. Example: \'<% const stat = getvar("stat_data") || {}; %><div>HP: <%= stat.hp ?? 0 %></div>\'.',
      'initialVariables is a plain JSON object seeded into every new chat; include stat_data and, when useful, $schema/$rules. Do not rewrite the card prose; only propose the extension payload.',
      existing === null ? 'No card was provided.' : `Existing card:\n${JSON.stringify(existing, null, 2).slice(0, 16_000)}`,
      `User instruction:\n${instructions}`,
    ].join('\n\n')
  }
  if (asset === 'world') {
    return [
      'You are the SoulMojito world-book workbench. Return ONLY a JSON object.',
      'Shape: {"name":"...","entries":[{"key":["..."],"keysecondary":[],"content":"...","comment":"...","selective":false,"constant":false}]}',
      'For an update, "entries" replaces the full entry list; preserve entries the user did not ask to change.',
      existing === null ? 'This is a new world book.' : `Existing world book:\n${JSON.stringify(existing, null, 2).slice(0, 12_000)}`,
      `User instruction:\n${instructions}`,
    ].join('\n\n')
  }
  if (asset === 'preset') {
    return [
      'You are the SoulMojito preset workbench. Return ONLY a JSON object.',
      'Shape: {"prompts":[{"identifier":"...","name":"...","role":"system","content":"...","system_prompt":true,"marker":false}],"prompt_order":[{"character_id":100000,"order":[{"identifier":"...","enabled":true}]}]}',
      'For an update, provide the complete prompts and prompt_order you want stored; preserve unrelated prompts unless the user asks to change them.',
      existing === null ? 'This is a new preset.' : `Existing preset:\n${JSON.stringify(existing, null, 2).slice(0, 12_000)}`,
      `User instruction:\n${instructions}`,
    ].join('\n\n')
  }
  const fields = ALLOWED_FIELDS.map((field) => `- ${field}`).join('\n')
  const base = existing === null ? 'Create a new character card.' : 'Edit the existing character card.'
  return [
    'You are the SoulMojito card workbench. You propose a character-card edit as data; you never write prose outside the JSON.',
    base,
    'Return ONLY a JSON object with the fields you change. Do not include unchanged fields unless the user asks. Do not add keys outside this set:',
    fields,
    'All string fields are strings. alternateGreetings and tags are arrays of strings.',
    existing === null
      ? 'The object must include a non-empty "name". Unspecified fields are empty.'
      : `Existing card:\n${JSON.stringify(existing, null, 2)}`,
    `User instruction:\n${instructions}`,
  ].join('\n\n')
}

const parseJsonObject = (text: string): Record<string, unknown> => {
  const trimmed = text.trim()
  const direct = (() => {
    try {
      return JSON.parse(trimmed) as unknown
    } catch {
      return undefined
    }
  })()
  if (direct !== undefined) {
    if (typeof direct !== 'object' || direct === null || Array.isArray(direct)) {
      throw new Error('The model returned JSON that is not an object')
    }
    return direct as Record<string, unknown>
  }
  const start = trimmed.indexOf('{')
  const end = trimmed.lastIndexOf('}')
  if (start === -1 || end <= start) {
    throw new Error('The model returned no JSON object')
  }
  const parsed: unknown = JSON.parse(trimmed.slice(start, end + 1))
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('The model returned JSON that is not an object')
  }
  return parsed as Record<string, unknown>
}

const normalizeFields = (
  asset: WorkbenchAssetKind,
  raw: Record<string, unknown>,
  existing: unknown | null
): Record<string, unknown> => {
  if (asset === 'mvu') {
    if (existing === null) {
      throw new Error('MVU conversion requires an existing character card')
    }
    const template = raw['statusTemplate']
    if (typeof template !== 'string' || template.trim() === '') {
      throw new Error('MVU plan "statusTemplate" must be a non-empty string')
    }
    if (template.length > 16_000) {
      throw new Error(`MVU plan "statusTemplate" exceeds 16000 characters (got ${String(template.length)})`)
    }
    const fields: Record<string, unknown> = { statusTemplate: template }
    if (raw['initialVariables'] !== undefined) {
      const variables = raw['initialVariables']
      if (!isRecord(variables)) {
        throw new Error('MVU plan "initialVariables" must be a plain object')
      }
      let serialized: string
      try {
        serialized = JSON.stringify(variables)
      } catch (cause) {
        throw new Error(`MVU plan "initialVariables" is not JSON-serializable: ${cause instanceof Error ? cause.message : String(cause)}`)
      }
      if (new TextEncoder().encode(serialized).length > 64 * 1024) {
        throw new Error('MVU plan "initialVariables" exceeds the 64KB serialized limit')
      }
      fields['initialVariables'] = variables
    }
    return fields
  }
  if (asset === 'world') {
    const fields: Record<string, unknown> = {}
    if (typeof raw['name'] === 'string' && raw['name'].trim() !== '') {
      fields['name'] = raw['name'].trim()
    }
    if (!Array.isArray(raw['entries']) || raw['entries'].some((entry) => typeof entry !== 'object' || entry === null || Array.isArray(entry))) {
      throw new Error('A world-book plan must include an entries array of objects')
    }
    fields['entries'] = raw['entries']
    if (existing === null && typeof fields['name'] !== 'string') {
      throw new Error('A new world-book plan must include a non-empty name')
    }
    return fields
  }
  if (asset === 'preset') {
    const fields: Record<string, unknown> = {}
    for (const key of ['prompts', 'prompt_order'] as const) {
      if (Array.isArray(raw[key])) {
        fields[key] = raw[key]
      }
    }
    if (fields['prompts'] === undefined) {
      throw new Error('A preset plan must include a prompts array')
    }
    if (existing === null && typeof raw['name'] === 'string' && raw['name'].trim() !== '') {
      fields['name'] = raw['name'].trim()
    }
    return fields
  }
  const fields: Record<string, unknown> = {}
  for (const key of Object.keys(raw)) {
    if (!(ALLOWED_FIELDS as readonly string[]).includes(key)) {
      continue
    }
    const field = key as AllowedField
    const value = raw[key]
    if (FIELD_KIND[field] === 'string') {
      if (typeof value !== 'string') {
        throw new Error(`workbench plan field "${field}" must be a string`)
      }
      fields[field] = value
      continue
    }
    if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
      throw new Error(`workbench plan field "${field}" must be an array of strings`)
    }
    fields[field] = value
  }
  const name =
    existing === null
      ? fields['name']
      : (existing as CharacterCardInput).name
  if (existing === null && (typeof name !== 'string' || name.trim() === '')) {
    throw new Error('A new-card plan must include a non-empty name')
  }
  return fields
}

const initialVariablesOf = (card: CharacterCardIR): Readonly<Record<string, unknown>> => {
  const agentTavern = card.data.extensions['agentTavern']
  return isRecord(agentTavern) && isRecord(agentTavern['initialVariables'])
    ? agentTavern['initialVariables']
    : {}
}

/** A plan is only storable when the status panel can actually render it. */
const validateStatusTemplate = async (
  ctx: TavernContext,
  template: string,
  card: CharacterCardIR,
  variables: Readonly<Record<string, unknown>>
): Promise<void> => {
  const state = await readTavernState(ctx)
  try {
    await renderSandboxedTemplate({
      code: template,
      where: 'MVU statusTemplate',
      ...statusTemplateInputOf(
        card.data,
        state.userName,
        variables,
        isRecord(state.scriptGlobals) ? state.scriptGlobals : {}
      ),
      allowWrites: false,
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(`MVU statusTemplate failed to render: ${message}`, { cause: error })
  }
}

const diffOf = (
  existing: unknown | null,
  fields: Readonly<Record<string, unknown>>
): readonly WorkbenchFieldChange[] =>
  Object.entries(fields).map(([field, after]) => ({
    field,
    before: existing === null ? null : (existing as Record<string, unknown>)[field],
    after,
  }))

const mergeCard = (
  existing: CharacterCardInput | null,
  fields: Readonly<Record<string, unknown>>
): CharacterCardInput => {
  const base = existing ?? blankCard(typeof fields['name'] === 'string' ? fields['name'] : '')
  const merged: Record<string, unknown> = { ...base }
  for (const [field, value] of Object.entries(fields)) {
    merged[field] = value
  }
  return merged as unknown as CharacterCardInput
}

const samplingOf = (maxTokens: number): SamplingConfig => ({
  temperature: 0.5,
  maxTokens,
  topP: null,
  topK: null,
  minP: null,
  repetitionPenalty: null,
  warnings: [],
})

const existingAssetOf = async (
  ctx: TavernContext,
  asset: WorkbenchAssetKind,
  name: string
): Promise<unknown> => {
  if (asset === 'mvu') {
    return encodeCharacterCardJson((await readCharacter(ctx, name)).card)
  }
  if (asset === 'world') {
    const world = await readWorld(ctx, name)
    return { name: world.name, entries: world.entries }
  }
  if (asset === 'preset') {
    return readPresetRaw(ctx, name)
  }
  return cardInputOf((await readCharacter(ctx, name)).card)
}

/** Reads one target as editable JSON for the native workbench tools. */
export const readWorkbenchAsset = (ctx: TavernContext, asset: WorkbenchAssetKind, name: string): Promise<unknown> =>
  existingAssetOf(ctx, asset, name)

const existingNameOf = (existing: unknown): string => {
  if (typeof existing === 'object' && existing !== null && !Array.isArray(existing)) {
    const name = (existing as Record<string, unknown>)['name']
    return typeof name === 'string' ? name : ''
  }
  return ''
}

/** Validates and stores plan fields; used by the one-shot planner and the native tool. */
export const storeWorkbenchPlan = async (
  ctx: TavernContext,
  asset: WorkbenchAssetKind,
  character: string | null,
  instructions: string,
  rawFields: Record<string, unknown>
): Promise<WorkbenchPlanView> => {
  const existing = character === null ? null : await existingAssetOf(ctx, asset, character)
  const fields = normalizeFields(asset, rawFields, existing)
  if (asset === 'mvu') {
    const template = fields['statusTemplate']
    if (typeof template !== 'string') {
      throw new Error('MVU plan "statusTemplate" must be a non-empty string')
    }
    if (!isRecord(existing)) {
      throw new Error('MVU conversion requires an existing character card')
    }
    const card = decodeCharacterCard(existing)
    const variables = isRecord(fields['initialVariables'])
      ? fields['initialVariables']
      : initialVariablesOf(card)
    await validateStatusTemplate(ctx, template, card, variables)
  }
  const plan: WorkbenchPlanView = {
    id: crypto.randomUUID(),
    asset,
    action: existing === null ? 'create' : 'update',
    character,
    name:
      typeof fields['name'] === 'string'
        ? fields['name']
        : (character ?? existingNameOf(existing)),
    instructions,
    createdAt: new Date().toISOString(),
    fields,
    changes: diffOf(existing, fields),
  }
  const current = await readPlanFile(ctx)
  await writePlanFile(ctx, [...current.plans, plan])
  return plan
}

/** Asks the model for a plan and stores it; the asset itself is untouched. */
export const createWorkbenchPlan = async (
  ctx: TavernContext,
  asset: WorkbenchAssetKind,
  character: string | null,
  instructions: string,
  provider: AgentProvider,
  maxResponseTokens: number
): Promise<WorkbenchPlanView> => {
  const existing = character === null ? null : await existingAssetOf(ctx, asset, character)
  const controller = new AbortController()
  const generated = await streamChatCompletion({
    provider,
    messages: [
      { role: 'system', content: planPrompt(asset, existing, instructions) },
      { role: 'user', content: instructions },
    ],
    sampling: samplingOf(maxResponseTokens),
    signal: controller.signal,
    onDelta: () => undefined,
    onReasoning: () => undefined,
  })
  if (generated.text.trim() === '') {
    throw new Error('The model returned no workbench plan')
  }
  return storeWorkbenchPlan(ctx, asset, character, instructions, parseJsonObject(generated.text))
}

export const listWorkbenchPlans = async (ctx: TavernContext): Promise<readonly WorkbenchPlanView[]> =>
  (await readPlanFile(ctx)).plans

export const rejectWorkbenchPlan = async (ctx: TavernContext, id: string): Promise<null> => {
  const current = await readPlanFile(ctx)
  if (!current.plans.some((plan) => plan.id === id)) {
    throw new Error(`workbench plan '${id}' not found`)
  }
  await writePlanFile(ctx, current.plans.filter((plan) => plan.id !== id))
  return null
}

export const applyWorkbenchPlan = async (
  ctx: TavernContext,
  id: string
): Promise<{ readonly name: string }> => {
  const current = await readPlanFile(ctx)
  const plan = current.plans.find((entry) => entry.id === id)
  if (plan === undefined) {
    throw new Error(`workbench plan '${id}' not found`)
  }
  if (plan.asset === 'mvu') {
    if (plan.character === null) {
      throw new Error('MVU conversion plan has no target character')
    }
    const template = plan.fields['statusTemplate']
    if (typeof template !== 'string' || template.trim() === '') {
      throw new Error('MVU conversion plan has no statusTemplate')
    }
    if (template.length > 16_000) {
      throw new Error(`MVU conversion statusTemplate exceeds 16000 characters (got ${String(template.length)})`)
    }
    const variables = plan.fields['initialVariables']
    if (variables !== undefined && !isRecord(variables)) {
      throw new Error('MVU conversion initialVariables must be a plain object')
    }
    if (variables !== undefined && new TextEncoder().encode(JSON.stringify(variables)).length > 64 * 1024) {
      throw new Error('MVU conversion initialVariables exceeds the 64KB serialized limit')
    }
    const file = await readCharacter(ctx, plan.character)
    await validateStatusTemplate(
      ctx,
      template,
      file.card,
      isRecord(variables) ? variables : initialVariablesOf(file.card)
    )
    await saveOriginalSnapshot(ctx, plan.character, file.card)
    const raw = structuredClone(encodeCharacterCardJson(file.card)) as Record<string, unknown>
    const data = isRecord(raw['data']) ? { ...raw['data'] } : {}
    const extensions = isRecord(data['extensions']) ? { ...data['extensions'] } : {}
    const agentTavern = isRecord(extensions['agentTavern']) ? { ...extensions['agentTavern'] } : {}
    agentTavern['statusTemplate'] = template
    if (plan.fields['initialVariables'] !== undefined) {
      agentTavern['initialVariables'] = structuredClone(plan.fields['initialVariables'])
    }
    extensions['agentTavern'] = agentTavern
    data['extensions'] = extensions
    raw['data'] = data
    const name = await replaceCharacterCard(ctx, plan.character, decodeCharacterCard(raw))
    await writePlanFile(ctx, current.plans.filter((entry) => entry.id !== id))
    return { name }
  }
  if (plan.asset === 'character') {
    const existing = plan.character === null ? null : cardInputOf((await readCharacter(ctx, plan.character)).card)
    const card = mergeCard(existing, plan.fields)
    const name =
      plan.action === 'create'
        ? await createCharacterCard(ctx, card)
        : await updateCharacterCard(ctx, plan.character ?? '', card)
    await writePlanFile(ctx, current.plans.filter((entry) => entry.id !== id))
    return { name }
  }
  const targetName =
    typeof plan.fields['name'] === 'string' ? plan.fields['name'] : (plan.character ?? plan.name)
  if (targetName.trim() === '') {
    throw new Error('workbench plan has no target asset name')
  }
  if (plan.asset === 'world') {
    const entries = plan.fields['entries']
    if (!Array.isArray(entries)) {
      throw new Error('workbench world plan has no entries array')
    }
    // The stored world file keeps ST's uid-keyed entries object, not a bare array.
    const entryObject = Object.fromEntries(
      entries.map((entry, index) => [String(index), { uid: index, ...(entry as Record<string, unknown>) }])
    )
    await importWorld(ctx, targetName, { entries: entryObject })
    await writePlanFile(ctx, current.plans.filter((entry) => entry.id !== id))
    return { name: targetName }
  }
  const existing = plan.character === null ? {} : await readPresetRaw(ctx, plan.character)
  const merged: Record<string, unknown> = { ...existing }
  for (const [key, value] of Object.entries(plan.fields)) {
    if (key !== 'name') {
      merged[key] = value
    }
  }
  await importPreset(ctx, targetName, merged)
  await writePlanFile(ctx, current.plans.filter((entry) => entry.id !== id))
  return { name: targetName }
}

export const workbenchInventory = async (ctx: TavernContext): Promise<{
  readonly characters: readonly CharacterSummary[]
  readonly worlds: readonly { readonly name: string; readonly entryCount: number }[]
  readonly presets: readonly { readonly name: string; readonly promptCount: number }[]
}> => {
  const state = await readTavernState(ctx)
  const files = await listCharacterFiles(ctx)
  const characters: CharacterSummary[] = []
  for (const file of files) {
    characters.push(
      toCharacterSummary(
        file.card,
        characterAvatarRevision(file),
        (await listChatIds(ctx, file.card.data.name)).length,
        state.characterFavorites
      )
    )
  }
  return {
    characters,
    worlds: (await listWorlds(ctx)).map((world) => ({ name: world.name, entryCount: world.entryCount })),
    presets: (await listPresets(ctx)).map((preset) => ({ name: preset.name, promptCount: preset.promptCount })),
  }
}

/** One in-character reply, used to audition a card without creating a chat. */
export const auditionCharacter = async (
  ctx: TavernContext,
  character: string,
  scenario: string,
  provider: AgentProvider,
  maxResponseTokens: number
): Promise<string> => {
  const { card } = await readCharacter(ctx, character)
  const controller = new AbortController()
  const generated = await streamChatCompletion({
    provider,
    messages: [
      {
        role: 'system',
        content: [
          `You are ${card.data.name}. Stay in character and answer in one short scene beat.`,
          `Personality: ${card.data.personality}`,
          `Description: ${card.data.description}`,
          `Scenario: ${card.data.scenario}`,
          'Do not narrate as the user; do not use tools.',
        ].join('\n'),
      },
      { role: 'user', content: scenario },
    ],
    sampling: samplingOf(maxResponseTokens),
    signal: controller.signal,
    onDelta: () => undefined,
    onReasoning: () => undefined,
  })
  if (generated.text.trim() === '') {
    throw new Error('The model returned no audition text')
  }
  return generated.text.trim()
}