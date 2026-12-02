import type { ChatLogIR, ChatMessage, CharacterCardIR, GroupIR, PresetIR, PresetKind, WorldBookIR } from '@dsh-soulmojito/format'
import {
  chatIdOf,
  chatStem,
  decodeCharacterCard,
  decodeCharx,
  detectPresetKind,
  encodeCharacterCardJson,
  isPng,
  parseChatLog,
  parseGroupFile,
  parsePreset,
  parseWorldInfoFile,
  serializeChatLog,
  serializeGroupFile,
  serializePreset,
  serializeWorldInfoFile,
} from '@dsh-soulmojito/format'
import type { AtomicWriter } from '../fs/atomic.js'
import { RevisionConflictError, hashBytes } from '../fs/atomic.js'
import type { TavernFs } from '../fs/types.js'
import { splitPath } from '../fs/types.js'
import { readRevision } from '../store/chat.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const SAVE_ATTEMPTS = 3

export interface TavernContext {
  readonly fs: TavernFs
  readonly writer: AtomicWriter
  readonly root: string
}

export {
  defaultTavernState,
  readTavernState,
  writeTavernState,
} from './state.js'
export type { TavernState } from './state.js'

export interface CharacterSummary {
  readonly name: string
  readonly fileName: string
  readonly spec: string
  readonly creator: string
  readonly tags: readonly string[]
}

/** Containers a character card is stored as; the order is also the read priority. */
export const CHARACTER_CONTAINERS = ['png', 'charx', 'json'] as const
export type CharacterContainer = (typeof CHARACTER_CONTAINERS)[number]

export interface CharacterSource {
  readonly card: CharacterCardIR
  readonly container: CharacterContainer
  /** The container bytes to store: the PNG or CHARX archive itself, or the JSON text. */
  readonly bytes: Uint8Array
}

export interface CharacterFile {
  readonly card: CharacterCardIR
  readonly fileName: string
  readonly container: CharacterContainer
  /** The stored container: the PNG or CHARX archive itself, or the JSON text. */
  readonly bytes: Uint8Array
}

export interface WorldSummary {
  readonly name: string
  readonly fileName: string
  readonly entryCount: number
}

export interface PresetSummary {
  readonly name: string
  readonly fileName: string
  /** Prompts of a chat-completion preset; 0 for every other kind. */
  readonly promptCount: number
  readonly kind: PresetKind
}

export interface ChatSummary {
  readonly character: string
  readonly chatId: string
  readonly title: string
  readonly messageCount: number
  readonly updatedAt: string
}

export const isMissing = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'NotFoundError' || error.name === 'ENOENT')

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const joinPath = (...parts: readonly string[]): string =>
  parts.filter((part) => part.length > 0).join('/')

/** A name used as a single path segment; unsafe names are rejected, never rewritten. */
export const safeSegment = (value: string, label: string): string => {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new Error(`${label} must not be empty`)
  }
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new Error(`${label} contains an unsafe path segment: ${value}`)
  }
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) {
    throw new Error(`${label} contains a control character: ${JSON.stringify(value)}`)
  }
  return trimmed
}

export const readOptional = async (fs: TavernFs, path: string): Promise<Uint8Array | null> => {
  try {
    return await fs.readFile(path)
  } catch (error) {
    if (isMissing(error)) {
      return null
    }
    throw error
  }
}

export const listNames = async (fs: TavernFs, path: string): Promise<string[]> => {
  try {
    return await fs.readdir(path)
  } catch (error) {
    if (isMissing(error)) {
      return []
    }
    throw error
  }
}

/** Deletes one file; a file that is already gone is not an error. */
export const removeFileIfPresent = async (fs: TavernFs, path: string): Promise<boolean> => {
  try {
    await fs.unlink(path)
    return true
  } catch (error) {
    if (isMissing(error)) {
      return false
    }
    throw error
  }
}

/** Removes a directory with everything below it; a missing directory is not an error. */
export const removeDirectory = async (fs: TavernFs, path: string): Promise<void> => {
  await fs.rm(path, { recursive: true, force: true })
}

export const readJson = async (fs: TavernFs, path: string): Promise<unknown> => {
  const bytes = await fs.readFile(path)
  try {
    return JSON.parse(decoder.decode(bytes))
  } catch (cause) {
    throw new Error(`Invalid JSON at ${path}`, { cause })
  }
}

