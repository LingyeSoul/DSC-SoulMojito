/**
 * Message handlers: edits and structural changes to single messages.
 */

import type { TavernParams } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import {
  boolean,
  decode,
  integer,
  jsonObject,
  nonEmptyString,
  nullable,
  object,
  rawObject,
  string,
} from '../../protocol/decode.js'
import {
  deleteMessage,
  editMessage,
  rotateMessages,
  replaceMessageVariables,
  setMessageHidden,
  moveMessage,
  moveMessageTo,
  mutateChatLog,
} from '../chat-actions.js'
import { isMvuPlainObject } from '../mvu-guard.js'
import {
  type MvuJsonObject,
  type MvuReceipt,
  mvuReceiptsOf,
  replaceMvuVariables,
  retryMvuSettlement,
  undoMvuSettlement,
  withMvuReceipts,
} from '../mvu.js'
import { readTavernState } from '../state.js'
import { appendMessage, readCharacter, readChat } from '../store.js'
import { chatGroupSnapshotOf } from '../views.js'
import type { TavernHandlerTable } from './context.js'
import { storedChatView } from './project.js'
import { messageSchema, moveSchema, setHiddenSchema } from './schemas.js'

const editSchema: Decoder<TavernParams<'message.edit'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  messageIndex: integer(0, null),
  text: string,
  swipeIndex: nullable(integer(0, null)),
})

const addSchema: Decoder<TavernParams<'message.add'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  text: nonEmptyString,
  isUser: boolean,
  isSystem: boolean,
})

const messageVariablesSchema: Decoder<TavernParams<'message.variables.replace'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  messageIndex: integer(0, null),
  variables: jsonObject,
})

const chatTargetSchema: Decoder<{ readonly character: string; readonly chatId: string }> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
})

const mvuRetrySchema: Decoder<TavernParams<'chat.mvuRetry'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  messageIndex: nullable(integer(0, null)),
})

const mvuReplaceSchema: Decoder<TavernParams<'chat.mvuReplace'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  statData: rawObject,
})

const moveToSchema: Decoder<TavernParams<'message.moveTo'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  messageIndex: integer(0, null),
  targetIndex: integer(null, null),
})

const rotateSchema: Decoder<TavernParams<'chat.rotateMessages'>> = object({
  character: nonEmptyString,
  chatId: nonEmptyString,
  begin: integer(null, null),
  middle: integer(null, null),
  end: integer(null, null),
})

/** `chat_metadata` after an MVU write: the tree is dropped when empty, the ring keeps other mvu fields. */
const mvuMetadataOf = (
  metadata: Readonly<Record<string, unknown>>,
  variables: MvuJsonObject,
  receipts: readonly MvuReceipt[]
): Record<string, unknown> => {
  const next: Record<string, unknown> = { ...metadata, mvu: withMvuReceipts(metadata, receipts) }
  if (Object.keys(variables).length === 0) {
    delete next['variables']
  } else {
    next['variables'] = variables
  }
  return next
}

/** The message index a retry re-settles: the explicit one, else the last assistant floor. */
const retryTargetOf = (
  messages: readonly { readonly is_user: boolean; readonly is_system: boolean }[],
  requested: number | null
): number => {
  if (requested !== null) {
    if (messages[requested] === undefined) {
      throw new Error(`message index ${requested} is out of range (0..${messages.length - 1})`)
    }
    return requested
  }
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index]!
    if (!message.is_user && !message.is_system) {
      return index
    }
  }
  throw new Error('MVU retry needs an assistant reply in this chat')
}

