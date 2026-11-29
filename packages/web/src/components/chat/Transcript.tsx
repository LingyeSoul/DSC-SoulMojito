import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import {
  selectActiveChat,
  selectActiveCharacter,
  selectActiveRun,
  useChatStore,
} from '../../services/chat/store.js'
import { MessageItem } from './MessageItem.js'
import { ScrollToBottomContext } from './scrollContext.js'
import { transcriptItems } from './transcriptItems.js'
import styles from './Transcript.module.css'

/** How far from the end the reader may be for new content to keep the view pinned to the bottom. */
const STICKY_DISTANCE = 80

/** The messages of the open chat, following the newest content while the reader stays at the end. */
export const Transcript = () => {
  const chat = useChatStore(selectActiveChat)
  const run = useChatStore(selectActiveRun)
  const character = useChatStore(selectActiveCharacter)
  const avatarUrl = useChatStore((state) =>
    state.activeCharacter === null ? null : (state.avatarUrls[state.activeCharacter] ?? null)
  )
  const avatarUrls = useChatStore((state) => state.avatarUrls)
  const busy = run !== undefined
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const items = useMemo(
    () => (chat === undefined ? [] : transcriptItems(chat, run ?? null)),
    [chat, run]
  )

  const scrollToBottom = useCallback(() => {
    const element = scrollRef.current
    if (element) {
      element.scrollTop = element.scrollHeight
    }
  }, [])

  useEffect(() => {
    const element = scrollRef.current
    if (!element) {
      return
    }
    const onScroll = (): void => {
      stickRef.current = element.scrollHeight - element.scrollTop - element.clientHeight < STICKY_DISTANCE
    }
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => element.removeEventListener('scroll', onScroll)
  }, [])

  useLayoutEffect(() => {
    if (stickRef.current) {
      scrollToBottom()
    }
  }, [items, scrollToBottom])

  if (chat === undefined) {
    return null
  }
  const group = chat.group
  if (group === null && character === undefined) {
    return null
  }
  const ownerName = group === null ? (character?.nickname ?? '') : group.name
  return (
    <ScrollToBottomContext.Provider value={scrollToBottom}>
      <div ref={scrollRef} className={styles.scroll} data-testid="transcript">
        <div className={styles.column}>
          {items.map((item) => {
            // A group reply is spoken by one member; the stored name is that member, not the group.
            const speakerName =
              group !== null && !item.message.isUser && !item.message.isSystem
                ? (item.message.name === '' ? group.name : item.message.name)
                : null
            return (
              <MessageItem
                key={item.key}
                message={item.message}
                streamed={item.streamed}
                pending={item.pending}
                isLast={item.isLast}
                busy={busy}
                avatarUrl={group === null ? avatarUrl : null}
                characterName={ownerName}
                speakerName={speakerName}
                speakerAvatarUrl={speakerName === null ? null : (avatarUrls[speakerName] ?? null)}
              />
            )
          })}
        </div>
      </div>
    </ScrollToBottomContext.Provider>
  )
}
