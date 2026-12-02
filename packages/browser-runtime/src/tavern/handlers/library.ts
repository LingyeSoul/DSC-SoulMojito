/**
 * Library handlers: the first-frame bootstrap, characters, world info, presets,
 * personas, regex scripts, quick replies and workspace settings.
 */

import { detectPresetKind, parsePreset, serializeRegexScript } from '@dsh-soulmojito/format'
import { AGENT_HISTORY_ROUNDS_MAX, AGENT_TOOL_NAMES } from '@dsc/contracts'
import type { CharacterSummary, PresetView, TavernParams, WorldView } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import {
  array,
  boolean,
  bytes,
  decode,
  integer,
  jsonObject,
  literal,
  nonEmptyString,
  nullable,
  numberBetween,
  object,
  partial,
  raw,
  rawObject,
  record,
  string,
  union,
} from '../../protocol/decode.js'
import { renamePinnedWorld, renamePreset, replaceName } from '../asset-links.js'
import {
  characterAvatarRevision,
  characterCardInputSchema,
  createCharacterCard,
  createCharacterFromSt,
  deleteCharacterAsset,
  deleteCharacterCard,
  duplicateCharacterCard,
  importCharacterCard,
  patchCharacterScriptNode,
  readCharacterAvatar,
  readCharacterVariables,
  relinkCharacterWorlds,
  replaceCharacterFromSt,
  replaceCharacterScriptTrees,
  replaceCharacterVariables,
  restoreCharacterOriginal,
  setCharacterAvatar,
  updateCharacterCard,
} from '../characters.js'
import { freeNumberedName } from '../naming.js'
import { hasOriginalSnapshot, readOriginalSnapshot } from '../originals.js'
import {
  activatePersona,
  createPersona,
  deletePersona,
  importPersonaPng,
  listPersonas,
  personaSchema,
  readPersonaAvatar,
  setPersonaAvatar,
  updatePersona,
} from '../personas.js'
import { presetBodySchema, toPresetDetailView, toUpdatedPresetFile } from '../preset-format.js'
import { ensureDefaultPreset } from '../preset-setup.js'
import { listProviderModels, modelsUrlOf, openAiCompatibleEndpointSchema } from '../provider-probe.js'
import { trustedFetch } from '../../trustedFetch.js'
import { quickRepliesSaveSchema, readQuickReplySets, writeQuickReplySets } from '../quick-replies.js'
import { writeCharacterRegexScripts, writePresetRegexScripts } from '../regex-assets.js'
import {
  collectRegexScriptEntries,
  saveSourceRegexScripts,
  toRegexScriptIr,
  toRegexScriptView,
  embeddedRegexScriptsOf,
  exportGlobalRegexScripts,
  importEmbeddedRegexScripts,
  importGlobalRegexScripts,
  listGlobalRegexScriptEntries,
  regexScriptSchema,
  replaceGlobalRegexScripts,
} from '../regex.js'
import {
  assignWorldEntryUids,
  toValidatedWorldBook,
  toWorldDetailView,
  worldEntrySchema,
} from '../world-format.js'
import {
  deletePreset,
  deleteWorld,
  exportCharacter,
  exportPreset,
  exportWorld,
  findCharacterFile,
  importPreset,
  importWorld,
  listCharacterFiles,
  listChatIds,
  listGroups,
  listPresets,
  listWorlds,
  presetExists,
  readCharacter,
  readCharacterFile,
  readCharacterRaw,
  readPresetRaw,
  readWorld,
  rewriteAllChatMetadata,
  safeSegment,
  toPresetSummary,
  worldExists,
  writePresetRaw,
  writeWorld,
} from '../store.js'
import type { TavernContext } from '../store.js'
import { patchTavernState, readTavernState, toTavernSettings, updateTavernState } from '../state.js'
import { toCharacterSummary, toCharacterView, toGroupSummaryView, toPresetView, toWorldView } from '../views.js'
import { collectCardScripts, buildCardScriptDocument } from '../scripts.js'
import { readPresetScriptTrees, replacePresetScriptTrees } from '../script-assets.js'
import type { TavernHandlerTable } from './context.js'
import { readStorageInfo, requestPersistentStorage } from './context.js'

const MODEL_LIST_TIMEOUT_MS = 15_000

