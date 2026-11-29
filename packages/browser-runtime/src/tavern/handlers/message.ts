/**
 * Message handlers: edits and structural changes to single messages.
 */

import type { TavernParams } from '@dsc/contracts'
import type { Decoder } from '../../protocol/decode.js'
import { boolean, decode, nonEmptyString, nullable, integer, object, string } from '../../protocol/decode.js'
import { deleteMessage, editMessage, setMessageHidden, moveMessage } from '../chat-actions.js'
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
}
