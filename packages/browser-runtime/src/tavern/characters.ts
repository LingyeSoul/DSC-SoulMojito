/**
 * Character card management on top of the file store: import with its side
 * effects (embedded world info, embedded regex scripts, the original snapshot),
 * edits and copies that keep the container, renames that move the chats,
 * avatars, restore and deletion.
 */

import { isRecord } from '@dsc/contracts'
import type { AvatarBytes, CharacterCardInput, ScriptVariableTree } from '@dsc/contracts'
import type { CardDataIR, CharacterCardIR } from '@dsh-soulmojito/format'
import {
  decodeCharacterCard,
  decodeCharx,
  decodeCharxAsset,
  encodeCharacterCardJson,
  encodeCharacterCardPng,
  encodeCharx,
  isPng,
  parseCharacterBook,
} from '@dsh-soulmojito/format'
import { hashBytes } from '../fs/atomic.js'
import type { Decoder } from '../protocol/decode.js'
import { array, boolean, nonEmptyString, object, string } from '../protocol/decode.js'
import type { HostLogger } from './host-context.js'
import { freeNumberedName } from './naming.js'
import { deleteOriginalSnapshot, moveOriginalSnapshot, readOriginalSnapshot, saveOriginalSnapshot } from './originals.js'
import {
  importEmbeddedRegexScripts,
  removeRegexScriptsOwnedBy,
} from './regex.js'
import { readTavernState, updateTavernState } from './state.js'
import {
  CHARACTER_CONTAINERS,
  chatDirectoryPath,
  decodeCharacterSource,
  ensureDir,
  findCharacterFile,
  jsonBytes,
  listCharacterStems,
  listChatFiles,
  readCharacterFile,
  removeCharacterFiles,
  removeDirectory,
  safeSegment,
  worldExists,
  writeCharacterFile,
  writeWorld,
} from './store.js'
import type { CharacterContainer, CharacterFile, TavernContext } from './store.js'

type EditableData = Pick<
  CardDataIR,
  | 'name'
  | 'description'
  | 'personality'
  | 'scenario'
  | 'firstMes'
  | 'mesExample'
  | 'creatorNotes'
  | 'systemPrompt'
  | 'postHistoryInstructions'
  | 'alternateGreetings'
  | 'tags'
  | 'creator'
  | 'characterVersion'
>

/** The editable card fields; every declared field is required. */
export const characterCardInputSchema: Decoder<CharacterCardInput> = object({
  name: nonEmptyString,
  description: string,
  personality: string,
  scenario: string,
  firstMes: string,
  alternateGreetings: array(string),
  mesExample: string,
  creatorNotes: string,
  systemPrompt: string,
  postHistoryInstructions: string,
  tags: array(string),
  creator: string,
  characterVersion: string,
  nickname: string,
})

const editableDataOf = (input: CharacterCardInput): EditableData => ({
  name: input.name,
  description: input.description,
  personality: input.personality,
  scenario: input.scenario,
  firstMes: input.firstMes,
  mesExample: input.mesExample,
  creatorNotes: input.creatorNotes,
  systemPrompt: input.systemPrompt,
  postHistoryInstructions: input.postHistoryInstructions,
  alternateGreetings: [...input.alternateGreetings],
  tags: [...input.tags],
  creator: input.creator,
  characterVersion: input.characterVersion,
})

/** Re-reads a card through its canonical JSON form, so only a card that parses back is ever stored. */
export const validateCard = (card: CharacterCardIR): CharacterCardIR =>
  decodeCharacterCard(encodeCharacterCardJson(card))

/** Shallow-merges the editable fields into the stored data; every unknown field and the `raw` bag are kept. */
export const mergeCardInput = (current: CharacterCardIR, input: CharacterCardInput): CharacterCardIR => ({
  ...current,
  data: {
    ...current.data,
    ...editableDataOf(input),
    // An empty nickname means "no nickname": it only clears a nickname the card already has.
    ...(input.nickname === '' && current.data.nickname === undefined ? {} : { nickname: input.nickname }),
  },
})

