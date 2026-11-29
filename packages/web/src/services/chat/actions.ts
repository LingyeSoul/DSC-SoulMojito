import type {
  ChatMemoryView,
  ChatNotesView,
  ChatSummaryView,
  ChatVariableValue,
  ChatView,
  PromptViewRecord,
  PromptViewSummary,
  ScriptGenerationRequest,
} from '@dsc/contracts'
import { showToast } from '../../components/base/toastState.js'
import type { TranslationKey } from '../../i18n/index.js'
import { downloadBytes } from '../../utils/download.js'
import { readFileBytes } from '../../utils/files.js'
import { omit } from '../../utils/records.js'
import { getAgentProvider } from '../provider.js'
import { tavernRpc } from '../tavern/rpc.js'
import { reportError } from './report.js'
import { sessionIdOf, useChatStore } from './state.js'
import { applyChat, dropChatSummary, refreshChatList, upsertChatSummary } from './workspace.js'

const COMPACTION_KEEP_RECENT = 20
const COMPACTION_MAX_TOKENS = 600

const { getState: get, setState: set } = useChatStore

/** One chat of one character. */
export interface ChatTarget {
  readonly character: string
  readonly chatId: string
}

/** The open chat; null on a start screen. */
export const getOpenTarget = (): ChatTarget | null => {
  const character = get().activeCharacter
  const sessionId = get().activeId
  if (character === null || sessionId === null) {
    return null
  }
  const chatId = sessionId.slice(sessionId.indexOf('\u0000') + 1)
  return chatId === '' ? null : { character, chatId }
}

/** Runs a mutation on the open chat and stores the chat it returns. */
const mutateChat = async (
  action: TranslationKey,
  run: (target: ChatTarget) => Promise<ChatView>
): Promise<boolean> => {
  const target = getOpenTarget()
  if (target === null) {
    return false
  }
  try {
    applyChat(await run(target))
    return true
  } catch (error) {
    reportError(action, error)
    return false
  }
}

/** Runs a chat-level action that yields a list row, then refreshes the list. */
const copyChat = async (
  action: TranslationKey,
  target: ChatTarget,
  run: () => Promise<ChatSummaryView>
): Promise<ChatSummaryView | null> => {
  try {
    const summary = await run()
    await refreshChatList(target.character)
    return summary
  } catch (error) {
    reportError(action, error)
    return null
  }
}

/* ------------------------------ messages ------------------------------ */

export const editMessage = (
  messageIndex: number,
  text: string,
  swipeIndex: number | null
): Promise<boolean> =>
  mutateChat('actionSaveMessage', (target) =>
    tavernRpc.call('message.edit', { ...target, messageIndex, text, swipeIndex })
  )

export const deleteMessage = (messageIndex: number): Promise<boolean> =>
  mutateChat('actionDeleteMessage', (target) =>
    tavernRpc.call('message.delete', { ...target, messageIndex })
  )

export const setMessageHidden = (messageIndex: number, hidden: boolean): Promise<boolean> =>
  mutateChat('actionUpdateMessage', (target) =>
    tavernRpc.call('message.setHidden', { ...target, messageIndex, hidden })
  )

export const moveMessage = (messageIndex: number, delta: -1 | 1): Promise<boolean> =>
  mutateChat('actionUpdateMessage', (target) =>
    tavernRpc.call('message.move', { ...target, messageIndex, delta })
  )

/** Selects another version of a reply. */
export const selectSwipe = (messageIndex: number, swipeIndex: number): Promise<boolean> =>
  mutateChat('actionSwitchSwipe', (target) =>
    tavernRpc.call('chat.swipe', { ...target, messageIndex, swipeIndex })
  )

/** Switches the opening message to another greeting. */
export const switchGreeting = (swipeIndex: number): Promise<boolean> =>
  mutateChat('actionUpdateMessage', (target) => tavernRpc.call('chat.greeting', { ...target, swipeIndex }))