export const writeJson = async (writer: AtomicWriter, path: string, value: unknown): Promise<void> => {
  await writer.write(path, encoder.encode(`${JSON.stringify(value)}\n`))
}

export const ensureDir = async (fs: TavernFs, path: string): Promise<void> => {
  const segments = splitPath(path)
  let current = ''
  for (const segment of segments) {
    current = current.length === 0 ? segment : `${current}/${segment}`
    await fs.mkdir(current)
  }
}

const characterPaths = (ctx: TavernContext, name: string): Record<CharacterContainer, string> => {
  const base = joinPath(ctx.root, 'characters', safeSegment(name, 'character name'))
  return { png: `${base}.png`, charx: `${base}.charx`, json: `${base}.json` }
}

const worldPath = (ctx: TavernContext, name: string): string =>
  joinPath(ctx.root, 'worlds', `${safeSegment(name, 'world name')}.json`)

const presetPath = (ctx: TavernContext, name: string): string =>
  joinPath(ctx.root, 'presets', `${safeSegment(name, 'preset name')}.json`)

export const chatDirectoryPath = (ctx: TavernContext, character: string): string =>
  joinPath(ctx.root, 'chats', safeSegment(character, 'character name'))

const chatPath = (ctx: TavernContext, character: string, chatId: string): string => {
  const valid = chatIdOf(chatId)
  return joinPath(chatDirectoryPath(ctx, character), valid)
}

export const chatStoragePath = (
  ctx: TavernContext,
  character: string,
  chatId: string
): string => chatPath(ctx, character, chatId)

export const TAVERN_SCHEMA_VERSION = 1

export class SchemaVersionError extends Error {
  readonly version: unknown

  constructor(version: unknown) {
    super(
      `Unsupported tavern schema version: ${JSON.stringify(version)}; expected ${TAVERN_SCHEMA_VERSION}`
    )
    this.name = 'SchemaVersionError'
    this.version = version
  }
}

const ensureSchema = async (ctx: TavernContext): Promise<void> => {
  const schemaPath = joinPath(ctx.root, 'schema.json')
  const bytes = await readOptional(ctx.fs, schemaPath)
  if (bytes === null) {
    await writeJson(ctx.writer, schemaPath, { version: TAVERN_SCHEMA_VERSION })
    return
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(decoder.decode(bytes))
  } catch (error) {
    throw new Error('schema.json is not valid JSON', { cause: error })
  }
  if (!isRecord(parsed)) {
    throw new SchemaVersionError(parsed)
  }
  if (parsed['version'] !== TAVERN_SCHEMA_VERSION) {
    throw new SchemaVersionError(parsed['version'])
  }
}

export const ensureTavernDirs = async (ctx: TavernContext): Promise<void> => {
  await ensureDir(ctx.fs, ctx.root)
  for (const name of ['characters', 'worlds', 'presets', 'chats', 'groups', 'backups', 'personas', 'personas/avatars', 'scripts', 'novels']) {
    await ensureDir(ctx.fs, joinPath(ctx.root, name))
  }
  await ensureSchema(ctx)
}

export const decodeCardInput = (input: Uint8Array | Record<string, unknown>): CharacterCardIR => {
  if (input instanceof Uint8Array && !isPng(input)) {
    const raw: unknown = JSON.parse(decoder.decode(input))
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Character JSON must be an object')
    }
    return decodeCharacterCard(raw as Record<string, unknown>)
  }
  return decodeCharacterCard(input)
}

/** ZIP magic (`PK`), the signature of a CHARX container. */
export const isZip = (bytes: Uint8Array): boolean => bytes.length >= 2 && bytes[0] === 0x50 && bytes[1] === 0x4b

/** Compact JSON text followed by a newline, the shape every JSON file in the store is written in. */
export const jsonBytes = (value: unknown): Uint8Array => encoder.encode(`${JSON.stringify(value)}\n`)

/** Moves a file: the target is written atomically first, then the source is removed. */
export const moveFile = async (ctx: TavernContext, from: string, to: string): Promise<boolean> => {
  const bytes = await readOptional(ctx.fs, from)
  if (bytes === null) {
    return false
  }
  await ctx.writer.write(to, bytes)
  await removeFileIfPresent(ctx.fs, from)
  return true
}