/** The same card under a new name; the top-level V1 `name` mirror follows when the card carries one. */
export const renameCard = (card: CharacterCardIR, name: string): CharacterCardIR => ({
  ...card,
  data: { ...card.data, name },
  raw: Object.hasOwn(card.raw, 'name') ? { ...card.raw, name } : card.raw,
})

/** Every asset of a stored CHARX container, read through the vendored decoder. */
const charxAssetsOf = (bytes: Uint8Array): Array<{ path: string; data: Uint8Array }> =>
  decodeCharx(bytes).assetPaths.map((path) => ({ path, data: decodeCharxAsset(bytes, path) }))

/** Writes `card` into the container `containerBytes` currently holds, keeping its image or assets. */
export const encodeCharacterContainer = (
  card: CharacterCardIR,
  container: CharacterContainer,
  containerBytes: Uint8Array
): Uint8Array => {
  if (container === 'png') {
    return encodeCharacterCardPng(card, containerBytes)
  }
  if (container === 'charx') {
    return encodeCharx(card, charxAssetsOf(containerBytes))
  }
  return jsonBytes(encodeCharacterCardJson(card))
}

/* ------------------------------- import ------------------------------- */

const withWorldLink = (card: CharacterCardIR, worldName: string): CharacterCardIR => ({
  ...card,
  data: { ...card.data, extensions: { ...card.data.extensions, world: worldName } },
})

/** Points every card that links the world `from` at `to` instead, re-encoding each container. */
export const relinkCharacterWorlds = async (
  ctx: TavernContext,
  from: string,
  to: string
): Promise<readonly string[]> => {
  const relinked: string[] = []
  for (const stem of await listCharacterStems(ctx)) {
    const file = await readCharacterFile(ctx, stem)
    const link = file.card.data.extensions['world']
    if (typeof link !== 'string' || link.trim() !== from) {
      continue
    }
    const card = withWorldLink(file.card, to)
    await writeCharacterFile(
      ctx,
      stem,
      file.container,
      encodeCharacterContainer(card, file.container, file.bytes)
    )
    relinked.push(file.card.data.name)
  }
  return relinked
}

/**
 * Materializes the card's embedded character book into `worlds/`. The book is
 * named after an existing `extensions.world` link, else after its own name,
 * else after the character. A world file of that name is never overwritten;
 * the link is written back whenever the card had none.
 */
const materializeEmbeddedBook = async (
  ctx: TavernContext,
  card: CharacterCardIR,
  logger: HostLogger
): Promise<{ readonly card: CharacterCardIR; readonly worldName: string | null }> => {
  const book = card.data.characterBook
  if (book === undefined) {
    return { card, worldName: null }
  }
  const rawLink = card.data.extensions['world']
  const link = typeof rawLink === 'string' ? rawLink.trim() : ''
  const ownName = typeof book.name === 'string' ? book.name.trim() : ''
  const worldName = safeSegment(link !== '' ? link : ownName !== '' ? ownName : card.data.name, 'world name')
  const exists = await worldExists(ctx, worldName)
  await writeWorld(ctx, { ...parseCharacterBook(book), name: worldName })
  logger.info(exists ? 'character.import.embeddedWorldReplaced' : 'character.import.embeddedWorldCreated', {
    character: card.data.name,
    world: worldName,
  })
  return { card: link === '' ? withWorldLink(card, worldName) : card, worldName }
}

/**
 * Materializes the card's embedded regex scripts into the global table with a
 * character owner, so they apply only in this card's chats. Invalid entries are
 * reported and skipped; they never fail the card import.
 */
const materializeEmbeddedRegex = async (
  ctx: TavernContext,
  card: CharacterCardIR,
  logger: HostLogger
): Promise<number> => {
  const embedded = card.data.extensions['regex_scripts']
  if (embedded === undefined || embedded === null) {
    return 0
  }
  return importEmbeddedRegexScripts(
    ctx,
    { kind: 'character', name: card.data.name },
    embedded,
    (message) => {
      logger.warn('character.import.regexScriptSkipped', {
        character: card.data.name,
        message,
      })
    }
  )
}

