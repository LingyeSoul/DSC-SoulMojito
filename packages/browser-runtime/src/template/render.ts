import type { PresetIR, WorldBookIR } from '@dsh-soulmojito/format'
import { isRecord } from '@dsc/contracts'
import type { TavernSandboxWrite, TavernTemplatePayload } from '@dsc/contracts'
import { mutateChatMetadata } from '../tavern/metadata.js'
import { listPresets, listWorlds, readCharacter, readChat, readPreset, readWorld } from '../tavern/store.js'
import type { TavernContext } from '../tavern/store.js'
import { compileTemplateBody } from './syntax.js'
import { protectTemplateBlocks, renderPreparedTemplate } from './runtime.js'

export interface ChatTemplateInput {
  readonly code: string
  readonly context: Readonly<Record<string, unknown>>
  readonly character: string
  readonly chatId: string
}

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

const worldEntriesOf = (worlds: readonly WorldBookIR[]): TavernTemplatePayload['worlds'] =>
  worlds.flatMap((world) =>
    world.entries.map((entry) => ({
      book: world.name,
      uid: entry.uid,
      comment: entry.comment,
      content: entry.content,
    }))
  )

const presetPromptsOf = (presets: readonly PresetIR[]): TavernTemplatePayload['presets'] =>
  presets.flatMap((preset) =>
    preset.prompts.flatMap((prompt) =>
      'content' in prompt && typeof prompt.content === 'string'
        ? [{ name: prompt.name, content: prompt.content }]
        : []
    )
  )

/**
 * Gathers the data-only payload an EJS render needs. The card frontend iframe
 * can request it through `template.prepare` and evaluate the body locally, so
 * the card HTML and all its scripts share one sandboxed iframe.
 */
export const prepareChatTemplate = async (
  ctx: TavernContext,
  input: ChatTemplateInput
): Promise<TavernTemplatePayload> => {
  const { card } = await readCharacter(ctx, input.character)
  const chatVariables = await readChatVariables(ctx, input.character, input.chatId)
  const globalVariables = await readGlobalVariables(ctx)
  // `getwi` / `getpreset` are optional helpers: a template that never mentions
  // them must not fail because an unrelated preset or world book is malformed.
  const worlds = input.code.includes('getwi')
    ? await Promise.all((await listWorlds(ctx)).map((entry) => readWorld(ctx, entry.name)))
    : []
  const presets = input.code.includes('getpreset')
    ? await Promise.all(
        (await listPresets(ctx)).map((entry) => readPreset(ctx, entry.name))
      )
    : []
  const values: Record<string, unknown> = {
    ...input.context,
    character: card.data,
    char: card.data.name,
    user: isRecord(input.context['user']) ? input.context['user'] : input.context['userName'],
  }
  return {
    body: compileTemplateBody(protectTemplateBlocks(input.code)),
    where: 'template.render',
    values,
    variables: chatVariables,
    globalVariables,
    worlds: worldEntriesOf(worlds),
    presets: presetPromptsOf(presets),
    character: card.data,
    characterName: card.data.name,
    allowWrites: true,
  }
}

/** Persists writes returned by an iframe evaluation; later writes win. */
export const applyChatTemplateWrites = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  writes: readonly TavernSandboxWrite[]
): Promise<number> => {
  const chatWrites = new Map<string, unknown>()
  const globalWrites = new Map<string, unknown>()
  for (const write of writes) {
    if (write.scope === 'chat') {
      chatWrites.set(write.name, write.value)
    } else {
      globalWrites.set(write.name, write.value)
    }
  }
  if (chatWrites.size > 0) {
    await Promise.all(
      [...chatWrites].map(([name, value]) => setChatVariable(ctx, character, chatId, name, value))
    )
  }
  if (globalWrites.size > 0) {
    const current = await readGlobalVariables(ctx)
    await writeGlobalVariables(ctx, { ...current, ...Object.fromEntries(globalWrites) })
  }
  return chatWrites.size + globalWrites.size
}

/**
 * Renders a preset prompt's EJS for the editor preview. A preview is read-only:
 * the generation path renders the same prompts with writes disabled, so a body
 * that calls `setvar` fails there and must fail here identically instead of
 * persisting variables the user never applied.
 */
export const renderChatTemplate = async (
  ctx: TavernContext,
  input: ChatTemplateInput
): Promise<{ readonly text: string }> => {
  const payload = await prepareChatTemplate(ctx, input)
  const result = await renderPreparedTemplate(payload)
  if (result.writes.length > 0) {
    throw new Error('this template writes variables; a preview cannot apply them')
  }
  return { text: result.text }
}