/**
 * Sniffs a character card source: PNG magic is read through its `chara`/`ccv3`
 * chunks, ZIP magic as a CHARX container, anything else as JSON text.
 */
export const decodeCharacterSource = (
  input: Uint8Array | Record<string, unknown>
): CharacterSource => {
  if (!(input instanceof Uint8Array)) {
    const card = decodeCharacterCard(input)
    return { card, container: 'json', bytes: jsonBytes(encodeCharacterCardJson(card)) }
  }
  if (isPng(input)) {
    return { card: decodeCharacterCard(input), container: 'png', bytes: input }
  }
  if (isZip(input)) {
    return { card: decodeCharx(input).card, container: 'charx', bytes: input }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(decoder.decode(input))
  } catch (cause) {
    throw new Error('Character JSON is not valid JSON', { cause })
  }
  if (!isRecord(parsed)) {
    throw new Error('Character JSON must be an object')
  }
  const card = decodeCharacterCard(parsed)
  return { card, container: 'json', bytes: jsonBytes(encodeCharacterCardJson(card)) }
}

const toCharacterSummary = (card: CharacterCardIR, fileName: string): CharacterSummary => ({
  name: card.data.name,
  fileName,
  spec: `${card.spec}@${card.specVersion}`,
  creator: card.data.creator,
  tags: card.data.tags,
})

/** Removes the character files of the given containers; missing files are not an error. */
export const removeCharacterFiles = async (
  ctx: TavernContext,
  name: string,
  containers: readonly CharacterContainer[]
): Promise<void> => {
  const paths = characterPaths(ctx, name)
  for (const container of containers) {
    await removeFileIfPresent(ctx.fs, paths[container])
  }
}

/** Stores the card in its container and removes the same-name files of every other container. */
export const writeCharacterFile = async (
  ctx: TavernContext,
  name: string,
  container: CharacterContainer,
  bytes: Uint8Array
): Promise<string> => {
  await ensureTavernDirs(ctx)
  const paths = characterPaths(ctx, name)
  await ctx.writer.write(paths[container], bytes)
  await removeCharacterFiles(
    ctx,
    name,
    CHARACTER_CONTAINERS.filter((other) => other !== container)
  )
  return `${name}.${container}`
}

export const importCharacter = async (
  ctx: TavernContext,
  input: Uint8Array | Record<string, unknown>
): Promise<CharacterSummary> => {
  const source = decodeCharacterSource(input)
  const name = safeSegment(source.card.data.name, 'character name')
  return toCharacterSummary(source.card, await writeCharacterFile(ctx, name, source.container, source.bytes))
}

/** The stored card file of a name, png, then charx, then json; null when the name has none. */
export const findCharacterFile = async (ctx: TavernContext, name: string): Promise<CharacterFile | null> => {
  const safe = safeSegment(name, 'character name')
  const paths = characterPaths(ctx, safe)
  const png = await readOptional(ctx.fs, paths.png)
  if (png !== null) {
    return { card: decodeCharacterCard(png), fileName: `${safe}.png`, container: 'png', bytes: png }
  }
  const charx = await readOptional(ctx.fs, paths.charx)
  if (charx !== null) {
    return { card: decodeCharx(charx).card, fileName: `${safe}.charx`, container: 'charx', bytes: charx }
  }
  const json = await readOptional(ctx.fs, paths.json)
  if (json === null) {
    return null
  }
  return { card: decodeCardInput(json), fileName: `${safe}.json`, container: 'json', bytes: json }
}

export const readCharacterFile = async (ctx: TavernContext, name: string): Promise<CharacterFile> => {
  const file = await findCharacterFile(ctx, name)
  if (file === null) {
    throw new Error(`Character not found: ${name}`)
  }
  return file
}

export const readCharacter = async (
  ctx: TavernContext,
  name: string
): Promise<{ card: CharacterCardIR; fileName: string }> => {
  const { card, fileName } = await readCharacterFile(ctx, name)
  return { card, fileName }
}

const CHARACTER_FILE = /^(.+)\.(png|charx|json)$/

