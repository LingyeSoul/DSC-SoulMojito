import type { CharacterCardIR, PresetIR, WorldBookIR } from '@dsh-soulmojito/format'
import { mutateChatMetadata } from '../tavern/metadata.js'
import { listPresets, listWorlds, readCharacter, readChat, readPreset, readWorld } from '../tavern/store.js'
import type { TavernContext } from '../tavern/store.js'
import { renderTemplate } from './runtime.js'

export interface ChatTemplateInput {
  readonly code: string
  readonly context: Readonly<Record<string, unknown>>
  readonly character: string
  readonly chatId: string
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const globalVariablesPath = (ctx: TavernContext): string => `${ctx.root}/global-vars.json`

const readGlobalVariables = async (ctx: TavernContext): Promise<Record<string, unknown>> => {
  try {
    const bytes = await ctx.fs.readFile(globalVariablesPath(ctx))
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes))
    return isRecord(parsed) ? { ...parsed } : {}
  } catch (error) {
    if (error instanceof Error && (error.name === 'NotFoundError' || error.name === 'ENOENT')) {
      return {}
    }
    throw error
  }
}

const writeGlobalVariables = async (
  ctx: TavernContext,
  variables: Record<string, unknown>
): Promise<void> => {
  await ctx.fs.mkdir(ctx.root)
  await ctx.writer.write(globalVariablesPath(ctx), new TextEncoder().encode(JSON.stringify(variables)))
}

const readChatVariables = async (
  ctx: TavernContext,
  character: string,
  chatId: string
): Promise<Record<string, unknown>> => {
  if (chatId === '') {
    return {}
  }
  const log = await readChat(ctx, character, chatId)
  return isRecord(log.header.chat_metadata['variables'])
    ? { ...log.header.chat_metadata['variables'] }
    : {}
}

const setChatVariable = (
  ctx: TavernContext,
  character: string,
  chatId: string,
  name: string,
  value: unknown
): Promise<void> => {
  if (chatId === '') {
    return Promise.reject(new Error('Chat-scoped template variables require an open chat'))
  }
  return mutateChatMetadata(ctx, character, chatId, (metadata) => ({
    ...metadata,
    variables: {
      ...(isRecord(metadata['variables']) ? metadata['variables'] : {}),
      [name]: value,
    },
  })).then(() => undefined)
}

const worldEntry = (worlds: readonly WorldBookIR[], title: unknown, book: unknown): string => {
  const selected =
    typeof book === 'string' && book.trim() !== ''
      ? worlds.filter((world) => world.name === book)
      : worlds
  for (const world of selected) {
    const found = world.entries.find((entry) => {
      if (typeof title === 'number') {
        return entry.uid === title
      }
      return entry.comment === String(title)
    })
    if (found !== undefined) {
      return found.content
    }
  }
  return ''
}

const presetPrompt = (presets: readonly PresetIR[], name: unknown): unknown => {
  for (const preset of presets) {
    const prompt = preset.prompts.find((entry) => entry.name === String(name))
    if (prompt !== undefined && 'content' in prompt) {
      return { name: prompt.name, content: prompt.content }
    }
  }
  return null
}

/** Renders JSR/ST EJS against the current card and chat; writes are flushed before returning. */
export const renderChatTemplate = async (
  ctx: TavernContext,
  input: ChatTemplateInput
): Promise<{ readonly text: string }> => {
  const { card } = await readCharacter(ctx, input.character)
  const chatVariables = await readChatVariables(ctx, input.character, input.chatId)
  const globalVariables = await readGlobalVariables(ctx)
  const worlds = await Promise.all((await listWorlds(ctx)).map((entry) => readWorld(ctx, entry.name)))
  const presets = await Promise.all(
    (await listPresets(ctx)).map((entry) => readPreset(ctx, entry.name))
  )
  const writes: Promise<void>[] = []
  const env: Record<string, unknown> = { ...input.context }

  env['getvar'] = (key: unknown): unknown => chatVariables[String(key)]
  env['setvar'] = (key: unknown, value: unknown): unknown => {
    const name = String(key)
    chatVariables[name] = value
    writes.push(setChatVariable(ctx, input.character, input.chatId, name, value))
    return value
  }
  env['getglobalvar'] = (key: unknown): unknown => globalVariables[String(key)]
  env['setglobalvar'] = (key: unknown, value: unknown): unknown => {
    globalVariables[String(key)] = value
    writes.push(writeGlobalVariables(ctx, globalVariables))
    return value
  }
  env['getwi'] = (title: unknown, book: unknown): string => worldEntry(worlds, title, book)
  env['getchar'] = (name: unknown): CharacterCardIR['data'] | null => {
    const target = typeof name === 'string' && name !== '' && name !== 'current' ? name : input.character
    return target === input.character ? card.data : null
  }
  env['getpreset'] = (name: unknown): unknown => presetPrompt(presets, name)
  env['character'] = card.data
  env['char'] = card.data.name
  env['user'] = isRecord(input.context['user']) ? input.context['user'] : input.context['userName']

  let text: string
  try {
    text = await renderTemplate(input.code, env, { where: 'template.render' })
  } finally {
    await Promise.all(writes)
  }
  return { text }
}