/* -------------------------------- chat -------------------------------- */

export const saveNotes = (notes: ChatNotesView): Promise<boolean> =>
  mutateChat('actionSaveNotes', (target) => tavernRpc.call('chat.notes', { ...target, notes }))

export const setChatPreset = (preset: string): Promise<boolean> =>
  mutateChat('actionSaveBindings', (target) => tavernRpc.call('chat.preset', { ...target, preset }))

export const setChatWorlds = (worlds: readonly string[]): Promise<boolean> =>
  mutateChat('actionSaveBindings', (target) => tavernRpc.call('chat.worlds', { ...target, worlds }))

/** Switches the open chat between the plain ST completion and the managed Agent. */
export const setAgentMode = (enabled: boolean): Promise<boolean> =>
  mutateChat('actionSaveBindings', (target) => tavernRpc.call('chat.agentMode', { ...target, enabled }))

/** Replaces every chat-scoped variable; the stored chat is what the context tab shows next. */
export const setChatVariables = (
  variables: Readonly<Record<string, ChatVariableValue>>
): Promise<boolean> =>
  mutateChat('actionSaveContext', (target) => tavernRpc.call('chat.variables', { ...target, variables }))

/** Replaces every chat-scoped memory; the stored chat is what the context tab shows next. */
export const setChatMemories = (memories: readonly ChatMemoryView[]): Promise<boolean> =>
  mutateChat('actionSaveContext', (target) => tavernRpc.call('chat.memories', { ...target, memories }))

/** Restores the newest un-undone MVU settlement to its before values. */
export const undoMvuSettlement = (): Promise<boolean> =>
  mutateChat('actionUpdateMessage', (target) => tavernRpc.call('chat.mvuUndo', target))

/** Re-settles the last assistant reply's variable patch against the current tree. */
export const retryMvuSettlement = (): Promise<boolean> =>
  mutateChat('actionUpdateMessage', (target) =>
    tavernRpc.call('chat.mvuRetry', { ...target, messageIndex: null })
  )

/** Replaces everything but the latest messages with a summary stored on the chat. */
export const compactChat = async (): Promise<boolean> => {
  const target = getOpenTarget()
  const provider = getAgentProvider()
  if (target === null) {
    return false
  }
  if (provider === null) {
    showToast({ key: 'providerMissing', type: 'error' })
    return false
  }
  try {
    const result = await tavernRpc.call('chat.compact', {
      ...target,
      provider,
      keepRecent: COMPACTION_KEEP_RECENT,
      maxTokens: COMPACTION_MAX_TOKENS,
    })
    applyChat(result.chat)
    return true
  } catch (error) {
    reportError('actionCompactChat', error)
    return false
  }
}

export const renameChat = async (target: ChatTarget, title: string): Promise<boolean> => {
  try {
    upsertChatSummary(await tavernRpc.call('chat.rename', { ...target, title }))
    return true
  } catch (error) {
    reportError('actionRenameChat', error)
    return false
  }
}

export const deleteChat = async (target: ChatTarget): Promise<boolean> => {
  const { character, chatId } = target
  try {
    await tavernRpc.call('chat.delete', target)
    dropChatSummary(character, chatId)
    const sessionId = sessionIdOf(character, chatId)
    // A chat that failed to load carries an error entry; deleting it must take that along too.
    set((state) => ({
      chats: omit(state.chats, (key) => key === sessionId),
      chatErrors: omit(state.chatErrors, (key) => key === sessionId),
      ...(state.activeId === sessionId ? { activeId: null } : {}),
    }))
    return true
  } catch (error) {
    reportError('actionDeleteChat', error)
    return false
  }
}

/** Copies the whole chat into a new chat. */
export const duplicateChat = (target: ChatTarget): Promise<ChatSummaryView | null> =>
  copyChat('actionDuplicateChat', target, () => tavernRpc.call('chat.duplicate', target))