const containerRank = (fileName: string): number =>
  CHARACTER_CONTAINERS.indexOf(fileName.slice(fileName.lastIndexOf('.') + 1) as CharacterContainer)

/** Character file stems mapped to the file that represents each, highest-priority container first. */
const characterFileMap = async (ctx: TavernContext): Promise<Map<string, string>> => {
  const files = new Map<string, string>()
  for (const fileName of await listNames(ctx.fs, joinPath(ctx.root, 'characters'))) {
    const match = CHARACTER_FILE.exec(fileName)
    if (match === null) {
      continue
    }
    const stem = match[1] as string
    const known = files.get(stem)
    if (known === undefined || containerRank(fileName) < containerRank(known)) {
      files.set(stem, fileName)
    }
  }
  return files
}

/** The name part of every stored card file, sorted; the cards themselves are not read. */
export const listCharacterStems = async (ctx: TavernContext): Promise<string[]> =>
  [...(await characterFileMap(ctx)).keys()].sort()

/** Every stored card file, one per name, sorted by name. */
export const listCharacterFiles = async (ctx: TavernContext): Promise<CharacterFile[]> => {
  const files = await characterFileMap(ctx)
  const list: CharacterFile[] = []
  for (const stem of [...files.keys()].sort()) {
    const fileName = files.get(stem) as string
    const container = fileName.slice(fileName.lastIndexOf('.') + 1) as CharacterContainer
    const bytes = await ctx.fs.readFile(joinPath(ctx.root, 'characters', fileName))
    try {
      list.push({ card: decodeCardInput(bytes), fileName, container, bytes })
    } catch {
      // A hand-edited or restored file must not take down the whole library
      // list; the file stays on disk for the user to inspect.
    }
  }
  return list
}

export const listCharacters = async (ctx: TavernContext): Promise<CharacterSummary[]> =>
  (await listCharacterFiles(ctx)).map((file) => toCharacterSummary(file.card, file.fileName))

export const deleteCharacter = async (ctx: TavernContext, name: string): Promise<void> => {
  await removeCharacterFiles(ctx, name, CHARACTER_CONTAINERS)
}

export interface CharacterExport {
  readonly fileName: string
  readonly bytes: Uint8Array
}

export const exportCharacter = async (
  ctx: TavernContext,
  name: string
): Promise<CharacterExport> => {
  const safe = safeSegment(name, 'character name')
  const paths = characterPaths(ctx, safe)
  for (const container of CHARACTER_CONTAINERS) {
    const bytes = await readOptional(ctx.fs, paths[container])
    if (bytes !== null) {
      return { fileName: `${safe}.${container}`, bytes }
    }
  }
  throw new Error(`Character not found: ${name}`)
}

export const readCharacterRaw = async (
  ctx: TavernContext,
  name: string
): Promise<{ fileName: string; json: Record<string, unknown> }> => {
  const { card, fileName } = await readCharacter(ctx, name)
  return { fileName, json: encodeCharacterCardJson(card) }
}

export const exportWorld = async (
  ctx: TavernContext,
  name: string
): Promise<{ fileName: string; json: Record<string, unknown> }> => {
  const world = await readWorld(ctx, name)
  return { fileName: `${name}.json`, json: serializeWorldInfoFile(world) }
}

/** A stored preset without the seed the provider adapter cannot send. */
const withoutPresetSeed = (raw: Record<string, unknown>): Record<string, unknown> => {
  const { seed: _seed, openai_seed: _openaiSeed, ...rest } = raw
  return rest
}

export const exportPreset = async (
  ctx: TavernContext,
  name: string
): Promise<{ fileName: string; json: Record<string, unknown> }> => ({
  fileName: `${name}.json`,
  json: withoutPresetSeed(await readPresetRaw(ctx, name)),
})

export const importWorld = async (
  ctx: TavernContext,
  name: string,
  raw: Record<string, unknown>
): Promise<WorldSummary> => {
  const safe = safeSegment(name, 'world name')
  const world = { ...parseWorldInfoFile(safe, raw), name: safe }
  await writeWorld(ctx, world)
  return { name: safe, fileName: `${safe}.json`, entryCount: world.entries.length }
}