export const messageHandlers: TavernHandlerTable = {
  'message.edit': async (ctx, params, deps) => {
    const { character, chatId, messageIndex, text, swipeIndex } = decode(
      params,
      editSchema,
      'message.edit.params'
    )
    const log = await editMessage(ctx, character, chatId, messageIndex, text, swipeIndex)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'message.variables.replace': async (ctx, params) => {
    const { character, chatId, messageIndex, variables } = decode(
      params,
      messageVariablesSchema,
      'message.variables.replace.params'
    )
    return { variables: await replaceMessageVariables(ctx, character, chatId, messageIndex, variables) }
  },
  'message.delete': async (ctx, params, deps) => {
    const { character, chatId, messageIndex } = decode(params, messageSchema, 'message.delete.params')
    const log = await deleteMessage(ctx, character, chatId, messageIndex)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'message.setHidden': async (ctx, params, deps) => {
    const { character, chatId, messageIndex, hidden } = decode(params, setHiddenSchema, 'message.setHidden.params')
    const log = await setMessageHidden(ctx, character, chatId, messageIndex, hidden)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'message.move': async (ctx, params, deps) => {
    const { character, chatId, messageIndex, delta } = decode(params, moveSchema, 'message.move.params')
    const log = await moveMessage(ctx, character, chatId, messageIndex, delta)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'message.moveTo': async (ctx, params, deps) => {
    const { character, chatId, messageIndex, targetIndex } = decode(params, moveToSchema, 'message.moveTo.params')
    const log = await moveMessageTo(ctx, character, chatId, messageIndex, targetIndex)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.rotateMessages': async (ctx, params, deps) => {
    const { character, chatId, begin, middle, end } = decode(params, rotateSchema, 'chat.rotateMessages.params')
    const log = await rotateMessages(ctx, character, chatId, begin, middle, end)
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'message.add': async (ctx, params, deps) => {
    const { character, chatId, text, isUser, isSystem } = decode(params, addSchema, 'message.add.params')
    if (isUser && isSystem) {
      throw new Error('message.add: a message cannot be both a user message and a system message')
    }
    const state = await readTavernState(ctx)
    const current = await readChat(ctx, character, chatId)
    const characterName =
      chatGroupSnapshotOf(current.header.chat_metadata) === null
        ? (await readCharacter(ctx, character)).card.data.name
        : current.header.character_name
    const log = await appendMessage(ctx, {
      character,
      chatId,
      text,
      isUser,
      isSystem,
      userName: state.userName,
      characterName,
    })
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.variableTree': async (ctx, params) => {
    const { character, chatId } = decode(params, chatTargetSchema, 'chat.variableTree.params')
    const log = await readChat(ctx, character, chatId)
    const variables = log.header.chat_metadata['variables']
    return { variables: isMvuPlainObject(variables) ? variables : {} }
  },
  'chat.mvuReplace': async (ctx, params, deps) => {
    const { character, chatId, statData } = decode(params, mvuReplaceSchema, 'chat.mvuReplace.params')
    const { card } = await readCharacter(ctx, character)
    const state = await readTavernState(ctx)
    let guarded: Readonly<Record<string, unknown>> = statData
    const log = await mutateChatLog(ctx, character, chatId, (current) => {
      const metadata = current.header.chat_metadata
      const replacement = replaceMvuVariables({
        statData,
        variables: metadata['variables'],
        receipts: mvuReceiptsOf(metadata),
        card,
        initialVariables: metadata['initial_variables'],
        allowRuleScripts: state.allowMvuRuleScripts,
        turnKey: String(current.messages.length - 1),
        at: new Date().toISOString(),
      })
      const stat = replacement.variables['stat_data']
      guarded = isMvuPlainObject(stat) ? stat : {}
      return {
        header: {
          ...current.header,
          chat_metadata: mvuMetadataOf(metadata, replacement.variables, replacement.receipts),
        },
        messages: current.messages,
      }
    })
    return { chat: await storedChatView(deps.logger, ctx, character, chatId, log), statData: guarded }
  },
  'chat.mvuUndo': async (ctx, params, deps) => {
    const { character, chatId } = decode(params, chatTargetSchema, 'chat.mvuUndo.params')
    const { card } = await readCharacter(ctx, character)
    const log = await mutateChatLog(ctx, character, chatId, (current) => {
      const metadata = current.header.chat_metadata
      const settlement = undoMvuSettlement({
        variables: metadata['variables'],
        receipts: mvuReceiptsOf(metadata),
        card,
        initialVariables: metadata['initial_variables'],
        at: new Date().toISOString(),
      })
      return {
        header: {
          ...current.header,
          chat_metadata: mvuMetadataOf(metadata, settlement.variables, settlement.receipts),
        },
        messages: current.messages,
      }
    })
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
  'chat.mvuRetry': async (ctx, params, deps) => {
    const { character, chatId, messageIndex } = decode(params, mvuRetrySchema, 'chat.mvuRetry.params')
    const { card } = await readCharacter(ctx, character)
    const state = await readTavernState(ctx)
    const log = await mutateChatLog(ctx, character, chatId, (current) => {
      const metadata = current.header.chat_metadata
      const index = retryTargetOf(current.messages, messageIndex)
      const message = current.messages[index]!
      const settlement = retryMvuSettlement({
        text: message.mes,
        variables: metadata['variables'],
        card,
        turnKey: String(index),
        at: new Date().toISOString(),
        receipts: mvuReceiptsOf(metadata),
        initialVariables: metadata['initial_variables'],
        allowRuleScripts: state.allowMvuRuleScripts,
        messageIndex: index,
      })
      return {
        header: {
          ...current.header,
          chat_metadata: mvuMetadataOf(metadata, settlement.variables, settlement.receipts),
        },
        messages: current.messages,
      }
    })
    return storedChatView(deps.logger, ctx, character, chatId, log)
  },
}
