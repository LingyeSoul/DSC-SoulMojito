/**
 * The persisted workspace settings file (`state.json`). Reading validates every
 * present field and fails with the offending key instead of silently resetting
 * it; absent fields take their default. Writes are compare-and-swap so two tabs
 * cannot overwrite each other.
 */

import type {
  AgentModeSettings,
  AgentToolExecution,
  AgentToolName,
  CompactionSettings,
  MemoryEmbeddingSettings,
  ScriptTreeNode,
  TavernSettings,
  TavernSettingsPatch,
  WorldInfoSettings,
} from '@dsc/contracts'
import {
  AGENT_HISTORY_ROUNDS_MAX,
  AGENT_TOOL_NAMES,
  DEFAULT_AGENT_MODE_SETTINGS,
  DEFAULT_COMPACTION_SETTINGS,
  DEFAULT_MEMORY_EMBEDDING_SETTINGS,
  DEFAULT_WORLD_INFO_SETTINGS,
} from '@dsc/contracts'
import { RevisionConflictError } from '../fs/atomic.js'
import { readRevision } from '../store/chat.js'
import type { TavernContext } from './store.js'

export type StateVariable = string | number | boolean

export interface TavernState {
  readonly userName: string
  /** Global STscript variables, shared by every chat. */
  readonly scriptGlobals: Readonly<Record<string, StateVariable>>
  /** Per-script STscript variables, keyed by script id; never sent to a prompt. */
  readonly scriptLocals: Readonly<Record<string, Readonly<Record<string, StateVariable>>>>
  /** Workspace-wide JSR script tree, stored with the settings file. */
  readonly globalScriptTrees: readonly ScriptTreeNode[]
  /** Inline persona text written by older builds; migrated into a persona file on first use. */
  readonly persona: string
  readonly activeCharacter: string
  /** Single world selected by older builds; migrated into `activeWorlds`. */
  readonly activeWorld: string
  readonly activeWorlds: readonly string[]
  readonly activePreset: string
  readonly activePersona: string
  readonly disabledAutoWorlds: readonly string[]
  readonly worldFollowsCharacter: boolean
  readonly worldInfo: WorldInfoSettings
  readonly quickReplies: readonly unknown[]
  readonly quickRepliesEnabled: boolean
  readonly characterFavorites: readonly string[]
  readonly defaultContextTokens: number
  readonly defaultResponseTokens: number
  readonly streamReplies: boolean
  /** Inject enabled card scripts into the newest message frontend and run them. */
  readonly cardScriptsAutoRun: boolean
  /** Allow arbitrary HTTPS scripts/styles inside the sandboxed message frontend. */
  readonly frontendExternalResources: boolean
  /** Execute EJS in preset prompt content; the v1 default is no execution. */
  readonly allowPresetTemplates: boolean
  /** Execute arbitrary JS in MVU `$rules`; the v1 default is the restricted subset. */
  readonly allowMvuRuleScripts: boolean
  /** Allow a message frontend to call the full TavernHelper surface. */
  readonly allowMessageFrontendWrites: boolean
  /** New chats start in the managed Agent mode. */
  readonly defaultAgentMode: boolean
  /** Managed-turn parameters, applied on every managed generation. */
  readonly agentMode: AgentModeSettings
  /** Automatic compaction gate and summary window. */
  readonly compaction: CompactionSettings
  /** Lexical memory retrieval, optionally upgraded with provider embeddings. */
  readonly memoryEmbedding: MemoryEmbeddingSettings
  /** Regex script id → owning character name; unowned scripts are global. */
  readonly regexScriptOwners: Readonly<Record<string, string>>
  /** Regex script id → owning preset name; unowned scripts are global. */
  readonly regexScriptPresetOwners: Readonly<Record<string, string>>
  /** 0 until the one-time scan that infers ownership for scripts imported before ownership existed. */
  readonly regexOwnershipVersion: number
}

export class StateFormatError extends Error {
  readonly field: string
  readonly expected: string

  constructor(field: string, expected: string) {
    super(`state.json: field "${field}" must be ${expected}`)
    this.name = 'StateFormatError'
    this.field = field
    this.expected = expected
  }
}

const STATE_SAVE_ATTEMPTS = 3