/** Writes a world info file atomically in the ST file shape. */
export const writeWorld = async (ctx: TavernContext, world: WorldBookIR): Promise<void> => {
  await ensureTavernDirs(ctx)
  await writeJson(ctx.writer, worldPath(ctx, world.name), serializeWorldInfoFile(world))
}

export const worldExists = async (ctx: TavernContext, name: string): Promise<boolean> =>
  (await readOptional(ctx.fs, worldPath(ctx, name))) !== null

export const readWorld = async (ctx: TavernContext, name: string): Promise<WorldBookIR> => {
  const path = worldPath(ctx, name)
  let raw: unknown
  try {
    raw = await readJson(ctx.fs, path)
  } catch (error) {
    if (isMissing(error)) {
      throw new Error(`World not found: ${name}`)
    }
    throw error
  }
  if (!isRecord(raw)) {
    throw new Error(`World book ${name} must be a JSON object`)
  }
  return parseWorldInfoFile(name, raw)
}

export const listWorlds = async (ctx: TavernContext): Promise<WorldSummary[]> => {
  const names = await listNames(ctx.fs, joinPath(ctx.root, 'worlds'))
  const summaries: WorldSummary[] = []
  for (const fileName of [...names].sort()) {
    if (!fileName.endsWith('.json')) {
      continue
    }
    const stem = fileName.slice(0, -'.json'.length)
    const world = await readWorld(ctx, stem)
    summaries.push({ name: world.name, fileName, entryCount: world.entries.length })
  }
  return summaries
}

export const deleteWorld = async (ctx: TavernContext, name: string): Promise<void> => {
  if (!(await removeFileIfPresent(ctx.fs, worldPath(ctx, name)))) {
    throw new Error(`World not found: ${name}`)
  }
}

/** The stored preset object exactly as it is written on disk. */
export const readPresetRaw = async (ctx: TavernContext, name: string): Promise<Record<string, unknown>> => {
  let raw: unknown
  try {
    raw = await readJson(ctx.fs, presetPath(ctx, name))
  } catch (error) {
    if (isMissing(error)) {
      throw new Error(`Preset not found: ${name}`)
    }
    throw error
  }
  if (!isRecord(raw)) {
    throw new Error(`Preset ${name} must be a JSON object`)
  }
  return raw
}

export const presetExists = async (ctx: TavernContext, name: string): Promise<boolean> =>
  (await readOptional(ctx.fs, presetPath(ctx, name))) !== null

/** Writes a preset object exactly as given; validation is the caller's job. */
export const writePresetRaw = async (
  ctx: TavernContext,
  name: string,
  raw: Record<string, unknown>
): Promise<void> => {
  await ensureTavernDirs(ctx)
  await writeJson(ctx.writer, presetPath(ctx, name), raw)
}

/** The listing row of a preset object: prompts are counted for chat-completion presets only. */
export const toPresetSummary = (name: string, raw: Record<string, unknown>): PresetSummary => {
  const kind = detectPresetKind(raw)
  return {
    name,
    fileName: `${name}.json`,
    promptCount: kind === 'chat-completion' ? parsePreset(raw).prompts.length : 0,
    kind,
  }
}

/** The object a preset is stored as: chat-completion presets are validated, other kinds stay verbatim. */
const storedPresetObject = (raw: Record<string, unknown>): Record<string, unknown> =>
  detectPresetKind(raw) === 'chat-completion' ? serializePreset(parsePreset(raw)) : raw

/**
 * Stores a preset under `presets/<name>.json`. A chat-completion preset is
 * validated and written in the ST order; every other kind (context, instruct,
 * sampler, sysprompt, reasoning, unknown) is kept verbatim for import and export.
 */
export const importPreset = async (
  ctx: TavernContext,
  name: string,
  raw: Record<string, unknown>
): Promise<PresetSummary> => {
  const safe = safeSegment(name, 'preset name')
  const stored = withoutPresetSeed(storedPresetObject(raw))
  await writePresetRaw(ctx, safe, stored)
  return toPresetSummary(safe, stored)
}

export const readPreset = async (ctx: TavernContext, name: string): Promise<PresetIR> =>
  parsePreset(await readPresetRaw(ctx, name))