export interface CharacterImport {
  readonly name: string
  readonly fileName: string
  /** The world the embedded character book was materialized as; null when the card has none. */
  readonly worldName: string | null
}

/**
 * Imports a card as PNG, CHARX or JSON. Its embedded world info and regex
 * scripts are materialized, the write-once original snapshot is saved, and the
 * first character of a workspace becomes the active one.
 */
export const importCharacterCard = async (
  ctx: TavernContext,
  input: Uint8Array | Record<string, unknown>,
  logger: HostLogger
): Promise<CharacterImport> => {
  const source = decodeCharacterSource(input)
  const name = safeSegment(source.card.data.name, 'character name')
  const book = await materializeEmbeddedBook(ctx, source.card, logger)
  await materializeEmbeddedRegex(ctx, book.card, logger)
  const bytes =
    book.card === source.card
      ? source.bytes
      : encodeCharacterContainer(book.card, source.container, source.bytes)
  const fileName = await writeCharacterFile(ctx, name, source.container, bytes)
  await saveOriginalSnapshot(ctx, name, book.card)
  if ((await readTavernState(ctx)).activeCharacter === '') {
    await updateTavernState(ctx, (current) =>
      current.activeCharacter === '' ? { ...current, activeCharacter: book.card.data.name } : current
    )
  }
  return { name: book.card.data.name, fileName, worldName: book.worldName }
}

/* --------------------------- create and edit --------------------------- */

const newCard = (input: CharacterCardInput): CharacterCardIR => ({
  spec: 'chara_card_v2',
  specVersion: '2.0',
  data: { ...editableDataOf(input), extensions: {}, ...(input.nickname === '' ? {} : { nickname: input.nickname }) },
  raw: {},
})

/** Creates a card stored as JSON; the name must be free. Returns the card's name. */
export const createCharacterCard = async (ctx: TavernContext, input: CharacterCardInput): Promise<string> => {
  const name = safeSegment(input.name, 'character name')
  if ((await findCharacterFile(ctx, name)) !== null) {
    throw new Error(`Character "${input.name}" already exists`)
  }
  const card = validateCard(newCard(input))
  await writeCharacterFile(ctx, name, 'json', jsonBytes(encodeCharacterCardJson(card)))
  return card.data.name
}

/**
 * The chat files of a character must all fit under `to`; an existing file of
 * the same name is an error, raised before anything is written.
 */
const assertChatMoveFree = async (ctx: TavernContext, from: string, to: string): Promise<void> => {
  const files = await listChatFiles(ctx, from)
  const existing = new Set(await listChatFiles(ctx, to))
  const clash = files.find((fileName) => existing.has(fileName))
  if (clash !== undefined) {
    throw new Error(`Cannot move the chats of "${from}" to "${to}": a chat named "${clash}" already exists there`)
  }
}

/** Moves every chat file of a character: copied first, the source removed only after every copy succeeded. */
const moveChatDirectory = async (ctx: TavernContext, from: string, to: string): Promise<void> => {
  const source = chatDirectoryPath(ctx, from)
  const files = await listChatFiles(ctx, from)
  if (files.length > 0) {
    const target = chatDirectoryPath(ctx, to)
    await ensureDir(ctx.fs, target)
    for (const fileName of files) {
      const bytes = await ctx.fs.readFile(`${source}/${fileName}`)
      await ctx.writer.write(`${target}/${fileName}`, bytes)
    }
  }
  await removeDirectory(ctx.fs, source)
}

/** After a rename the workspace keeps pointing at the card under its new name. */
const renameStateReferences = async (
  ctx: TavernContext,
  previous: readonly string[],
  next: string
): Promise<void> => {
  await updateTavernState(ctx, (state) => {
    const isPrevious = (value: string): boolean => previous.includes(value)
    return {
      ...state,
      activeCharacter: isPrevious(state.activeCharacter) ? next : state.activeCharacter,
      characterFavorites: state.characterFavorites.map((entry) => (isPrevious(entry) ? next : entry)),
      regexScriptOwners: Object.fromEntries(
        Object.entries(state.regexScriptOwners).map(([id, owner]) => [id, isPrevious(owner) ? next : owner])
      ),
    }
  })
}