const encoder = new TextEncoder()
const decoder = new TextDecoder()

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const defaultTavernState = (): TavernState => ({
  userName: 'User',
  scriptGlobals: {},
  scriptLocals: {},
  globalScriptTrees: [],
  persona: '',
  activeCharacter: '',
  activeWorld: '',
  activeWorlds: [],
  activePreset: '',
  activePersona: '',
  disabledAutoWorlds: [],
  worldFollowsCharacter: true,
  worldInfo: DEFAULT_WORLD_INFO_SETTINGS,
  quickReplies: [],
  quickRepliesEnabled: true,
  characterFavorites: [],
  defaultContextTokens: 8192,
  defaultResponseTokens: 1024,
  streamReplies: true,
  cardScriptsAutoRun: true,
  frontendExternalResources: false,
  allowPresetTemplates: false,
  allowMvuRuleScripts: false,
  allowMessageFrontendWrites: false,
  defaultAgentMode: false,
  agentMode: DEFAULT_AGENT_MODE_SETTINGS,
  compaction: DEFAULT_COMPACTION_SETTINGS,
  memoryEmbedding: DEFAULT_MEMORY_EMBEDDING_SETTINGS,
  regexScriptOwners: {},
  regexScriptPresetOwners: {},
  regexOwnershipVersion: 0,
})

const readString = (record: Record<string, unknown>, field: string, fallback: string): string => {
  if (!Object.hasOwn(record, field)) {
    return fallback
  }
  const value = record[field]
  if (typeof value !== 'string') {
    throw new StateFormatError(field, 'a string')
  }
  return value
}

const readBoolean = (record: Record<string, unknown>, field: string, fallback: boolean): boolean => {
  if (!Object.hasOwn(record, field)) {
    return fallback
  }
  const value = record[field]
  if (typeof value !== 'boolean') {
    throw new StateFormatError(field, 'a boolean')
  }
  return value
}

const readNumber = (record: Record<string, unknown>, field: string, fallback: number): number => {
  if (!Object.hasOwn(record, field)) {
    return fallback
  }
  const value = record[field]
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new StateFormatError(field, 'a finite number')
  }
  return value
}

const readStringArray = (record: Record<string, unknown>, field: string): string[] => {
  if (!Object.hasOwn(record, field)) {
    return []
  }
  const value = record[field]
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new StateFormatError(field, 'an array of strings')
  }
  return value as string[]
}

/** A map of scalar variables; a non-scalar entry names its key. */
const readVariables = (
  record: Record<string, unknown>,
  field: string
): Readonly<Record<string, StateVariable>> => {
  if (!Object.hasOwn(record, field)) {
    return {}
  }
  const value = record[field]
  if (!isRecord(value)) {
    throw new StateFormatError(field, 'an object of strings, numbers and booleans')
  }
  const variables: Record<string, StateVariable> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'string' && typeof entry !== 'number' && typeof entry !== 'boolean') {
      throw new StateFormatError(`${field}.${key}`, 'a string, number or boolean')
    }
    variables[key] = entry
  }
  return variables
}

/** The workspace-wide JSR script tree: an array of raw nodes. */
const readScriptTrees = (record: Record<string, unknown>): readonly ScriptTreeNode[] => {
  if (!Object.hasOwn(record, 'globalScriptTrees')) {
    return []
  }
  const value = record.globalScriptTrees
  if (!Array.isArray(value) || value.some((entry) => !isRecord(entry))) {
    throw new StateFormatError('globalScriptTrees', 'an array of script-node objects')
  }
  return value as ScriptTreeNode[]
}

/** Per-script tables: script id → flat scalar map; a bad entry names its own path. */
const readScriptLocals = (
  record: Record<string, unknown>
): Readonly<Record<string, Readonly<Record<string, StateVariable>>>> => {
  if (!Object.hasOwn(record, 'scriptLocals')) {
    return {}
  }
  const value = record.scriptLocals
  if (!isRecord(value)) {
    throw new StateFormatError('scriptLocals', 'an object of script id to variable tables')
  }
  const locals: Record<string, Readonly<Record<string, StateVariable>>> = {}
  for (const [scriptId, table] of Object.entries(value)) {
    if (!isRecord(table)) {
      throw new StateFormatError(`scriptLocals.${scriptId}`, 'an object of strings, numbers and booleans')
    }
    const variables: Record<string, StateVariable> = {}
    for (const [key, entry] of Object.entries(table)) {
      if (typeof entry !== 'string' && typeof entry !== 'number' && typeof entry !== 'boolean') {
        throw new StateFormatError(`scriptLocals.${scriptId}.${key}`, 'a string, number or boolean')
      }
      variables[key] = entry
    }
    locals[scriptId] = variables
  }
  return locals
}