export const listPresets = async (ctx: TavernContext): Promise<PresetSummary[]> => {
  const names = await listNames(ctx.fs, joinPath(ctx.root, 'presets'))
  const summaries: PresetSummary[] = []
  for (const fileName of [...names].sort()) {
    if (!fileName.endsWith('.json')) {
      continue
    }
    const stem = fileName.slice(0, -'.json'.length)
    summaries.push(toPresetSummary(stem, await readPresetRaw(ctx, stem)))
  }
  return summaries
}

export const deletePreset = async (ctx: TavernContext, name: string): Promise<void> => {
  if (!(await removeFileIfPresent(ctx.fs, presetPath(ctx, name)))) {
    throw new Error(`Preset not found: ${name}`)
  }
}

const groupPath = (ctx: TavernContext, name: string): string =>
  joinPath(ctx.root, 'groups', `${safeSegment(name, 'group name')}.json`)

export const groupExists = async (ctx: TavernContext, name: string): Promise<boolean> =>
  (await readOptional(ctx.fs, groupPath(ctx, name))) !== null

/** The stored group definition under `groups/<name>.json`; null when it does not exist. */
export const getGroup = async (ctx: TavernContext, name: string): Promise<GroupIR | null> => {
  const bytes = await readOptional(ctx.fs, groupPath(ctx, name))
  if (bytes === null) {
    return null
  }
  let raw: unknown
  try {
    raw = JSON.parse(decoder.decode(bytes))
  } catch (cause) {
    throw new Error(`Invalid group JSON: ${name}`, { cause })
  }
  if (!isRecord(raw)) {
    throw new Error(`Group ${name} must be a JSON object`)
  }
  return parseGroupFile(raw, name)
}

export const readGroup = async (ctx: TavernContext, name: string): Promise<GroupIR> => {
  const group = await getGroup(ctx, name)
  if (group === null) {
    throw new Error(`Group not found: ${name}`)
  }
  return group
}

/** Writes a group definition in the ST file shape; the caller owns validation. */
export const putGroup = async (ctx: TavernContext, group: GroupIR): Promise<GroupIR> => {
  await ensureTavernDirs(ctx)
  const name = safeSegment(group.name, 'group name')
  await writeJson(ctx.writer, groupPath(ctx, name), serializeGroupFile({ ...group, name }))
  return { ...group, name }
}

/** Every stored group file name, sorted; the definitions themselves are not read. */
export const listGroupNames = async (ctx: TavernContext): Promise<string[]> =>
  (await listNames(ctx.fs, joinPath(ctx.root, 'groups')))
    .filter((fileName) => fileName.endsWith('.json'))
    .map((fileName) => fileName.slice(0, -'.json'.length))
    .sort()

/** Every stored group definition, sorted by name. */
export const listGroups = async (ctx: TavernContext): Promise<GroupIR[]> => {
  const groups: GroupIR[] = []
  for (const name of await listGroupNames(ctx)) {
    groups.push(await readGroup(ctx, name))
  }
  return groups
}

/** Deletes the group definition only; the chats under its name are left untouched. */
export const deleteGroup = async (ctx: TavernContext, name: string): Promise<void> => {
  if (!(await removeFileIfPresent(ctx.fs, groupPath(ctx, name)))) {
    throw new Error(`Group not found: ${name}`)
  }
}

export const exportGroup = async (
  ctx: TavernContext,
  name: string
): Promise<{ fileName: string; bytes: Uint8Array }> => {
  const group = await readGroup(ctx, name)
  const safe = safeSegment(group.name, 'group name')
  return { fileName: `${safe}.json`, bytes: jsonBytes(serializeGroupFile(group)) }
}

/** Parses an ST group JSON file; the file names the group. */
export const importGroup = (bytes: Uint8Array): GroupIR => {
  let parsed: unknown
  try {
    parsed = JSON.parse(decoder.decode(bytes))
  } catch (cause) {
    throw new Error('Group JSON is not valid JSON', { cause })
  }
  if (!isRecord(parsed)) {
    throw new Error('Group JSON must be an object')
  }
  return parseGroupFile(parsed)
}

