/**
 * Chat projection helpers shared by handlers that return a chat. Every handler
 * that returns a chat view goes through `storedChatView`, so the text the
 * transcript displays is computed in one place.
 */

import type { ChatLogIR, ChatMessage } from '@dsh-soulmojito/format'
import { RegexPlacement } from '@dsh-soulmojito/format'
import type { ChatSummaryView, ChatView } from '@dsc/contracts'
import { resolveChatWorlds } from '../chat-worlds.js'
import { resolveChatPresetName } from '../chat-preset.js'
import { lastSpeakerOf } from '../group-turn.js'
import type { HostLogger } from '../host-context.js'
import { createWarningSink, displayScripts, regexDeps, runRegexLayer } from '../regex-apply.js'
import { collectRegexScripts } from '../regex.js'
import { expandDisplayMacros } from '../macros.js'
import { stripMvuDisplayControl } from '../mvu.js'
import { readTavernState } from '../state.js'
import { findCharacterFile } from '../store.js'
import type { TavernContext } from '../store.js'
import { chatGroupSnapshotOf, toChatSummaryView, toChatView } from '../views.js'

/**
 * The card whose regex scripts apply to a chat. A group chat has no card of its
 * own, so the last speaker's scripts apply; before any reply, only the global
 * table does. A speaker whose card was deleted never makes the view fail.
 */
const regexOwnerOf = async (
  ctx: TavernContext,
  character: string,
  log: ChatLogIR,
  group: boolean
): Promise<string | null> => {
  if (!group) {
    return character
  }
  const speaker = lastSpeakerOf(log)
  if (speaker === null) {
    return null
  }
  try {
    return (await findCharacterFile(ctx, speaker)) === null ? null : speaker
  } catch {
    // A malformed member name or an unreadable card only costs the view its card scripts.
    return null
  }
}

/**
 * Projects the chat as stored, with the world files that apply to it. The
 * display text of every message is its stored text after the display-layer
 * regex scripts ran; what is stored and sent never changes.
 */
export const storedChatView = async (
  logger: HostLogger,
  ctx: TavernContext,
  character: string,
  chatId: string,
  log: ChatLogIR
): Promise<ChatView> => {
  const state = await readTavernState(ctx)
  const collectionWarnings: string[] = []
  const scripts = await collectRegexScripts(
    ctx,
    await regexOwnerOf(ctx, character, log, chatGroupSnapshotOf(log.header.chat_metadata) !== null),
    resolveChatPresetName(log.header.chat_metadata, state.activePreset),
    (message) => {
      collectionWarnings.push(message)
    }
  )
  const display = displayScripts(scripts)
  const skipped = createWarningSink()
  const deps = regexDeps(null, skipped)
  const displayTexts = new Map<ChatMessage, string>()
  const userName = state.userName.trim() === '' ? log.header.user_name : state.userName
  for (const [index, message] of log.messages.entries()) {
    const applied =
      display.length === 0
        ? message.mes
        : runRegexLayer(message.mes, display, RegexPlacement.AI_OUTPUT, deps, log.messages.length - 1 - index)
    displayTexts.set(
      message,
      stripMvuDisplayControl(expandDisplayMacros(applied, userName, log.header.character_name))
    )
  }
  const view = toChatView(character, chatId, log, {
    displayTextOf: (message) => displayTexts.get(message) ?? message.mes,
    worlds: resolveChatWorlds(state, log.header.chat_metadata),
  })
  for (const message of new Set([...collectionWarnings, ...skipped.messages()])) {
    logger.warn('chat_view.regex_script_skipped', { character, chatId, message })
  }
  return view
}

/** The chat list row of one stored chat. */
export const storedChatSummary = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  log: ChatLogIR
): Promise<ChatSummaryView> =>
  toChatSummaryView(character, chatId, log, resolveChatWorlds(await readTavernState(ctx), log.header.chat_metadata))