/**
 * Stores `card` over the card stored as `name`, in that card's container. A
 * different name renames the card: the target must be free, and the chats and
 * the original snapshot move with it. Returns the card's name.
 */
const storeCardOver = async (ctx: TavernContext, name: string, card: CharacterCardIR): Promise<string> => {
  const current = await readCharacterFile(ctx, name)
  const currentName = safeSegment(name, 'character name')
  const nextName = safeSegment(card.data.name, 'character name')
  const renamed = nextName !== currentName
  if (renamed) {
    if ((await findCharacterFile(ctx, nextName)) !== null) {
      throw new Error(
        `Cannot rename character "${current.card.data.name}" to "${card.data.name}": a character named "${card.data.name}" already exists`
      )
    }
    await assertChatMoveFree(ctx, currentName, nextName)
  }
  const bytes = encodeCharacterContainer(card, current.container, current.bytes)
  await writeCharacterFile(ctx, nextName, current.container, bytes)
  if (!renamed) {
    return card.data.name
  }
  await removeCharacterFiles(ctx, currentName, CHARACTER_CONTAINERS)
  await moveChatDirectory(ctx, currentName, nextName)
  await moveOriginalSnapshot(ctx, currentName, nextName)
  await renameStateReferences(ctx, [currentName, current.card.data.name], card.data.name)
  return card.data.name
}

/** Replaces the whole card, preserving its original container; returns the stored name. */
export const replaceCharacterCard = async (
  ctx: TavernContext,
  name: string,
  card: CharacterCardIR
): Promise<string> => storeCardOver(ctx, name, card)

/** Saves the editable fields over the stored card and returns its (possibly new) name. */
export const updateCharacterCard = async (
  ctx: TavernContext,
  name: string,
  input: CharacterCardInput
): Promise<string> => {
  if (input.name.trim() === '') {
    throw new Error('Character name cannot be empty')
  }
  const current = await readCharacterFile(ctx, name)
  return storeCardOver(ctx, name, validateCard(mergeCardInput(current.card, input)))
}

/** The JSR script tree stored in `data.extensions.tavern_helper.scripts`; missing means empty. */
const scriptTreesOfCard = (card: CharacterCardIR): unknown[] => {
  const helper = card.data.extensions['tavern_helper']
  if (!isRecord(helper) || !Array.isArray(helper['scripts'])) {
    return []
  }
  return structuredClone(helper['scripts'])
}

/** The card with one `tavern_helper` field replaced, keeping every other card field. */
const withTavernHelperField = (card: CharacterCardIR, field: string, value: unknown): CharacterCardIR => {
  const raw = structuredClone(encodeCharacterCardJson(card)) as Record<string, unknown>
  const data: Record<string, unknown> = isRecord(raw['data']) ? { ...raw['data'] } : {}
  const extensions: Record<string, unknown> = isRecord(data['extensions']) ? { ...data['extensions'] } : {}
  const helper = isRecord(extensions['tavern_helper']) ? extensions['tavern_helper'] : {}
  extensions['tavern_helper'] = { ...helper, [field]: structuredClone(value) }
  data['extensions'] = extensions
  raw['data'] = data
  return validateCard(decodeCharacterCard(raw))
}

/** The card with its JSR script tree replaced, keeping every other card field. */
const withScriptTrees = (card: CharacterCardIR, scripts: readonly unknown[]): CharacterCardIR =>
  withTavernHelperField(card, 'scripts', scripts)

/** The JSR character variables stored in `data.extensions.tavern_helper.variables`. */
export const characterVariablesOfCard = (card: CharacterCardIR): ScriptVariableTree => {
  const helper = card.data.extensions['tavern_helper']
  if (!isRecord(helper) || !isRecord(helper['variables'])) {
    return {}
  }
  return structuredClone(helper['variables']) as ScriptVariableTree
}