export interface CreateChatOptions {
  readonly character: string
  readonly chatId: string
  readonly userName: string
  readonly preset: string
  /** World files pinned to this chat; empty follows the workspace selection. */
  readonly worlds: readonly string[]
  readonly greetingIndex: number
  /** Open the chat in the managed Agent mode; omitted keeps the plain ST completion. */
  readonly agentMode?: boolean
}

const greetingOf = (card: CharacterCardIR, index: number): string => {
  if (index === 0) {
    return card.data.firstMes
  }
  const greeting = card.data.alternateGreetings[index - 1]
  if (greeting === undefined) {
    throw new Error(`Greeting index ${index} is out of range for ${card.data.name}`)
  }
  return greeting
}

/** A fresh chat id: the character name and the creation time, both safe for file names and URLs. */
export const createChatId = (character: string, now: Date): string =>
  `${chatStem(character)} ${now.toISOString().replace(/:/g, '-')}.jsonl`

export const createChat = async (ctx: TavernContext, options: CreateChatOptions): Promise<ChatLogIR> => {
  await ensureTavernDirs(ctx)
  const { card } = await readCharacter(ctx, options.character)
  const chatId = chatIdOf(options.chatId)
  const path = chatPath(ctx, options.character, chatId)
  if ((await readOptional(ctx.fs, path)) !== null) {
    throw new Error(`Chat already exists: ${chatId}`)
  }
  const message: ChatMessage = {
    name: card.data.name,
    is_user: false,
    is_system: false,
    send_date: new Date().toISOString(),
    mes: greetingOf(card, options.greetingIndex),
    swipe_id: 0,
    swipes: [greetingOf(card, options.greetingIndex)],
  }
  const log: ChatLogIR = {
    header: {
      user_name: options.userName,
      character_name: card.data.name,
      chat_metadata: {
        preset: options.preset,
        ...(options.agentMode === true ? { agent_mode: true } : {}),
        ...(options.worlds.length === 0 ? {} : { worlds: [...options.worlds] }),
        timedWorldInfo: {},
      },
    },
    messages: [message],
  }
  await ensureDir(ctx.fs, chatDirectoryPath(ctx, options.character))
  await ctx.writer.writeConditional(path, encoder.encode(serializeChatLog(log)), '')
  return log
}

export const readChat = async (
  ctx: TavernContext,
  character: string,
  chatId: string
): Promise<ChatLogIR> => {
  const bytes = await ctx.fs.readFile(chatPath(ctx, character, chatId))
  return parseChatLog(decoder.decode(bytes))
}

export const saveChat = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  log: ChatLogIR,
  expectedRevision: string
): Promise<string> => {
  const path = chatPath(ctx, character, chatId)
  return ctx.writer.writeConditional(path, encoder.encode(serializeChatLog(log)), expectedRevision)
}

const chatRevision = async (ctx: TavernContext, character: string, chatId: string): Promise<{ log: ChatLogIR; revision: string }> => {
  const path = chatPath(ctx, character, chatId)
  const bytes = await ctx.fs.readFile(path)
  return { log: parseChatLog(decoder.decode(bytes)), revision: hashBytes(bytes) }
}

export interface AppendMessageOptions {
  readonly character: string
  readonly chatId: string
  readonly text: string
  readonly isUser: boolean
  readonly isSystem: boolean
  readonly userName: string
  readonly characterName: string
}

export const appendMessage = async (
  ctx: TavernContext,
  options: AppendMessageOptions
): Promise<ChatLogIR> => {
  for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
    const { log, revision } = await chatRevision(ctx, options.character, options.chatId)
    const message: ChatMessage = {
      name: options.isUser ? options.userName : options.characterName,
      is_user: options.isUser,
      is_system: options.isSystem,
      send_date: new Date().toISOString(),
      mes: options.text,
      ...(options.isUser ? {} : { swipe_id: 0, swipes: [options.text] }),
    }
    const next: ChatLogIR = { header: log.header, messages: [...log.messages, message] }
    try {
      await saveChat(ctx, options.character, options.chatId, next, revision)
      return next
    } catch (error) {
      if (!(error instanceof RevisionConflictError) || attempt === SAVE_ATTEMPTS - 1) {
        throw error
      }
    }
  }
  throw new Error(`Could not append message after ${SAVE_ATTEMPTS} attempts`)
}