const nameSchema = object({ name: nonEmptyString })
const renameSchema = object({ name: nonEmptyString, next: nonEmptyString })
const avatarSetSchema = object({ name: nonEmptyString, bytes: nullable(bytes) })
const characterFromStSchema = object({
  name: nonEmptyString,
  character: rawObject,
  avatar: nullable(bytes),
})
const characterDeleteAssetSchema = object({
  name: nonEmptyString,
  deleteChats: boolean,
})
const characterVariablesReplaceSchema = object({
  name: nonEmptyString,
  variables: jsonObject,
})
const presetScriptsPutSchema = object({
  name: nonEmptyString,
  scriptTrees: array(rawObject),
})

const worldImportSchema: Decoder<TavernParams<'world.import'>> = object({
  name: nonEmptyString,
  json: rawObject,
})

const worldUpdateSchema: Decoder<TavernParams<'world.update'>> = object({
  name: nonEmptyString,
  entries: array(worldEntrySchema),
})

const presetImportSchema: Decoder<TavernParams<'preset.import'>> = object({
  name: nonEmptyString,
  json: rawObject,
})

const presetUpdateSchema: Decoder<TavernParams<'preset.update'>> = object({
  name: nonEmptyString,
  body: presetBodySchema,
})

const worldInfoSchema = object({
  scanDepth: numberBetween(0, 1000),
  budgetPercent: numberBetween(1, 100),
  budgetCap: integer(0, null),
  maxRecursionSteps: integer(0, 100),
  minActivations: integer(0, null),
  minActivationsDepthMax: integer(0, null),
  recursive: boolean,
  caseSensitive: boolean,
  matchWholeWords: boolean,
  useGroupScoring: boolean,
  includeNames: boolean,
})

const agentToolNameSchema = union(
  AGENT_TOOL_NAMES.map((name) => literal(name)),
  `one of ${AGENT_TOOL_NAMES.join(', ')}`
)

const agentModeSchema = object({
  maxToolCalls: integer(1, 64),
  historyRounds: integer(0, AGENT_HISTORY_ROUNDS_MAX),
  toolExecution: union([literal('sequential'), literal('parallel')], '"sequential" or "parallel"'),
  tools: array(agentToolNameSchema),
})

const compactionSchema = object({
  usageThresholdRatio: numberBetween(0.05, 1),
  keepRecent: integer(1, 500),
  maxTokens: integer(1, 8192),
})

const memoryEmbeddingSchema = object({
  enabled: boolean,
  model: string,
})

const regexSaveSourceSchema: Decoder<TavernParams<'regex.saveSource'>> = object({
  source: union([literal('character'), literal('preset')], '"character" or "preset"'),
  name: nonEmptyString,
  scripts: array(regexScriptSchema),
})

const settingsPatchSchema: Decoder<TavernParams<'settings.update'>> = object({
  patch: partial({
    userName: nonEmptyString,
    activeCharacter: string,
    activeWorlds: array(string),
    activePreset: string,
    activePersona: string,
    disabledAutoWorlds: array(string),
    worldFollowsCharacter: boolean,
    worldInfo: worldInfoSchema,
    quickRepliesEnabled: boolean,
    characterFavorites: array(string),
    defaultContextTokens: integer(256, null),
    defaultResponseTokens: integer(1, null),
    streamReplies: boolean,
    cardScriptsAutoRun: boolean,
    frontendExternalResources: boolean,
    allowPresetTemplates: boolean,
    allowMvuRuleScripts: boolean,
    allowMessageFrontendWrites: boolean,
    defaultAgentMode: boolean,
    agentMode: agentModeSchema,
    compaction: compactionSchema,
    memoryEmbedding: memoryEmbeddingSchema,
  }),
})

const characterSummaryOf = async (
  ctx: TavernContext,
  name: string,
  favorites: readonly string[]
): Promise<CharacterSummary> => {
  const file = await readCharacterFile(ctx, name)
  const chatCount = (await listChatIds(ctx, file.card.data.name)).length
  return toCharacterSummary(file.card, characterAvatarRevision(file), chatCount, favorites)
}

