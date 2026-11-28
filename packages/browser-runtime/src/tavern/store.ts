import type { ChatLogIR, ChatMessage, CharacterCardIR, PresetIR, WorldBookIR } from '@dsh-soulmojito/format'
import {
  chatIdOf,
  decodeCharacterCard,
  encodeCharacterCardJson,
  isPng,
  parseChatLog,
  parsePreset,
  parseWorldInfoFile,
  serializeChatLog,
  serializePreset,
  serializeWorldInfoFile,
} from '@dsh-soulmojito/format'
import type { AtomicWriter } from '../fs/atomic.js'
import { RevisionConflictError, hashBytes } from '../fs/atomic.js'
import type { TavernFs } from '../fs/types.js'
import { splitPath } from '../fs/types.js'

const encoder = new TextEncoder()
const decoder = new TextDecoder()
const SAVE_ATTEMPTS = 3

export interface TavernContext {
  readonly fs: TavernFs
  readonly writer: AtomicWriter
  readonly root: string
}

export interface TavernState {
  readonly schemaVersion: 1
  readonly userName: string
  readonly persona: string
  readonly activeCharacter: string
  readonly activeWorld: string
  readonly activePreset: string
  readonly activeChat: string
}

export interface CharacterSummary {
  readonly name: string
  readonly fileName: string
  readonly spec: string
  readonly creator: string
  readonly tags: readonly string[]
}

export interface WorldSummary {
  readonly name: string
  readonly fileName: string
  readonly entryCount: number
}

export interface PresetSummary {
  readonly name: string
  readonly fileName: string
  readonly promptCount: number
}

export interface ChatSummary {
  readonly character: string
  readonly chatId: string
  readonly title: string
  readonly messageCount: number
  readonly updatedAt: string
}

export const defaultTavernState = (): TavernState => ({
  schemaVersion: 1,
  userName: 'User',
  persona: '',
  activeCharacter: '',
  activeWorld: '',
  activePreset: '',
  activeChat: '',
})

const isMissing = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'NotFoundError' || error.name === 'ENOENT')

const joinPath = (...parts: readonly string[]): string =>
  parts.filter((part) => part.length > 0).join('/')

const safeSegment = (value: string, label: string): string => {
  const trimmed = value.trim()
  if (trimmed.length === 0) {
    throw new Error(`${label} must not be empty`)
  }
  if (trimmed === '.' || trimmed === '..' || trimmed.includes('/') || trimmed.includes('\\')) {
    throw new Error(`${label} contains an unsafe path segment: ${value}`)
  }
  return trimmed
}

const readOptional = async (fs: TavernFs, path: string): Promise<Uint8Array | null> => {
  try {
    return await fs.readFile(path)
  } catch (error) {
    if (isMissing(error)) {
      return null
    }
    throw error
  }
}

const listNames = async (fs: TavernFs, path: string): Promise<string[]> => {
  try {
    return await fs.readdir(path)
  } catch (error) {
    if (isMissing(error)) {
      return []
    }
    throw error
  }
}

const readJson = async (fs: TavernFs, path: string): Promise<unknown> => {
  const bytes = await fs.readFile(path)
  try {
    return JSON.parse(decoder.decode(bytes))
  } catch (cause) {
    throw new Error(`Invalid JSON at ${path}`, { cause })
  }
}

const writeJson = async (writer: AtomicWriter, path: string, value: unknown): Promise<void> => {
  await writer.write(path, encoder.encode(`${JSON.stringify(value)}\n`))
}

const ensureDir = async (fs: TavernFs, path: string): Promise<void> => {
  const segments = splitPath(path)
  let current = ''
  for (const segment of segments) {
    current = current.length === 0 ? segment : `${current}/${segment}`
    await fs.mkdir(current)
  }
}

const characterPaths = (ctx: TavernContext, name: string): { png: string; json: string } => {
  const base = joinPath(ctx.root, 'characters', safeSegment(name, 'character name'))
  return { png: `${base}.png`, json: `${base}.json` }
}

const worldPath = (ctx: TavernContext, name: string): string =>
  joinPath(ctx.root, 'worlds', `${safeSegment(name, 'world name')}.json`)

const presetPath = (ctx: TavernContext, name: string): string =>
  joinPath(ctx.root, 'presets', `${safeSegment(name, 'preset name')}.json`)

const chatDir = (ctx: TavernContext, character: string): string =>
  joinPath(ctx.root, 'chats', safeSegment(character, 'character name'))

