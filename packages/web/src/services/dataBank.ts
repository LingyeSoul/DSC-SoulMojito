import type {
  ChatView,
  DataBankImportView,
  DataBankSearchView,
  DataBankSummaryView,
} from '@dsc/contracts'
import type { TranslationKey } from '../i18n/index.js'
import { translate } from '../i18n/index.js'
import { formatBytes } from '../utils/format.js'
import { readFileBytes } from '../utils/files.js'
import { reportError } from './chat/report.js'
import { applyChat } from './chat/store.js'
import { tavernRpc } from './tavern/rpc.js'

/**
 * Data bank operations over the Tavern runtime: stored reference text files,
 * their lexical search and the files one chat attaches. A failure is reported
 * with the action that caused it and rethrown, except a chat attachment write,
 * which resolves to false so the panel can keep its draft.
 */

/** The runtime refuses a larger file, in UTF-8 bytes. */
export const DATA_BANK_MAX_BYTES = 2 * 1024 * 1024
/** The same limit as a message states it: a binary 2 MiB, not a decimal MB. */
export const DATA_BANK_LIMIT_LABEL = `${String(DATA_BANK_MAX_BYTES / 1024 / 1024)} MiB`
/** The runtime's own upper bound; the shell asks for a page-sized excerpt list. */
const DATA_BANK_SEARCH_LIMIT = 6

/** Extensions the runtime accepts; the page refuses anything else before reading it. */
const DATA_BANK_EXTENSIONS = ['.txt', '.md', '.json', '.csv'] as const

/** The chat whose attachments are read or written. */
export interface DataBankChatTarget {
  readonly character: string
  readonly chatId: string
}

const attempt = async <T>(action: TranslationKey, run: () => Promise<T>): Promise<T> => {
  try {
    return await run()
  } catch (error) {
    reportError(action, error)
    throw error
  }
}

/**
 * Refuses a file the runtime cannot store before its bytes are read: the message
 * names the file, so a wrong pick is told apart from a broken one.
 */
const assertStorableFile = (file: File): void => {
  const dot = file.name.lastIndexOf('.')
  const extension = dot <= 0 ? '' : file.name.slice(dot).toLowerCase()
  if (!(DATA_BANK_EXTENSIONS as readonly string[]).includes(extension)) {
    throw new Error(translate('dataBankUnsupported', { name: file.name }))
  }
  if (file.size > DATA_BANK_MAX_BYTES) {
    throw new Error(
      translate('dataBankTooLarge', {
        name: file.name,
        size: formatBytes(file.size),
        limit: DATA_BANK_LIMIT_LABEL,
      })
    )
  }
}

/** A NUL byte means the pick is not text; the runtime would refuse it after the round trip. */
const assertTextBytes = (file: File, bytes: Uint8Array): void => {
  if (bytes.includes(0)) {
    throw new Error(translate('dataBankBinary', { name: file.name }))
  }
}

/** Every stored file, newest first as the runtime lists them. */
export const listDataBankFiles = (): Promise<readonly DataBankSummaryView[]> =>
  attempt('actionLoadDataBank', () => tavernRpc.call('dataBank.list', null))

/**
 * Stores one picked text file. The declared mime is the browser's, or null when
 * it reports none; the runtime then infers from the extension. Identical bytes
 * are the same record, so a repeated import resolves to the stored one.
 */
export const importDataBankFile = (file: File): Promise<DataBankImportView> =>
  attempt('actionImportDataBank', async () => {
    assertStorableFile(file)
    const bytes = await readFileBytes(file)
    assertTextBytes(file, bytes)
    return tavernRpc.call('dataBank.import', {
      name: file.name,
      mime: file.type === '' ? null : file.type,
      bytes,
    })
  })

/** Removes a stored file; chats that attached it stop reading it. */
export const removeDataBankFile = (id: string): Promise<void> =>
  attempt('actionDeleteDataBank', async () => {
    await tavernRpc.call('dataBank.delete', { id })
  })

/**
 * Lexical search over every stored file (`all`) or only the files the chat
 * attached (`chat`). A chat scope is invalid without the chat target.
 */
export const searchDataBankFiles = (
  query: string,
  scope: 'all' | 'chat',
  chat: DataBankChatTarget | null
): Promise<DataBankSearchView> =>
  attempt('actionSearchDataBank', () =>
    tavernRpc.call('dataBank.search', {
      query,
      limit: DATA_BANK_SEARCH_LIMIT,
      scope,
      character: chat === null ? null : chat.character,
      chatId: chat === null ? null : chat.chatId,
    })
  )

/**
 * Replaces the files one chat attaches with `ids` and stores the returned chat.
 * An empty list detaches every file. Resolves to false when the write failed,
 * leaving the caller's draft in place.
 */
export const setChatDataBankFiles = async (
  target: DataBankChatTarget,
  ids: readonly string[]
): Promise<boolean> => {
  try {
    const chat: ChatView = await tavernRpc.call('chat.dataBank', { ...target, ids })
    applyChat(chat)
    return true
  } catch (error) {
    reportError('actionSaveDataBank', error)
    return false
  }
}
