import type { ChatMessageView, ChatView } from '@dsc/contracts'
import type { ChatRun } from '../../services/chat/store.js'

/** One row of the transcript: a stored message, or a transient bubble a run shows before the chat is stored. */
export interface TranscriptItem {
  readonly key: string
  readonly message: ChatMessageView
  /** The run whose text replaces or fills this row; null for a settled message. */
  readonly streamed: ChatRun | null
  /** True for rows that exist only while a run is in flight. */
  readonly pending: boolean
  /** The last row carries the reply controls: new version, continue. */
  readonly isLast: boolean
}

const synthetic = (
  chat: ChatView,
  isUser: boolean,
  text: string
): ChatMessageView => ({
  index: -1,
  name: isUser ? chat.userName : chat.character,
  isUser,
  isSystem: false,
  isHidden: false,
  sendDate: new Date().toISOString(),
  text,
  displayText: text,
  swipes: [],
  swipeId: 0,
  swipeInfo: [],
  reasoning: null,
  tokenCount: null,
  model: null,
  provider: null,
  usage: null,
  tools: [],
  trace: [],
  variables: {},
})

/** The chat as it is stored, with the run in flight laid over it the way it will be written. */
export const transcriptItems = (chat: ChatView, run: ChatRun | null): readonly TranscriptItem[] => {
  const items: TranscriptItem[] = []
  for (const message of chat.messages) {
    // An opening message the card left blank carries nothing to read.
    if (message.text === '' && message.swipes.every((swipe) => swipe === '')) {
      continue
    }
    items.push({
      key: `m${String(message.index)}`,
      message,
      streamed: run !== null && run.targetIndex === message.index ? run : null,
      pending: false,
      isLast: false,
    })
  }
  if (run !== null) {
    // The user floor reaches the store before the stream starts; once it is
    // there the synthetic outgoing row would duplicate it.
    const last = chat.messages.at(-1)
    const outgoingStored =
      last !== undefined && last.isUser && last.text === (run.outgoingText ?? '')
    if (run.mode === 'send' && !outgoingStored) {
      items.push({
        key: 'outgoing',
        message: synthetic(chat, true, run.outgoingText ?? ''),
        streamed: null,
        pending: true,
        isLast: false,
      })
    }
    // send and trigger open a new character bubble; impersonate drafts a user message.
    if (
      run.mode === 'send' ||
      run.mode === 'trigger' ||
      run.mode === 'impersonate' ||
      (run.mode === 'regenerate' && run.targetIndex === null)
    ) {
      items.push({
        key: 'draft',
        message: synthetic(chat, run.mode === 'impersonate', ''),
        streamed: run,
        pending: true,
        isLast: false,
      })
    }
  }
  const last = items[items.length - 1]
  return last === undefined ? items : [...items.slice(0, -1), { ...last, isLast: true }]
}
