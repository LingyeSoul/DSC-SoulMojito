import type { ChatLogIR } from '@dsh-soulmojito/format'
import { parseChatLog } from '@dsh-soulmojito/format'
import { RevisionConflictError } from '../fs/atomic.js'
import { readRevision } from '../store/chat.js'
import type { TavernContext } from './store.js'
import { chatStoragePath, saveChat } from './store.js'

const ATTEMPTS = 3

export const mutateChatMetadata = async (
  ctx: TavernContext,
  character: string,
  chatId: string,
  mutate: (metadata: Record<string, unknown>) => Record<string, unknown>
): Promise<ChatLogIR> => {
  const path = chatStoragePath(ctx, character, chatId)
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const { bytes, revision } = await readRevision(ctx.fs, path)
    if (bytes === null) {
      throw new Error(`Chat not found: ${chatId}`)
    }
    const log = parseChatLog(new TextDecoder().decode(bytes))
    const next: ChatLogIR = {
      header: { ...log.header, chat_metadata: mutate({ ...log.header.chat_metadata }) },
      messages: log.messages,
    }
    try {
      await saveChat(ctx, character, chatId, next, revision)
      return next
    } catch (error) {
      if (!(error instanceof RevisionConflictError) || attempt === ATTEMPTS - 1) {
        throw error
      }
    }
  }
  throw new Error(`Could not update chat metadata after ${ATTEMPTS} attempts`)
}