/** A map of strings; a non-string entry names its key. */
const readStringMap = (
  record: Record<string, unknown>,
  field: string
): Readonly<Record<string, string>> => {
  if (!Object.hasOwn(record, field)) {
    return {}
  }
  const value = record[field]
  if (!isRecord(value)) {
    throw new StateFormatError(field, 'an object of strings')
  }
  const entries: Record<string, string> = {}
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry !== 'string') {
      throw new StateFormatError(`${field}.${key}`, 'a string')
    }
    entries[key] = entry
  }
  return entries
}

const readWorldInfo = (record: Record<string, unknown>): WorldInfoSettings => {
  if (!Object.hasOwn(record, 'worldInfo')) {
    return DEFAULT_WORLD_INFO_SETTINGS
  }
  const value = record.worldInfo
  if (!isRecord(value)) {
    throw new StateFormatError('worldInfo', 'an object')
  }
  try {
    return readWorldInfoFields(value)
  } catch (error) {
    if (error instanceof StateFormatError) {
      throw new StateFormatError(`worldInfo.${error.field}`, error.expected)
    }
    throw error
  }
}

const readWorldInfoFields = (value: Record<string, unknown>): WorldInfoSettings => ({
  scanDepth: readNumber(value, 'scanDepth', DEFAULT_WORLD_INFO_SETTINGS.scanDepth),
  budgetPercent: readNumber(value, 'budgetPercent', DEFAULT_WORLD_INFO_SETTINGS.budgetPercent),
  budgetCap: readNumber(value, 'budgetCap', DEFAULT_WORLD_INFO_SETTINGS.budgetCap),
  maxRecursionSteps: readNumber(
    value,
    'maxRecursionSteps',
    DEFAULT_WORLD_INFO_SETTINGS.maxRecursionSteps
  ),
  minActivations: readNumber(value, 'minActivations', DEFAULT_WORLD_INFO_SETTINGS.minActivations),
  minActivationsDepthMax: readNumber(
    value,
    'minActivationsDepthMax',
    DEFAULT_WORLD_INFO_SETTINGS.minActivationsDepthMax
  ),
  recursive: readBoolean(value, 'recursive', DEFAULT_WORLD_INFO_SETTINGS.recursive),
  caseSensitive: readBoolean(value, 'caseSensitive', DEFAULT_WORLD_INFO_SETTINGS.caseSensitive),
  matchWholeWords: readBoolean(
    value,
    'matchWholeWords',
    DEFAULT_WORLD_INFO_SETTINGS.matchWholeWords
  ),
  useGroupScoring: readBoolean(
    value,
    'useGroupScoring',
    DEFAULT_WORLD_INFO_SETTINGS.useGroupScoring
  ),
  includeNames: readBoolean(value, 'includeNames', DEFAULT_WORLD_INFO_SETTINGS.includeNames),
})

const AGENT_TOOL_EXECUTIONS: readonly AgentToolExecution[] = ['sequential', 'parallel']
const AGENT_TOOL_NAME_SET: ReadonlySet<string> = new Set(AGENT_TOOL_NAMES)

