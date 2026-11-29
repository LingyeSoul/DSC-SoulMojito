import type { AgentTool } from '@earendil-works/pi-agent-core'
import type { ChatLogIR } from '@dsh-soulmojito/format'
import type { StreamChatOptions, StreamChatResult } from './generate.js'
import { streamChatCompletion } from './generate.js'
import type { AppendMessageOptions, TavernContext } from './store.js'
import { appendMessage, readChat } from './store.js'
import { createTavernTools } from './tools.js'

export interface HostLogger {
  info(event: string, fields: Readonly<Record<string, unknown>>): void
  warn(event: string, fields: Readonly<Record<string, unknown>>): void
  error(event: string, fields: Readonly<Record<string, unknown>>): void
}

/** Structured logger; callers must not pass API keys or message bodies. */
export const createConsoleLogger = (scope: string): HostLogger => ({
  info: (event, fields) => console.info(`[${scope}]`, event, fields),
  warn: (event, fields) => console.warn(`[${scope}]`, event, fields),
  error: (event, fields) => console.error(`[${scope}]`, event, fields),
})

/** The browser subset of the DSH plugin host used by the Tavern RPC layer. */
export interface BrowserPluginContext {
  readonly llm: {
    stream(options: StreamChatOptions): Promise<StreamChatResult>
  }
  readonly sessions: {
    read(character: string, chatId: string): Promise<ChatLogIR>
    append(options: AppendMessageOptions): Promise<ChatLogIR>
  }
  readonly tools: (character: string, chatId: string) => readonly AgentTool<object>[]
  readonly logger: HostLogger
}

export const createBrowserPluginContext = (
  ctx: TavernContext,
  logger: HostLogger
): BrowserPluginContext => ({
  llm: {
    stream: (options) => streamChatCompletion(options),
  },
  sessions: {
    read: (character, chatId) => readChat(ctx, character, chatId),
    append: (options) => appendMessage(ctx, options),
  },
  tools: (character, chatId) => createTavernTools(ctx, character, chatId, character),
  logger,
})