/** Chat file names (`*.jsonl`) stored under one character, sorted; sidecar overlays are not listed. */
export const listChatIds = async (ctx: TavernContext, character: string): Promise<string[]> => {
  const names = await listNames(ctx.fs, chatDirectoryPath(ctx, character))
  return names
    .filter((fileName) => {
      if (!fileName.endsWith('.jsonl')) return false
      try {
        chatIdOf(fileName)
        return true
      } catch {
        return false
      }
    })
    .sort()
}

/** Every file stored under one character, chats and sidecar overlays alike, sorted. */
export const listChatFiles = async (ctx: TavernContext, character: string): Promise<string[]> =>
  [...(await listNames(ctx.fs, chatDirectoryPath(ctx, character)))].sort()

/** Character names that own a chat directory, i.e. the subdirectories of `chats/`. */
export const listChatCharacters = async (ctx: TavernContext): Promise<string[]> =>
  [...(await listNames(ctx.fs, joinPath(ctx.root, 'chats')))].sort()

interface MetadataRewrite {
  readonly character: string
  readonly chatId: string
  readonly bytes: Uint8Array
  readonly revision: string
}

/**
 * Rewrites `chat_metadata` of every stored chat with `mutate`, which returns the
 * new metadata or null to leave a chat untouched. Every chat is read and planned
 * before the first write, so an unreadable chat fails the whole rewrite with
 * nothing changed. Returns the rewritten chats as `character/chatId`.
 */
export const rewriteAllChatMetadata = async (
  ctx: TavernContext,
  mutate: (metadata: Readonly<Record<string, unknown>>) => Record<string, unknown> | null
): Promise<readonly string[]> => {
  const plans: MetadataRewrite[] = []
  for (const character of await listChatCharacters(ctx)) {
    for (const chatId of await listChatIds(ctx, character)) {
      const { bytes, revision } = await readRevision(ctx.fs, chatPath(ctx, character, chatId))
      if (bytes === null) {
        continue
      }
      const log = parseChatLog(decoder.decode(bytes))
      const metadata = isRecord(log.header.chat_metadata) ? log.header.chat_metadata : {}
      const next = mutate(metadata)
      if (next === null) {
        continue
      }
      const updated: ChatLogIR = { ...log, header: { ...log.header, chat_metadata: next } }
      plans.push({ character, chatId, bytes: encoder.encode(serializeChatLog(updated)), revision })
    }
  }
  for (const plan of plans) {
    await ctx.writer.writeConditional(chatPath(ctx, plan.character, plan.chatId), plan.bytes, plan.revision)
  }
  return plans.map((plan) => `${plan.character}/${plan.chatId}`)
}

export const listChats = async (ctx: TavernContext, character: string): Promise<ChatSummary[]> => {
  const summaries: ChatSummary[] = []
  for (const fileName of await listChatIds(ctx, character)) {
    const log = await readChat(ctx, character, fileName)
    const last = log.messages.at(-1)
    summaries.push({
      character,
      chatId: fileName,
      title: log.header.character_name,
      messageCount: log.messages.length,
      updatedAt: last?.send_date ?? '',
    })
  }
  return summaries
}

export const deleteChat = async (ctx: TavernContext, character: string, chatId: string): Promise<void> => {
  const base = chatPath(ctx, character, chatId).replace(/\.jsonl$/, '')
  for (const path of [`${base}.jsonl`, `${base}.jsonl.worlds.json`, `${base}.jsonl.scripts.json`]) {
    await removeFileIfPresent(ctx.fs, path)
  }
}

export const readRegexScripts = async (ctx: TavernContext): Promise<unknown[]> => {
  const bytes = await readOptional(ctx.fs, joinPath(ctx.root, 'regex-scripts.json'))
  if (bytes === null) {
    return []
  }
  const raw: unknown = JSON.parse(decoder.decode(bytes))
  if (!Array.isArray(raw)) {
    throw new Error('regex-scripts.json must be an array')
  }
  return raw
}

export const writeRegexScripts = async (ctx: TavernContext, scripts: readonly unknown[]): Promise<void> => {
  await ensureTavernDirs(ctx)
  await writeJson(ctx.writer, joinPath(ctx.root, 'regex-scripts.json'), scripts)
}
