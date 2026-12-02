/**
 * The macro bindings every expansion of a chat shares: the card, the history,
 * the variables. A request adds its world info outlets and token numbers on top.
 */

import type { CardDataIR, ChatMessage } from '@dsh-soulmojito/format'
import { createMacroEngine } from '@dsh-soulmojito/macros'
import type { MacroEngine, MacroEngineInit, VariableMap } from '@dsh-soulmojito/macros'
import { cryptoRandom } from './rng.js'

/** `{{charDepthPrompt}}` reads the card's `extensions.depth_prompt.prompt`. */
export const cardDepthPrompt = (data: CardDataIR): string => {
  const depthPrompt = data.extensions['depth_prompt']
  if (typeof depthPrompt !== 'object' || depthPrompt === null || Array.isArray(depthPrompt)) {
    return ''
  }
  const prompt = (depthPrompt as Readonly<Record<string, unknown>>)['prompt']
  return typeof prompt === 'string' ? prompt : ''
}

export interface ChatMacroInit {
  readonly card: CardDataIR
  readonly userName: string
  /** The persona description behind `{{persona}}`. */
  readonly persona: string
  /** The messages the history macros read, oldest first. */
  readonly messages: readonly ChatMessage[]
  readonly localVariables: VariableMap
  readonly globalVariables: VariableMap
  readonly chatId: string
}

/** The engine settings of a chat; an outlet or a history binding that does not exist stays literal or empty. */
export const chatMacroInit = (init: ChatMacroInit): MacroEngineInit => {
  const newestFirst = [...init.messages].reverse()
  const lastUser = newestFirst.find((message) => message.is_user)
  const lastChar = newestFirst.find((message) => !message.is_user && !message.is_system)
  const last = init.messages.at(-1)
  return {
    char: init.card.name,
    user: init.userName,
    persona: init.persona,
    card: {
      description: init.card.description,
      personality: init.card.personality,
      scenario: init.card.scenario,
      mesExample: init.card.mesExample,
      systemPrompt: init.card.systemPrompt,
      postHistoryInstructions: init.card.postHistoryInstructions,
      creatorNotes: init.card.creatorNotes,
      charDepthPrompt: cardDepthPrompt(init.card),
    },
    lastMessage: last?.mes ?? '',
    lastUserMessage: lastUser?.mes ?? '',
    lastCharMessage: lastChar?.mes ?? '',
    lastMessageId: init.messages.length - 1,
    chatId: init.chatId,
    local: init.localVariables,
    global: init.globalVariables,
    rng: cryptoRandom,
  }
}

export interface RequestMacroInit extends ChatMacroInit {
  /** Activated world info outlet texts, by outlet name. */
  readonly outlets: Readonly<Record<string, string>>
  readonly runtime: {
    readonly model: string
    readonly maxContextTokens: number
    readonly maxResponseTokens: number
  }
}

/**
 * The identity macros the transcript must show resolved. Request-time
 * expansion still runs the full engine; the displayed copy only needs the
 * speaker names, not prompt-side outlets or request budgets.
 */
export const expandDisplayMacros = (text: string, userName: string, charName: string): string =>
  text
    .replace(/\{\{user\}\}/gi, () => userName)
    .replace(/\{\{char\}\}/gi, () => charName)

/** The engine of one request: the chat bindings plus `{{outlet::Name}}` and the token numbers of the request. */
export const createRequestMacros = (init: RequestMacroInit): MacroEngine =>
  createMacroEngine({
    ...chatMacroInit(init),
    ...(Object.keys(init.outlets).length === 0 ? {} : { outlets: init.outlets }),
    model: init.runtime.model,
    maxContextTokens: init.runtime.maxContextTokens,
    maxResponseTokens: init.runtime.maxResponseTokens,
  })