const chatPath = (ctx: TavernContext, character: string, chatId: string): string => {
  const valid = chatIdOf(chatId)
  return joinPath(chatDir(ctx, character), valid)
}

export const chatStoragePath = (
  ctx: TavernContext,
  character: string,
  chatId: string
): string => chatPath(ctx, character, chatId)

export const ensureTavernDirs = async (ctx: TavernContext): Promise<void> => {
  await ensureDir(ctx.fs, ctx.root)
  for (const name of ['characters', 'worlds', 'presets', 'chats', 'backups']) {
    await ensureDir(ctx.fs, joinPath(ctx.root, name))
  }
  const schemaPath = joinPath(ctx.root, 'schema.json')
  if ((await readOptional(ctx.fs, schemaPath)) === null) {
    await writeJson(ctx.writer, schemaPath, { version: 1 })
  }
}

export const readTavernState = async (ctx: TavernContext): Promise<TavernState> => {
  const bytes = await readOptional(ctx.fs, joinPath(ctx.root, 'state.json'))
  if (bytes === null) {
    return defaultTavernState()
  }
  const raw: unknown = JSON.parse(decoder.decode(bytes))
  if (raw === null || typeof raw !== 'object') {
    throw new Error('state.json must be an object')
  }
  const record = raw as Record<string, unknown>
  const stringField = (field: string): string =>
    typeof record[field] === 'string' ? (record[field] as string) : ''
  return {
    schemaVersion: 1,
    userName: stringField('userName').length === 0 ? 'User' : stringField('userName'),
    persona: stringField('persona'),
    activeCharacter: stringField('activeCharacter'),
    activeWorld: stringField('activeWorld'),
    activePreset: stringField('activePreset'),
    activeChat: stringField('activeChat'),
  }
}

export const writeTavernState = async (ctx: TavernContext, state: TavernState): Promise<void> => {
  await ensureTavernDirs(ctx)
  await writeJson(ctx.writer, joinPath(ctx.root, 'state.json'), state)
}

const decodeCardInput = (input: Uint8Array | Record<string, unknown>): CharacterCardIR => {
  if (input instanceof Uint8Array && !isPng(input)) {
    const raw: unknown = JSON.parse(decoder.decode(input))
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Character JSON must be an object')
    }
    return decodeCharacterCard(raw as Record<string, unknown>)
  }
  return decodeCharacterCard(input)
}

const toCharacterSummary = (card: CharacterCardIR, fileName: string): CharacterSummary => ({
  name: card.data.name,
  fileName,
  spec: `${card.spec}@${card.specVersion}`,
  creator: card.data.creator,
  tags: card.data.tags,
})

export const importCharacter = async (
  ctx: TavernContext,
  input: Uint8Array | Record<string, unknown>
): Promise<CharacterSummary> => {
  await ensureTavernDirs(ctx)
  const card = decodeCardInput(input)
  const name = safeSegment(card.data.name, 'character name')
  const paths = characterPaths(ctx, name)
  if (input instanceof Uint8Array && isPng(input)) {
    await ctx.writer.write(paths.png, input)
    try {
      await ctx.fs.unlink(paths.json)
    } catch (error) {
      if (!isMissing(error)) {
        throw error
      }
    }
    return toCharacterSummary(card, `${name}.png`)
  }
  await writeJson(ctx.writer, paths.json, encodeCharacterCardJson(card))
  try {
    await ctx.fs.unlink(paths.png)
  } catch (error) {
    if (!isMissing(error)) {
      throw error
    }
  }
  return toCharacterSummary(card, `${name}.json`)
}

export const readCharacter = async (
  ctx: TavernContext,
  name: string
): Promise<{ card: CharacterCardIR; fileName: string }> => {
  const paths = characterPaths(ctx, name)
  const png = await readOptional(ctx.fs, paths.png)
  if (png !== null) {
    return { card: decodeCharacterCard(png), fileName: `${name}.png` }
  }
  const json = await readOptional(ctx.fs, paths.json)
  if (json === null) {
    throw new Error(`Character not found: ${name}`)
  }
  return { card: decodeCardInput(json), fileName: `${name}.json` }
}

export const listCharacters = async (ctx: TavernContext): Promise<CharacterSummary[]> => {
  const names = await listNames(ctx.fs, joinPath(ctx.root, 'characters'))
  const seen = new Set<string>()
  const summaries: CharacterSummary[] = []
  for (const fileName of [...names].sort()) {
    const match = /^(.*)\.(png|json)$/.exec(fileName)
    if (match === null) {
      continue
    }
    const name = match[1] as string
    if (seen.has(name)) {
      continue
    }
    seen.add(name)
    const card = decodeCardInput(
      await ctx.fs.readFile(joinPath(ctx.root, 'characters', fileName))
    )
    summaries.push(toCharacterSummary(card, fileName))
  }
  return summaries
}