/** Reads the JSR character variables of one card. */
export const readCharacterVariables = async (
  ctx: TavernContext,
  name: string
): Promise<ScriptVariableTree> => characterVariablesOfCard((await readCharacterFile(ctx, name)).card)

/** Replaces the JSR character variables, keeping the container and every other extension. */
export const replaceCharacterVariables = async (
  ctx: TavernContext,
  name: string,
  variables: ScriptVariableTree
): Promise<ScriptVariableTree> => {
  const current = await readCharacterFile(ctx, name)
  await storeCardOver(ctx, name, withTavernHelperField(current.card, 'variables', variables))
  return variables
}

const FORBIDDEN_SCRIPT_KEYS: Readonly<Record<string, true>> = {
  ['__proto__']: true,
  prototype: true,
  constructor: true,
} as const

/** Merge a patch into the node with `scriptId`; folders are searched recursively. */
const patchScriptNode = (
  nodes: readonly unknown[],
  scriptId: string,
  patch: Readonly<Record<string, unknown>>
): { readonly nodes: unknown[]; readonly found: boolean } => {
  const next = structuredClone(nodes) as unknown[]
  const walk = (list: unknown[]): boolean => {
    for (const entry of list) {
      if (!isRecord(entry)) {
        continue
      }
      if (entry['type'] === 'folder' && Array.isArray(entry['scripts'])) {
        if (walk(entry['scripts'] as unknown[])) {
          return true
        }
        continue
      }
      if (entry['id'] === scriptId) {
        Object.assign(entry, structuredClone(patch))
        return true
      }
    }
    return false
  }
  return { nodes: next, found: walk(next) }
}

/**
 * Replaces the card's JSR script tree. The card keeps its container (PNG /
 * CHARX / JSON), avatar and every other extension.
 */
export const replaceCharacterScriptTrees = async (
  ctx: TavernContext,
  name: string,
  scripts: readonly Readonly<Record<string, unknown>>[]
): Promise<readonly Readonly<Record<string, unknown>>[]> => {
  const current = await readCharacterFile(ctx, name)
  const next = structuredClone(scripts) as unknown[]
  await storeCardOver(ctx, name, withScriptTrees(current.card, next))
  return scripts
}

/**
 * Shallow-merges a patch into one script node (`getScriptInfo` /
 * `replaceScriptInfo` and GM button edits). An unknown id is an explicit error,
 * so a stale panel cannot silently write nowhere.
 */
export const patchCharacterScriptNode = async (
  ctx: TavernContext,
  name: string,
  scriptId: string,
  patch: Readonly<Record<string, unknown>>
): Promise<readonly Readonly<Record<string, unknown>>[]> => {
  for (const key of Object.keys(patch)) {
    if (FORBIDDEN_SCRIPT_KEYS[key] === true) {
      throw new Error(`script patch key "${key}" is forbidden`)
    }
  }
  const current = await readCharacterFile(ctx, name)
  const result = patchScriptNode(scriptTreesOfCard(current.card), scriptId, patch)
  if (!result.found) {
    throw new Error(`character "${name}" has no script with id "${scriptId}"`)
  }
  await storeCardOver(ctx, name, withScriptTrees(current.card, result.nodes))
  return result.nodes as readonly Readonly<Record<string, unknown>>[]
}

/** A JSR character reference ending in `.png` names the same card without the suffix. */
export const stCharacterName = (name: string): string => {
  const trimmed = name.trim()
  return trimmed.endsWith('.png') ? trimmed.slice(0, -'.png'.length) : trimmed
}

const stringField = (value: unknown): string | undefined => (typeof value === 'string' ? value : undefined)

const FORBIDDEN_EXTENSION_KEYS: Readonly<Record<string, true>> = {
  ['__proto__']: true,
  prototype: true,
  constructor: true,
} as const