/** Validates `agentMode`; a malformed field names its own path instead of resetting the block. */
const readAgentMode = (record: Record<string, unknown>): AgentModeSettings => {
  if (!Object.hasOwn(record, 'agentMode')) {
    return DEFAULT_AGENT_MODE_SETTINGS
  }
  const value = record.agentMode
  if (!isRecord(value)) {
    throw new StateFormatError('agentMode', 'an object')
  }
  const maxToolCalls = Object.hasOwn(value, 'maxToolCalls') ? value.maxToolCalls : undefined
  if (
    maxToolCalls !== undefined &&
    (typeof maxToolCalls !== 'number' ||
      !Number.isSafeInteger(maxToolCalls) ||
      maxToolCalls < 1 ||
      maxToolCalls > 64)
  ) {
    throw new StateFormatError('agentMode.maxToolCalls', 'an integer from 1 to 64')
  }
  const historyRounds = Object.hasOwn(value, 'historyRounds') ? value.historyRounds : undefined
  if (
    historyRounds !== undefined &&
    (typeof historyRounds !== 'number' ||
      !Number.isSafeInteger(historyRounds) ||
      historyRounds < 0 ||
      historyRounds > AGENT_HISTORY_ROUNDS_MAX)
  ) {
    throw new StateFormatError(
      'agentMode.historyRounds',
      `an integer from 0 to ${String(AGENT_HISTORY_ROUNDS_MAX)}`
    )
  }
  const toolExecution = Object.hasOwn(value, 'toolExecution') ? value.toolExecution : undefined
  if (
    toolExecution !== undefined &&
    (typeof toolExecution !== 'string' ||
      !AGENT_TOOL_EXECUTIONS.includes(toolExecution as AgentToolExecution))
  ) {
    throw new StateFormatError('agentMode.toolExecution', '"sequential" or "parallel"')
  }
  const tools = Object.hasOwn(value, 'tools') ? value.tools : undefined
  if (tools !== undefined) {
    if (!Array.isArray(tools) || tools.some((tool) => typeof tool !== 'string' || !AGENT_TOOL_NAME_SET.has(tool))) {
      throw new StateFormatError(
        'agentMode.tools',
        `an array of known tool names (${AGENT_TOOL_NAMES.join(', ')})`
      )
    }
  }
  return {
    maxToolCalls: maxToolCalls ?? DEFAULT_AGENT_MODE_SETTINGS.maxToolCalls,
    historyRounds: historyRounds ?? DEFAULT_AGENT_MODE_SETTINGS.historyRounds,
    toolExecution: (toolExecution as AgentToolExecution | undefined) ?? DEFAULT_AGENT_MODE_SETTINGS.toolExecution,
    tools:
      tools === undefined
        ? [...DEFAULT_AGENT_MODE_SETTINGS.tools]
        : (tools as AgentToolName[]),
  }
}

/** Validates the compaction block; a malformed field names its path. */
const readCompaction = (record: Record<string, unknown>): CompactionSettings => {
  if (!Object.hasOwn(record, 'compaction')) {
    return DEFAULT_COMPACTION_SETTINGS
  }
  const value = record.compaction
  if (!isRecord(value)) {
    throw new StateFormatError('compaction', 'an object')
  }
  const ratio = readNumber(value, 'usageThresholdRatio', DEFAULT_COMPACTION_SETTINGS.usageThresholdRatio)
  if (ratio < 0.05 || ratio > 1) {
    throw new StateFormatError('compaction.usageThresholdRatio', 'a number from 0.05 to 1')
  }
  const keepRecent = readNumber(value, 'keepRecent', DEFAULT_COMPACTION_SETTINGS.keepRecent)
  if (!Number.isSafeInteger(keepRecent) || keepRecent < 1) {
    throw new StateFormatError('compaction.keepRecent', 'a positive integer')
  }
  const maxTokens = readNumber(value, 'maxTokens', DEFAULT_COMPACTION_SETTINGS.maxTokens)
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    throw new StateFormatError('compaction.maxTokens', 'a positive integer')
  }
  return { usageThresholdRatio: ratio, keepRecent, maxTokens }
}

/** Validates the memory embedding block; the model may stay empty while disabled. */
const readMemoryEmbedding = (record: Record<string, unknown>): MemoryEmbeddingSettings => {
  if (!Object.hasOwn(record, 'memoryEmbedding')) {
    return DEFAULT_MEMORY_EMBEDDING_SETTINGS
  }
  const value = record.memoryEmbedding
  if (!isRecord(value)) {
    throw new StateFormatError('memoryEmbedding', 'an object')
  }
  const enabled = readBoolean(value, 'enabled', DEFAULT_MEMORY_EMBEDDING_SETTINGS.enabled)
  const model = readString(value, 'model', DEFAULT_MEMORY_EMBEDDING_SETTINGS.model).trim()
  if (enabled && model === '') {
    throw new StateFormatError('memoryEmbedding.model', 'a non-empty string when embeddings are enabled')
  }
  return { enabled, model }
}