export const deleteCharacter = async (ctx: TavernContext, name: string): Promise<void> => {
  const paths = characterPaths(ctx, name)
  for (const path of [paths.png, paths.json]) {
    try {
      await ctx.fs.unlink(path)
    } catch (error) {
      if (!isMissing(error)) {
        throw error
      }
    }
  }
}

export interface CharacterExport {
  readonly fileName: string
  readonly bytes: Uint8Array
}

export const exportCharacter = async (
  ctx: TavernContext,
  name: string
): Promise<CharacterExport> => {
  const paths = characterPaths(ctx, name)
  const png = await readOptional(ctx.fs, paths.png)
  if (png !== null) {
    return { fileName: `${name}.png`, bytes: png }
  }
  const json = await readOptional(ctx.fs, paths.json)
  if (json === null) {
    throw new Error(`Character not found: ${name}`)
  }
  return { fileName: `${name}.json`, bytes: json }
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

export const exportPreset = async (
  ctx: TavernContext,
  name: string
): Promise<{ fileName: string; json: Record<string, unknown> }> => {
  const preset = await readPreset(ctx, name)
  return { fileName: `${name}.json`, json: serializePreset(preset) }
}

export const importWorld = async (
  ctx: TavernContext,
  name: string,
  raw: Record<string, unknown>
): Promise<WorldSummary> => {
  await ensureTavernDirs(ctx)
  const world = parseWorldInfoFile(name, raw)
  await writeJson(ctx.writer, worldPath(ctx, name), serializeWorldInfoFile(world))
  return { name: world.name, fileName: `${name}.json`, entryCount: world.entries.length }
}

export const readWorld = async (ctx: TavernContext, name: string): Promise<WorldBookIR> => {
  const raw = await readJson(ctx.fs, worldPath(ctx, name))
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`World book ${name} must be a JSON object`)
  }
  return parseWorldInfoFile(name, raw as Record<string, unknown>)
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
  await ctx.fs.unlink(worldPath(ctx, name))
}

export const importPreset = async (
  ctx: TavernContext,
  name: string,
  raw: Record<string, unknown>
): Promise<PresetSummary> => {
  await ensureTavernDirs(ctx)
  const preset = parsePreset(raw)
  await writeJson(ctx.writer, presetPath(ctx, name), serializePreset(preset))
  return { name, fileName: `${name}.json`, promptCount: preset.prompts.length }
}

export const readPreset = async (ctx: TavernContext, name: string): Promise<PresetIR> => {
  const raw = await readJson(ctx.fs, presetPath(ctx, name))
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new Error(`Preset ${name} must be a JSON object`)
  }
  return parsePreset(raw as Record<string, unknown>)
}

export const listPresets = async (ctx: TavernContext): Promise<PresetSummary[]> => {
  const names = await listNames(ctx.fs, joinPath(ctx.root, 'presets'))
  const summaries: PresetSummary[] = []
  for (const fileName of [...names].sort()) {
    if (!fileName.endsWith('.json')) {
      continue
    }
    const stem = fileName.slice(0, -'.json'.length)
    const preset = await readPreset(ctx, stem)
    summaries.push({ name: stem, fileName, promptCount: preset.prompts.length })
  }
  return summaries
}

export const deletePreset = async (ctx: TavernContext, name: string): Promise<void> => {
  await ctx.fs.unlink(presetPath(ctx, name))
}

export interface CreateChatOptions {
  readonly character: string
  readonly chatId: string
  readonly userName: string
  readonly preset: string
  readonly world: string
  readonly greetingIndex: number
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
        world: options.world,
        timedWorldInfo: {},
      },
    },
    messages: [message],
  }
  await ensureDir(ctx.fs, chatDir(ctx, options.character))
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

export const listChats = async (ctx: TavernContext, character: string): Promise<ChatSummary[]> => {
  const names = await listNames(ctx.fs, chatDir(ctx, character))
  const summaries: ChatSummary[] = []
  for (const fileName of [...names].sort()) {
    if (!fileName.endsWith('.jsonl')) {
      continue
    }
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
    try {
      await ctx.fs.unlink(path)
    } catch (error) {
      if (!isMissing(error)) {
        throw error
      }
    }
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