const stringArrayField = (
  source: Readonly<Record<string, unknown>>,
  field: string
): string[] | undefined => {
  const value = source[field]
  if (value === undefined) {
    return undefined
  }
  if (!Array.isArray(value) || value.some((entry) => typeof entry !== 'string')) {
    throw new Error(`character.${field} must be an array of strings`)
  }
  return [...value]
}

/**
 * Applies the JSR/TavernHelper `Character` fields that are present to a raw V2
 * `data` object. Absent fields are left untouched, so replace is a true patch.
 */
const applyStCharacter = (data: Record<string, unknown>, st: Readonly<Record<string, unknown>>): void => {
  const description = stringField(st['description'])
  if (description !== undefined) {
    data['description'] = description
  }
  const personality = stringField(st['personality'])
  if (personality !== undefined) {
    data['personality'] = personality
  }
  const scenario = stringField(st['scenario'])
  if (scenario !== undefined) {
    data['scenario'] = scenario
  }
  const firstMessages = stringArrayField(st, 'first_messages')
  if (firstMessages !== undefined) {
    data['first_mes'] = firstMessages[0] ?? ''
    data['alternate_greetings'] = firstMessages.slice(1)
  } else {
    const firstMes = stringField(st['first_mes'])
    if (firstMes !== undefined) {
      data['first_mes'] = firstMes
    }
    const alternateGreetings = stringArrayField(st, 'alternate_greetings')
    if (alternateGreetings !== undefined) {
      data['alternate_greetings'] = alternateGreetings
    }
  }
  const mesExample = stringField(st['mes_example'])
  if (mesExample !== undefined) {
    data['mes_example'] = mesExample
  }
  const creatorNotes = stringField(st['creator_notes']) ?? stringField(st['creatorcomment'])
  if (creatorNotes !== undefined) {
    data['creator_notes'] = creatorNotes
  }
  const creator = stringField(st['creator'])
  if (creator !== undefined) {
    data['creator'] = creator
  }
  const version = stringField(st['version']) ?? stringField(st['character_version'])
  if (version !== undefined) {
    data['character_version'] = version
  }
  const systemPrompt = stringField(st['system_prompt'])
  if (systemPrompt !== undefined) {
    data['system_prompt'] = systemPrompt
  }
  const postHistory = stringField(st['post_history_instructions'])
  if (postHistory !== undefined) {
    data['post_history_instructions'] = postHistory
  }
  const tags = stringArrayField(st, 'tags')
  if (tags !== undefined) {
    data['tags'] = tags
  }
  const nickname = stringField(st['nickname'])
  if (nickname !== undefined) {
    data['nickname'] = nickname
  }

  const extensions: Record<string, unknown> = isRecord(data['extensions'])
    ? { ...data['extensions'] }
    : {}
  const incoming = st['extensions']
  if (incoming !== undefined) {
    if (!isRecord(incoming)) {
      throw new Error('character.extensions must be an object')
    }
    for (const [key, value] of Object.entries(structuredClone(incoming))) {
      if (FORBIDDEN_EXTENSION_KEYS[key] === true) {
        throw new Error(`character.extensions key "${key}" is forbidden`)
      }
      extensions[key] = value
    }
  }
  if (Object.hasOwn(st, 'worldbook')) {
    const worldbook = st['worldbook']
    if (worldbook === null || worldbook === '') {
      Reflect.deleteProperty(extensions, 'world')
    } else if (typeof worldbook === 'string') {
      const name = worldbook.trim()
      if (name === '') {
        Reflect.deleteProperty(extensions, 'world')
      } else {
        extensions['world'] = name
      }
    } else {
      throw new Error('character.worldbook must be a string or null')
    }
  }
  data['extensions'] = extensions
}

/** A fresh V2 card from a JSR/TavernHelper character object. */
const cardFromSt = (name: string, st: Readonly<Record<string, unknown>>): CharacterCardIR => {
  const input: CharacterCardInput = {
    name,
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
    nickname: '',
  }
  const raw = structuredClone(encodeCharacterCardJson(newCard(input))) as Record<string, unknown>
  const data: Record<string, unknown> = isRecord(raw['data']) ? { ...raw['data'] } : {}
  data['name'] = name
  applyStCharacter(data, st)
  raw['data'] = data
  return validateCard(decodeCharacterCard(raw))
}