const characterSummariesOf = async (
  ctx: TavernContext,
  favorites: readonly string[]
): Promise<readonly CharacterSummary[]> => {
  const files = await listCharacterFiles(ctx)
  // A restored or hand-edited card can carry a name the store refuses as a
  // path segment. Skip that card instead of failing the whole workspace list.
  const usable = files.filter((file) => {
    try {
      safeSegment(file.card.data.name, 'character name')
      return true
    } catch {
      return false
    }
  })
  return Promise.all(
    usable.map(async (file) =>
      toCharacterSummary(file.card, characterAvatarRevision(file), (await listChatIds(ctx, file.card.data.name)).length, favorites)
    )
  )
}

const readCharacterView = async (ctx: TavernContext, name: string) => {
  const file = await readCharacterFile(ctx, name)
  const state = await readTavernState(ctx)
  return toCharacterView(file.card, file.fileName, characterAvatarRevision(file), {
    favorite: state.characterFavorites.includes(file.card.data.name),
    hasOriginal: await hasOriginalSnapshot(ctx, safeSegment(name, 'character name')),
  })
}

const enabledCountOf = async (ctx: TavernContext, name: string): Promise<number> =>
  (await readWorld(ctx, name)).entries.filter((entry) => entry.disable === false).length

const worldViewsOf = async (ctx: TavernContext): Promise<readonly WorldView[]> =>
  Promise.all(
    (await listWorlds(ctx)).map(async (summary) => toWorldView(summary, await enabledCountOf(ctx, summary.name)))
  )

const presetViewsOf = async (ctx: TavernContext): Promise<readonly PresetView[]> =>
  (await listPresets(ctx)).map((summary) => toPresetView(summary, summary.kind))