/** Parses the file bytes; unknown keys are ignored so older and newer files both load. */
export const decodeTavernState = (bytes: Uint8Array): TavernState => {
  let parsed: unknown
  try {
    parsed = JSON.parse(decoder.decode(bytes))
  } catch (cause) {
    throw new Error('state.json is not valid JSON', { cause })
  }
  if (!isRecord(parsed)) {
    throw new StateFormatError('(root)', 'an object')
  }
  const legacyWorld = readString(parsed, 'activeWorld', '')
  const activeWorlds = readStringArray(parsed, 'activeWorlds')
  return {
    userName: readString(parsed, 'userName', 'User') || 'User',
    scriptGlobals: readVariables(parsed, 'scriptGlobals'),
    scriptLocals: readScriptLocals(parsed),
    globalScriptTrees: readScriptTrees(parsed),
    persona: readString(parsed, 'persona', ''),
    activeCharacter: readString(parsed, 'activeCharacter', ''),
    activeWorld: legacyWorld,
    activeWorlds: activeWorlds.length === 0 && legacyWorld !== '' ? [legacyWorld] : activeWorlds,
    activePreset: readString(parsed, 'activePreset', ''),
    activePersona: readString(parsed, 'activePersona', ''),
    disabledAutoWorlds: readStringArray(parsed, 'disabledAutoWorlds'),
    worldFollowsCharacter: readBoolean(parsed, 'worldFollowsCharacter', true),
    worldInfo: readWorldInfo(parsed),
    quickReplies:
      Object.hasOwn(parsed, 'quickReplies') && Array.isArray(parsed.quickReplies)
        ? parsed.quickReplies
        : [],
    quickRepliesEnabled: readBoolean(parsed, 'quickRepliesEnabled', true),
    characterFavorites: readStringArray(parsed, 'characterFavorites'),
    defaultContextTokens: readNumber(parsed, 'defaultContextTokens', 8192),
    defaultResponseTokens: readNumber(parsed, 'defaultResponseTokens', 1024),
    streamReplies: readBoolean(parsed, 'streamReplies', true),
    cardScriptsAutoRun: readBoolean(parsed, 'cardScriptsAutoRun', true),
    frontendExternalResources: readBoolean(parsed, 'frontendExternalResources', false),
    allowPresetTemplates: readBoolean(parsed, 'allowPresetTemplates', false),
    allowMvuRuleScripts: readBoolean(parsed, 'allowMvuRuleScripts', false),
    allowMessageFrontendWrites: readBoolean(parsed, 'allowMessageFrontendWrites', false),
    defaultAgentMode: readBoolean(parsed, 'defaultAgentMode', false),
    agentMode: readAgentMode(parsed),
    compaction: readCompaction(parsed),
    memoryEmbedding: readMemoryEmbedding(parsed),
    regexScriptOwners: readStringMap(parsed, 'regexScriptOwners'),
    regexScriptPresetOwners: readStringMap(parsed, 'regexScriptPresetOwners'),
    regexOwnershipVersion: readNumber(parsed, 'regexOwnershipVersion', 0),
  }
}

const statePath = (ctx: TavernContext): string => `${ctx.root}/state.json`

export const readTavernState = async (ctx: TavernContext): Promise<TavernState> => {
  const { bytes } = await readRevision(ctx.fs, statePath(ctx))
  return bytes === null ? defaultTavernState() : decodeTavernState(bytes)
}

/** The settings subset exposed on the wire; internal fields such as the legacy persona text stay in the file. */
export const toTavernSettings = (state: TavernState): TavernSettings => ({
  userName: state.userName,
  activeCharacter: state.activeCharacter,
  activeWorlds: state.activeWorlds,
  activePreset: state.activePreset,
  activePersona: state.activePersona,
  disabledAutoWorlds: state.disabledAutoWorlds,
  worldFollowsCharacter: state.worldFollowsCharacter,
  worldInfo: state.worldInfo,
  quickRepliesEnabled: state.quickRepliesEnabled,
  characterFavorites: state.characterFavorites,
  defaultContextTokens: state.defaultContextTokens,
  defaultResponseTokens: state.defaultResponseTokens,
  streamReplies: state.streamReplies,
  cardScriptsAutoRun: state.cardScriptsAutoRun,
  frontendExternalResources: state.frontendExternalResources,
  allowPresetTemplates: state.allowPresetTemplates,
  allowMvuRuleScripts: state.allowMvuRuleScripts,
  allowMessageFrontendWrites: state.allowMessageFrontendWrites,
  defaultAgentMode: state.defaultAgentMode,
  agentMode: state.agentMode,
  compaction: state.compaction,
  memoryEmbedding: state.memoryEmbedding,
})