/** The stored card with the present JSR/TavernHelper character fields merged over it. */
const mergeStIntoCard = (current: CharacterCardIR, st: Readonly<Record<string, unknown>>): CharacterCardIR => {
  const raw = structuredClone(encodeCharacterCardJson(current)) as Record<string, unknown>
  const data: Record<string, unknown> = isRecord(raw['data']) ? { ...raw['data'] } : {}
  applyStCharacter(data, st)
  raw['data'] = data
  return validateCard(decodeCharacterCard(raw))
}

/**
 * Creates a card from a JSR/TavernHelper character object. Returns false when
 * the name is already taken; an avatar must be PNG and is applied after the
 * card itself is durable.
 */
export const createCharacterFromSt = async (
  ctx: TavernContext,
  name: string,
  st: Readonly<Record<string, unknown>>,
  avatar: Uint8Array | null,
  logger: HostLogger
): Promise<boolean> => {
  const target = safeSegment(stCharacterName(name), 'character name')
  if (target === 'current' || (await findCharacterFile(ctx, target)) !== null) {
    return false
  }
  if (avatar !== null && !isPng(avatar)) {
    throw new Error(`The avatar for character "${target}" must be a PNG image`)
  }
  const card = cardFromSt(target, st)
  await importCharacterCard(ctx, encodeCharacterCardJson(card), logger)
  if (avatar !== null) {
    await setCharacterAvatar(ctx, target, avatar)
  }
  return true
}

/**
 * Replaces the present JSR/TavernHelper character fields, keeps the container,
 * and re-materializes the card's embedded regex scripts after a durable write.
 */
export const replaceCharacterFromSt = async (
  ctx: TavernContext,
  name: string,
  st: Readonly<Record<string, unknown>>,
  avatar: Uint8Array | null,
  logger: HostLogger
): Promise<string> => {
  const current = await readCharacterFile(ctx, name)
  if (avatar !== null && !isPng(avatar)) {
    throw new Error(`The avatar for character "${name}" must be a PNG image`)
  }
  const card = mergeStIntoCard(current.card, st)
  const nextName = await storeCardOver(ctx, name, card)
  if (avatar !== null) {
    await setCharacterAvatar(ctx, nextName, avatar)
  }
  await removeRegexScriptsOwnedBy(ctx, { kind: 'character', name: card.data.name })
  await materializeEmbeddedRegex(ctx, card, logger)
  return nextName
}

/** Copies the card under a free "<name> copy" name in the same container; chats and snapshot are not copied. */
export const duplicateCharacterCard = async (ctx: TavernContext, name: string): Promise<string> => {
  const current = await readCharacterFile(ctx, name)
  const taken = new Set(await listCharacterStems(ctx))
  const copyName = freeNumberedName(`${current.card.data.name} copy`, (candidate) =>
    taken.has(safeSegment(candidate, 'character name'))
  )
  const target = safeSegment(copyName, 'character name')
  const card = validateCard(renameCard(current.card, copyName))
  const bytes = encodeCharacterContainer(card, current.container, current.bytes)
  await writeCharacterFile(ctx, target, current.container, bytes)
  return target
}

/* -------------------------------- avatar -------------------------------- */

const CHARX_EMBED_SCHEME = 'embeded://'

/** `data.avatar` of a card when it names an asset: the `embeded://` URI of a CHARX avatar. */
const cardAvatarUri = (card: CharacterCardIR): string | null => {
  const data = encodeCharacterCardJson(card).data
  if (!isRecord(data)) {
    return null
  }
  return typeof data['avatar'] === 'string' && data['avatar'] !== '' ? data['avatar'] : null
}

/**
 * A revision of the card's avatar image: the hash of a PNG card's container,
 * of a CHARX card's archive when it names an avatar, and null otherwise.
 */
export const characterAvatarRevision = (file: CharacterFile): string | null => {
  if (file.container === 'png') {
    return hashBytes(file.bytes)
  }
  return file.container === 'charx' && cardAvatarUri(file.card) !== null ? hashBytes(file.bytes) : null
}