export const libraryHandlers: TavernHandlerTable = {
  bootstrap: async (ctx) => {
    await ensureDefaultPreset(ctx)
    // The persona listing may migrate the inline persona of an older build, so the settings are read after it.
    const personas = await listPersonas(ctx)
    const state = await readTavernState(ctx)
    const [characters, worlds, presets, groups, storage] = await Promise.all([
      characterSummariesOf(ctx, state.characterFavorites),
      worldViewsOf(ctx),
      presetViewsOf(ctx),
      listGroups(ctx),
      readStorageInfo(),
    ])
    return {
      settings: toTavernSettings(state),
      characters,
      worlds,
      presets,
      personas,
      groups: groups.map(toGroupSummaryView),
      storage,
    }
  },

  'character.list': async (ctx) => characterSummariesOf(ctx, (await readTavernState(ctx)).characterFavorites),
  'character.read': async (ctx, params) => {
    const { name } = decode(params, nameSchema, 'character.read.params')
    return readCharacterView(ctx, name)
  },
  'character.import': async (ctx, params, deps) => {
    const { bytes: input } = decode(params, object({ bytes }), 'character.import.params')
    const imported = await importCharacterCard(ctx, input, deps.logger)
    return readCharacterView(ctx, imported.name)
  },
  'character.create': async (ctx, params) => {
    const { card } = decode(params, object({ card: characterCardInputSchema }), 'character.create.params')
    return readCharacterView(ctx, await createCharacterCard(ctx, card))
  },
  'character.update': async (ctx, params) => {
    const { name, card } = decode(
      params,
      object({ name: nonEmptyString, card: characterCardInputSchema }),
      'character.update.params'
    )
    return readCharacterView(ctx, await updateCharacterCard(ctx, name, card))
  },
  'character.avatar': async (ctx, params) =>
    readCharacterAvatar(ctx, decode(params, nameSchema, 'character.avatar.params').name),
  'character.avatar.set': async (ctx, params) => {
    const { name, bytes: avatar } = decode(params, avatarSetSchema, 'character.avatar.set.params')
    return readCharacterView(ctx, await setCharacterAvatar(ctx, name, avatar))
  },
  'character.duplicate': async (ctx, params) =>
    readCharacterView(ctx, await duplicateCharacterCard(ctx, decode(params, nameSchema, 'character.duplicate.params').name)),
  'character.favorite': async (ctx, params) => {
    const { name, favorite } = decode(
      params,
      object({ name: nonEmptyString, favorite: boolean }),
      'character.favorite.params'
    )
    const { card } = await readCharacter(ctx, name)
    const state = await updateTavernState(ctx, (current) => {
      const marked = current.characterFavorites.includes(card.data.name)
      if (marked === favorite) {
        return current
      }
      return {
        ...current,
        characterFavorites: favorite
          ? [...current.characterFavorites, card.data.name]
          : current.characterFavorites.filter((entry) => entry !== card.data.name),
      }
    })
    return characterSummaryOf(ctx, name, state.characterFavorites)
  },
  'character.export': async (ctx, params) =>
    exportCharacter(ctx, decode(params, nameSchema, 'character.export.params').name),
  'character.raw': async (ctx, params) =>
    readCharacterRaw(ctx, decode(params, nameSchema, 'character.raw.params').name),
  'character.original': async (ctx, params) => {
    const { name } = decode(params, nameSchema, 'character.original.params')
    await readCharacter(ctx, name)
    return readOriginalSnapshot(ctx, name)
  },
  'character.restore': async (ctx, params) =>
    readCharacterView(ctx, await restoreCharacterOriginal(ctx, decode(params, nameSchema, 'character.restore.params').name)),
  'character.delete': async (ctx, params) => {
    await deleteCharacterCard(ctx, decode(params, nameSchema, 'character.delete.params').name, true)
    return null
  },
  'character.createFromSt': async (ctx, params, deps) => {
    const { name, character, avatar } = decode(
      params,
      characterFromStSchema,
      'character.createFromSt.params'
    )
    return { created: await createCharacterFromSt(ctx, name, character, avatar, deps.logger) }
  },
  'character.replaceFromSt': async (ctx, params, deps) => {
    const { name, character, avatar } = decode(
      params,
      characterFromStSchema,
      'character.replaceFromSt.params'
    )
    return readCharacterView(ctx, await replaceCharacterFromSt(ctx, name, character, avatar, deps.logger))
  },
  'character.deleteAsset': async (ctx, params) => {
    const { name, deleteChats } = decode(
      params,
      characterDeleteAssetSchema,
      'character.deleteAsset.params'
    )
    return { deleted: await deleteCharacterAsset(ctx, name, deleteChats) }
  },
  'character.variables': async (ctx, params) => {
    const { name } = decode(params, nameSchema, 'character.variables.params')
    return { variables: await readCharacterVariables(ctx, name) }
  },
  'character.variables.replace': async (ctx, params) => {
    const { name, variables } = decode(
      params,
      characterVariablesReplaceSchema,
      'character.variables.replace.params'
    )
    return { variables: await replaceCharacterVariables(ctx, name, variables) }
  },
  'character.scripts': async (ctx, params) => {
    const { name } = decode(params, nameSchema, 'character.scripts.params')
    const { card } = await readCharacter(ctx, name)
    return collectCardScripts(card, true)
  },
  'character.scripts.put': async (ctx, params) => {
    const { name, scripts } = decode(
      params,
      object({ name: nonEmptyString, scripts: array(rawObject) }),
      'character.scripts.put.params'
    )
    return { scripts: await replaceCharacterScriptTrees(ctx, name, scripts) }
  },
  'character.scripts.patch': async (ctx, params) => {
    const { name, scriptId, patch } = decode(
      params,
      object({ name: nonEmptyString, scriptId: nonEmptyString, patch: rawObject }),
      'character.scripts.patch.params'
    )
    return { scripts: await patchCharacterScriptNode(ctx, name, scriptId, patch) }
  },
  'character.scriptDocument': async (ctx, params) => {
    const { name, scriptId, token, storageSeed } = decode(
      params,
      object({
        name: nonEmptyString,
        scriptId: nonEmptyString,
        token: nonEmptyString,
        storageSeed: record(string),
      }),
      'character.scriptDocument.params'
    )
    const { card } = await readCharacter(ctx, name)
    const script = collectCardScripts(card, true).scripts.find((entry) => entry.id === scriptId)
    if (script === undefined) {
      throw new Error(`Character script not found: ${scriptId}`)
    }
    return { html: buildCardScriptDocument(script, token, storageSeed) }
  },

  'world.list': async (ctx) => worldViewsOf(ctx),
  'world.create': async (ctx, params) => {
    const { name } = decode(params, nameSchema, 'world.create.params')
    if (await worldExists(ctx, name)) {
      throw new Error(`World "${name}" already exists`)
    }
    await writeWorld(ctx, { name: safeSegment(name, 'world name'), entries: [] })
    return toWorldDetailView(await readWorld(ctx, name))
  },
  'world.import': async (ctx, params) => {
    const { name, json } = decode(params, worldImportSchema, 'world.import.params')
    await importWorld(ctx, name, json)
    return toWorldDetailView(await readWorld(ctx, name))
  },
  'world.read': async (ctx, params) =>
    toWorldDetailView(await readWorld(ctx, decode(params, nameSchema, 'world.read.params').name)),
  'world.update': async (ctx, params) => {
    const { name, entries } = decode(params, worldUpdateSchema, 'world.update.params')
    const current = await readWorld(ctx, name)
    const book = toValidatedWorldBook(name, {
      name,
      entries: assignWorldEntryUids(entries, current.entries),
      extra: current.extra ?? {},
    })
    await writeWorld(ctx, book)
    return toWorldDetailView(book)
  },
  'world.rename': async (ctx, params) => {
    const { name, next } = decode(params, renameSchema, 'world.rename.params')
    const source = safeSegment(name, 'world name')
    const target = safeSegment(next, 'world name')
    const world = await readWorld(ctx, name)
    if (target !== source) {
      if (await worldExists(ctx, target)) {
        throw new Error(`Cannot rename world "${name}" to "${next}": a world named "${next}" already exists`)
      }
      await writeWorld(ctx, { ...world, name: target })
      await deleteWorld(ctx, source)
      await relinkCharacterWorlds(ctx, source, target)
      // A stored reference may hold the name as it was typed or as it is stored, so both spellings follow.
      const follows = (names: readonly string[]): readonly string[] =>
        replaceName(names, source, target) ?? replaceName(names, name, target) ?? names
      await updateTavernState(ctx, (state) => ({
        ...state,
        activeWorlds: follows(state.activeWorlds),
        disabledAutoWorlds: follows(state.disabledAutoWorlds),
        activeWorld: state.activeWorld === source || state.activeWorld === name ? target : state.activeWorld,
      }))
      await rewriteAllChatMetadata(
        ctx,
        (metadata) => renamePinnedWorld(metadata, source, target) ?? renamePinnedWorld(metadata, name, target)
      )
    }
    return toWorldView(
      { name: target, fileName: `${target}.json`, entryCount: world.entries.length },
      world.entries.filter((entry) => entry.disable === false).length
    )
  },
  'world.delete': async (ctx, params) => {
    const { name } = decode(params, nameSchema, 'world.delete.params')
    const world = safeSegment(name, 'world name')
    await deleteWorld(ctx, world)
    await updateTavernState(ctx, (state) => ({
      ...state,
      activeWorlds: state.activeWorlds.filter((entry) => entry !== world),
      disabledAutoWorlds: state.disabledAutoWorlds.filter((entry) => entry !== world),
      activeWorld: state.activeWorld === world ? '' : state.activeWorld,
    }))
    return null
  },
  'world.export': async (ctx, params) =>
    exportWorld(ctx, decode(params, nameSchema, 'world.export.params').name),

  'preset.list': async (ctx) => presetViewsOf(ctx),
  'preset.import': async (ctx, params, deps) => {
    const { name, json } = decode(params, presetImportSchema, 'preset.import.params')
    const summary = await importPreset(ctx, name, json)
    const stored = await readPresetRaw(ctx, summary.name)
    // ST preset-scoped regex ships in `extensions.regex_scripts`; materialize it
    // with a preset owner so it follows `activePreset` instead of leaking globally.
    await importEmbeddedRegexScripts(
      ctx,
      { kind: 'preset', name: summary.name },
      embeddedRegexScriptsOf(stored['extensions']),
      (message) => {
        deps.logger.warn('preset.import.regexScriptSkipped', {
          preset: summary.name,
          message,
        })
      }
    )
    return toPresetView(summary, summary.kind)
  },
  'preset.read': async (ctx, params) => {
    const { name } = decode(params, nameSchema, 'preset.read.params')
    return toPresetDetailView(name, await readPresetRaw(ctx, name))
  },
  'preset.update': async (ctx, params) => {
    const { name, body } = decode(params, presetUpdateSchema, 'preset.update.params')
    const stored = await readPresetRaw(ctx, name)
    const kind = detectPresetKind(stored)
    if (kind !== 'chat-completion') {
      throw new Error(`Preset "${name}" is a "${kind}" preset; only chat-completion presets can be edited`)
    }
    const file = toUpdatedPresetFile(stored, body)
    parsePreset(file)
    await writePresetRaw(ctx, name, file)
    return toPresetDetailView(name, file)
  },
  'preset.rename': async (ctx, params) => {
    const { name, next } = decode(params, renameSchema, 'preset.rename.params')
    const source = safeSegment(name, 'preset name')
    const target = safeSegment(next, 'preset name')
    const raw = await readPresetRaw(ctx, name)
    if (target !== source) {
      if (await presetExists(ctx, target)) {
        throw new Error(`Cannot rename preset "${name}" to "${next}": a preset named "${next}" already exists`)
      }
      await writePresetRaw(ctx, target, raw)
      await deletePreset(ctx, source)
      await updateTavernState(ctx, (state) => ({
        ...state,
        activePreset: state.activePreset === name || state.activePreset === source ? target : state.activePreset,
        regexScriptPresetOwners: Object.fromEntries(
          Object.entries(state.regexScriptPresetOwners).map(([id, owner]) => [
            id,
            owner === name || owner === source ? target : owner,
          ])
        ),
      }))
      await rewriteAllChatMetadata(ctx, (metadata) => renamePreset(metadata, name, target))
    }
    return toPresetView(toPresetSummary(target, raw), detectPresetKind(raw))
  },
  'preset.duplicate': async (ctx, params, deps) => {
    const { name } = decode(params, nameSchema, 'preset.duplicate.params')
    const raw = await readPresetRaw(ctx, name)
    const taken = new Set((await listPresets(ctx)).map((summary) => summary.name))
    const copyName = freeNumberedName(`${name} copy`, (candidate) => taken.has(safeSegment(candidate, 'preset name')))
    const summary = await importPreset(ctx, copyName, raw)
    const stored = await readPresetRaw(ctx, summary.name)
    await importEmbeddedRegexScripts(
      ctx,
      { kind: 'preset', name: summary.name },
      embeddedRegexScriptsOf(stored['extensions']),
      (message) => {
        deps.logger.warn('preset.duplicate.regexScriptSkipped', {
          preset: summary.name,
          message,
        })
      }
    )
    return toPresetView(summary, summary.kind)
  },
  'preset.delete': async (ctx, params) => {
    const { name } = decode(params, nameSchema, 'preset.delete.params')
    const preset = safeSegment(name, 'preset name')
    await deletePreset(ctx, preset)
    await updateTavernState(ctx, (state) => ({
      ...state,
      activePreset: state.activePreset === name || state.activePreset === preset ? '' : state.activePreset,
    }))
    return null
  },
  'preset.export': async (ctx, params) =>
    exportPreset(ctx, decode(params, nameSchema, 'preset.export.params').name),
  'preset.scripts': async (ctx, params) => {
    const { name } = decode(params, nameSchema, 'preset.scripts.params')
    return { scriptTrees: await readPresetScriptTrees(ctx, name) }
  },
  'preset.scripts.put': async (ctx, params) => {
    const { name, scriptTrees } = decode(params, presetScriptsPutSchema, 'preset.scripts.put.params')
    return { scriptTrees: await replacePresetScriptTrees(ctx, name, scriptTrees) }
  },

  'persona.list': async (ctx) => listPersonas(ctx),
  'persona.create': async (ctx, params) =>
    createPersona(ctx, decode(params, object({ input: personaSchema }), 'persona.create.params').input),
  'persona.update': async (ctx, params) => {
    const { name, input } = decode(
      params,
      object({ name: nonEmptyString, input: personaSchema }),
      'persona.update.params'
    )
    return updatePersona(ctx, name, input)
  },
  'persona.delete': async (ctx, params) => {
    await deletePersona(ctx, decode(params, nameSchema, 'persona.delete.params').name)
    return null
  },
  'persona.activate': async (ctx, params) => {
    const { name } = decode(params, object({ name: nullable(string) }), 'persona.activate.params')
    await activatePersona(ctx, name)
    return null
  },
  'persona.avatar': async (ctx, params) =>
    readPersonaAvatar(ctx, decode(params, nameSchema, 'persona.avatar.params').name),
  'persona.avatar.set': async (ctx, params) => {
    const { name, bytes: avatar } = decode(params, avatarSetSchema, 'persona.avatar.set.params')
    return setPersonaAvatar(ctx, name, avatar)
  },
  'persona.import': async (ctx, params) =>
    importPersonaPng(ctx, decode(params, object({ bytes }), 'persona.import.params').bytes),

  'regex.list': async (ctx, params, deps) => {
    const { character } = decode(
      params,
      object({ character: nullable(nonEmptyString) }),
      'regex.list.params'
    )
    const state = await readTavernState(ctx)
    // The library asks with `character: null` and needs every stored script;
    // generation and chat panels ask with a character and get only the set in effect.
    if (character === null) {
      return listGlobalRegexScriptEntries(ctx, state.activeCharacter, state.activePreset)
    }
    return collectRegexScriptEntries(ctx, character, state.activePreset, (message) =>
      deps.logger.warn('regex.embeddedInvalid', { message })
    )
  },
  'regex.save': async (ctx, params) =>
    replaceGlobalRegexScripts(
      ctx,
      decode(params, object({ scripts: array(regexScriptSchema) }), 'regex.save.params').scripts
    ),
  'regex.saveSource': async (ctx, params) => {
    const input = decode(params, regexSaveSourceSchema, 'regex.saveSource.params')
    const scripts = input.scripts.map((script, index) => toRegexScriptIr(script, index))
    const saved = await saveSourceRegexScripts(ctx, { kind: input.source, name: input.name }, scripts)
    const serialized = saved.map(serializeRegexScript)
    if (input.source === 'character') {
      await writeCharacterRegexScripts(ctx, input.name, serialized)
    } else {
      await writePresetRegexScripts(ctx, input.name, serialized)
    }
    return saved.map(toRegexScriptView)
  },
  'regex.import': async (ctx, params) =>
    importGlobalRegexScripts(ctx, decode(params, object({ input: raw }), 'regex.import.params').input),
  'regex.export': async (ctx) => exportGlobalRegexScripts(ctx),

  'quickReplies.list': async (ctx) => readQuickReplySets(ctx),
  'quickReplies.save': async (ctx, params) =>
    writeQuickReplySets(ctx, decode(params, quickRepliesSaveSchema, 'quickReplies.save.params').sets),

  'settings.read': async (ctx) => toTavernSettings(await readTavernState(ctx)),
  'settings.update': async (ctx, params) => {
    const { patch } = decode(params, settingsPatchSchema, 'settings.update.params')
    if (patch.memoryEmbedding?.enabled === true && patch.memoryEmbedding.model.trim() === '') {
      throw new Error('settings.update: memoryEmbedding.model must be set before embeddings are enabled')
    }
    const state = await readTavernState(ctx)
    // Leaving a card must not leave its linked world in the manual selection:
    // the link follows the card, not the workspace. An explicit activeWorlds
    // patch still wins because the caller is editing that list itself.
    let next = patch
    if (
      patch.activeCharacter !== undefined &&
      patch.activeCharacter !== state.activeCharacter &&
      patch.activeWorlds === undefined &&
      state.worldFollowsCharacter &&
      state.activeCharacter !== '' &&
      state.activeWorlds.length > 0
    ) {
      const previous = await findCharacterFile(ctx, state.activeCharacter)
      const linked = previous?.card.data.extensions['world']
      const linkedName = typeof linked === 'string' ? linked.trim() : ''
      if (linkedName !== '' && state.activeWorlds.includes(linkedName)) {
        next = {
          ...patch,
          activeWorlds: state.activeWorlds.filter((entry) => entry !== linkedName),
        }
      }
    }
    return toTavernSettings(await patchTavernState(ctx, next))
  },
  'storage.info': async () => readStorageInfo(),
  'storage.persist': async () => requestPersistentStorage(),
  'provider.models': async (_ctx, params, deps) => {
    const { endpoint } = decode(
      params,
      object({ endpoint: openAiCompatibleEndpointSchema }),
      'provider.models.params'
    )
    const url = modelsUrlOf(endpoint.baseUrl)
    try {
      const models = await listProviderModels({
        endpoint,
        fetchImpl: trustedFetch,
        timeoutMs: MODEL_LIST_TIMEOUT_MS,
      })
      deps.logger.info('provider.models', { url, count: models.length })
      return { models }
    } catch (error) {
      deps.logger.warn('provider.models.failed', {
        url,
        message: error instanceof Error ? error.message : String(error),
      })
      throw error
    }
  },
}