export const writeTavernState = async (ctx: TavernContext, state: TavernState): Promise<void> => {
  await ctx.writer.write(statePath(ctx), encoder.encode(`${JSON.stringify(state)}\n`))
}

/**
 * Read-modify-write the settings file. The mutation runs again on the fresh
 * state on every attempt, so a retry never replays a change built on stale data.
 */
export const updateTavernState = async (
  ctx: TavernContext,
  mutate: (state: TavernState) => TavernState
): Promise<TavernState> => {
  let conflict: RevisionConflictError | null = null
  for (let attempt = 0; attempt < STATE_SAVE_ATTEMPTS; attempt += 1) {
    const { bytes, revision } = await readRevision(ctx.fs, statePath(ctx))
    const current = bytes === null ? defaultTavernState() : decodeTavernState(bytes)
    const next = mutate(current)
    try {
      await ctx.writer.writeConditional(
        statePath(ctx),
        encoder.encode(`${JSON.stringify(next)}\n`),
        revision
      )
      return next
    } catch (error) {
      if (!(error instanceof RevisionConflictError)) {
        throw error
      }
      conflict = error
    }
  }
  throw conflict ?? new Error('Could not save state.json')
}

/** Applies a validated patch; unknown or invalid fields are rejected before anything is written. */
export const patchTavernState = async (
  ctx: TavernContext,
  patch: TavernSettingsPatch
): Promise<TavernState> =>
  updateTavernState(ctx, (state) => {
    const activeWorlds = patch.activeWorlds === undefined ? state.activeWorlds : patch.activeWorlds
    return {
      ...state,
      userName: patch.userName === undefined ? state.userName : patch.userName.trim() || state.userName,
      scriptGlobals: state.scriptGlobals,
      scriptLocals: state.scriptLocals,
      globalScriptTrees: state.globalScriptTrees,
      persona: state.persona,
      activeCharacter: patch.activeCharacter ?? state.activeCharacter,
      activeWorld: activeWorlds[0] ?? '',
      activeWorlds,
      activePreset: patch.activePreset ?? state.activePreset,
      activePersona: patch.activePersona ?? state.activePersona,
      disabledAutoWorlds: patch.disabledAutoWorlds ?? state.disabledAutoWorlds,
      worldFollowsCharacter: patch.worldFollowsCharacter ?? state.worldFollowsCharacter,
      worldInfo: patch.worldInfo ?? state.worldInfo,
      quickReplies: state.quickReplies,
      quickRepliesEnabled: patch.quickRepliesEnabled ?? state.quickRepliesEnabled,
      characterFavorites: patch.characterFavorites ?? state.characterFavorites,
      defaultContextTokens:
        patch.defaultContextTokens ?? state.defaultContextTokens,
      defaultResponseTokens:
        patch.defaultResponseTokens ?? state.defaultResponseTokens,
      streamReplies: patch.streamReplies ?? state.streamReplies,
      cardScriptsAutoRun: patch.cardScriptsAutoRun ?? state.cardScriptsAutoRun,
      frontendExternalResources:
        patch.frontendExternalResources ?? state.frontendExternalResources,
      allowPresetTemplates: patch.allowPresetTemplates ?? state.allowPresetTemplates,
      allowMvuRuleScripts: patch.allowMvuRuleScripts ?? state.allowMvuRuleScripts,
      allowMessageFrontendWrites:
        patch.allowMessageFrontendWrites ?? state.allowMessageFrontendWrites,
      defaultAgentMode: patch.defaultAgentMode ?? state.defaultAgentMode,
      agentMode: patch.agentMode ?? state.agentMode,
      compaction: patch.compaction ?? state.compaction,
      memoryEmbedding: patch.memoryEmbedding ?? state.memoryEmbedding,
      regexScriptOwners: state.regexScriptOwners,
      regexScriptPresetOwners: state.regexScriptPresetOwners,
      regexOwnershipVersion: state.regexOwnershipVersion,
    }
  })