/** The avatar image: the PNG of a PNG card, or the asset a CHARX card points at. */
export const readCharacterAvatar = async (ctx: TavernContext, name: string): Promise<AvatarBytes> => {
  const file = await readCharacterFile(ctx, name)
  if (file.container === 'charx') {
    const uri = cardAvatarUri(file.card)
    if (uri === null) {
      throw new Error(`${name} has no avatar`)
    }
    const path = uri.startsWith(CHARX_EMBED_SCHEME) ? uri.slice(CHARX_EMBED_SCHEME.length) : uri
    let bytes: Uint8Array
    try {
      bytes = decodeCharxAsset(file.bytes, path)
    } catch (cause) {
      throw new Error(`Character "${name}" references an avatar asset that its CHARX container lacks: ${path}`, {
        cause,
      })
    }
    return { revision: hashBytes(bytes), bytes }
  }
  if (file.container === 'png') {
    return { revision: hashBytes(file.bytes), bytes: file.bytes }
  }
  throw new Error(`${name} has no avatar`)
}

/** A PNG becomes the new image template of the card; null drops the avatar and stores the card as JSON. */
export const setCharacterAvatar = async (
  ctx: TavernContext,
  name: string,
  bytes: Uint8Array | null
): Promise<string> => {
  const current = await readCharacterFile(ctx, name)
  const target = safeSegment(name, 'character name')
  if (bytes === null) {
    await writeCharacterFile(ctx, target, 'json', jsonBytes(encodeCharacterCardJson(current.card)))
    return current.card.data.name
  }
  if (!isPng(bytes)) {
    throw new Error(`The avatar for character "${name}" must be a PNG image`)
  }
  await writeCharacterFile(ctx, target, 'png', encodeCharacterCardPng(current.card, bytes))
  return current.card.data.name
}

/* --------------------------- restore and delete --------------------------- */

/** Writes the original snapshot back over the card, keeping the card's container. */
export const restoreCharacterOriginal = async (ctx: TavernContext, name: string): Promise<string> => {
  await readCharacterFile(ctx, name)
  const snapshot = await readOriginalSnapshot(ctx, name)
  if (snapshot === null) {
    throw new Error(`Character "${name}" has no original snapshot`)
  }
  let original: CharacterCardIR
  try {
    original = decodeCharacterCard(snapshot.json)
  } catch (cause) {
    throw new Error(`The original snapshot of character "${name}" is not a valid card`, { cause })
  }
  return storeCardOver(ctx, name, original)
}

/** Removes the card files and its original snapshot; chats go only when `deleteChats` is true. */
export const deleteCharacterCard = async (
  ctx: TavernContext,
  name: string,
  deleteChats: boolean
): Promise<void> => {
  const file = await readCharacterFile(ctx, name)
  const target = safeSegment(name, 'character name')
  await removeRegexScriptsOwnedBy(ctx, { kind: 'character', name: file.card.data.name })
  await removeCharacterFiles(ctx, target, CHARACTER_CONTAINERS)
  await deleteOriginalSnapshot(ctx, target)
  if (deleteChats) {
    await removeDirectory(ctx.fs, chatDirectoryPath(ctx, target))
  }
  await updateTavernState(ctx, (state) => {
    const isDeleted = (value: string): boolean => value === file.card.data.name || value === target
    return {
      ...state,
      activeCharacter: isDeleted(state.activeCharacter) ? '' : state.activeCharacter,
      characterFavorites: state.characterFavorites.filter((entry) => !isDeleted(entry)),
    }
  })
}

/** Deletes a card when it exists; false instead of throwing for a missing reference. */
export const deleteCharacterAsset = async (
  ctx: TavernContext,
  name: string,
  deleteChats: boolean
): Promise<boolean> => {
  if ((await findCharacterFile(ctx, name)) === null) {
    return false
  }
  await deleteCharacterCard(ctx, name, deleteChats)
  return true
}