/** Copies the chat up to one message into a new chat that links back to this one. */
export const branchChat = (
  target: ChatTarget,
  messageIndex: number
): Promise<ChatSummaryView | null> =>
  copyChat('actionBranchChat', target, () =>
    tavernRpc.call('chat.branch', { ...target, messageIndex })
  )

/** Snapshots the whole chat as a checkpoint that links back to this one. */
export const checkpointChat = (target: ChatTarget): Promise<ChatSummaryView | null> =>
  copyChat('actionCheckpointChat', target, () => tavernRpc.call('chat.checkpoint', target))

export const exportChat = async (target: ChatTarget): Promise<boolean> => {
  try {
    const file = await tavernRpc.call('chat.export', target)
    downloadBytes(file.fileName, file.bytes, 'application/x-ndjson')
    return true
  } catch (error) {
    reportError('actionExportChat', error)
    return false
  }
}

export const importChat = async (character: string, file: File): Promise<ChatSummaryView | null> => {
  try {
    const summary = await tavernRpc.call('chat.import', {
      character,
      bytes: await readFileBytes(file),
    })
    await refreshChatList(character)
    return summary
  } catch (error) {
    reportError('actionImportChat', error)
    return null
  }
}

export interface ScriptRun {
  /** False when there is no open chat or the script failed; the cause of a failure is already reported. */
  readonly ok: boolean
  /** The generation the script asked for; null when it asked for none or did not run. */
  readonly generation: ScriptGenerationRequest | null
}

/**
 * Runs one STscript line on the open chat. A generation the script asks for is
 * returned for the caller to start as a streaming request.
 */
export const runScript = async (command: string): Promise<ScriptRun> => {
  const target = getOpenTarget()
  if (target === null) {
    return { ok: false, generation: null }
  }
  try {
    const result = await tavernRpc.call('script.slash', { command, ...target })
    if (result.chat !== null) {
      applyChat(result.chat)
    }
    if (result.output.trim() !== '') {
      showToast(result.output)
    }
    return { ok: true, generation: result.generation }
  } catch (error) {
    reportError('actionRunScript', error)
    return { ok: false, generation: null }
  }
}

/* ------------------------------- prompt view ------------------------------- */

/** What a preset prompt's EJS rendered to, or why it could not be rendered. */
export interface TemplatePreviewResult {
  /** False when no chat is open; the runtime needs a card and a chat, so nothing was sent. */
  readonly rendered: boolean
  readonly text: string
  /** The runtime's own render error, shown inline by the editor. */
  readonly error: string | null
}

/**
 * Renders one preset prompt's EJS through the runtime's real template renderer
 * against the open chat's card, variables and worlds. It stores nothing and
 * never starts a generation; a failure comes back for the editor to display.
 */
export const previewTemplate = async (code: string): Promise<TemplatePreviewResult> => {
  const target = getOpenTarget()
  if (target === null) {
    return { rendered: false, text: '', error: null }
  }
  try {
    const result = await tavernRpc.call('template.render', { code, context: {}, ...target })
    return { rendered: true, text: result.text, error: null }
  } catch (error) {
    return {
      rendered: true,
      text: '',
      error: error instanceof Error ? error.message : String(error),
    }
  }
}

/** The requests recorded for the open chat; an empty list when none was generated yet. */
export const listPromptViews = async (): Promise<readonly PromptViewSummary[]> => {
  const target = getOpenTarget()
  if (target === null) {
    return []
  }
  try {
    return await tavernRpc.call('promptView.list', target)
  } catch (error) {
    reportError('actionLoadPrompts', error)
    throw error
  }
}

/** One recorded request in full: the messages, the parameters and how world info was activated. */
export const readPromptView = async (seq: number): Promise<PromptViewRecord> => {
  try {
    return await tavernRpc.call('promptView.read', { seq })
  } catch (error) {
    reportError('actionLoadPrompts', error)
    throw error
  }
}
