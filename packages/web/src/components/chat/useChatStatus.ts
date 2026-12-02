import { useMemo } from 'react'
import type { ChatStatusView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { parseStatusDossier, type StatusDossier } from './statusDossier.js'

/** Card-authored HTML stays in the no-script frame; plain text is read as a dossier when it fits. */
const HTML_TAG = /<\/?[a-z][^>]*>/i

export interface ChatStatusModel {
  readonly value: ChatStatusView | null
  /** The transport failure, not the template's own render error. */
  readonly loadError: string | null
  readonly reload: () => void
  readonly marksUp: boolean
  readonly dossier: StatusDossier | null
}

/**
 * Reads one chat's rendered status template. The value stays visible during a
 * reload, so the card and the side-panel tab do not flash while a floor lands.
 */
export const useChatStatus = (
  character: string,
  chatId: string,
  refreshKey: number
): ChatStatusModel => {
  const status = useAsyncValue<ChatStatusView>(
    () => tavernRpc.call('chat.status', { character, chatId }),
    `${character}\u0000${chatId}\u0000${String(refreshKey)}`
  )
  const value = status.value
  const html = value?.html ?? null
  const marksUp = html !== null && HTML_TAG.test(html)
  const dossier = useMemo(
    () => (html !== null && !marksUp ? parseStatusDossier(html) : null),
    [html, marksUp]
  )
  return {
    value,
    loadError: status.error,
    reload: status.reload,
    marksUp,
    dossier,
  }
}