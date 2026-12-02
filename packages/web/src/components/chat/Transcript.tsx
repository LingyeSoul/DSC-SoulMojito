import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useShouldReduceMotion } from '@animate-ui/react/utils/motion'
import type { CharacterScriptsView, CharacterScriptView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { IconArrowDown16 } from '../base/icons-extra.js'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { readCharacterScripts } from '../../services/library.js'
import {
  selectActiveChat,
  selectActiveCharacter,
  selectActiveRun,
  useChatStore,
} from '../../services/chat/store.js'
import { extractFrontendDocuments } from '../frontend/frontendDocuments.js'
import { MessageItem } from './MessageItem.js'
import { ScrollToBottomContext } from './scrollContext.js'
import { transcriptItems } from './transcriptItems.js'
import styles from './Transcript.module.css'

/** How far from the end the reader may be for new content to keep the view pinned to the bottom. */
const STICKY_DISTANCE = 80
const NO_SCRIPTS: readonly CharacterScriptView[] = []

/** The messages of the open chat, following the newest content while the reader stays at the end. */
export const Transcript = () => {
  const t = useTranslate()
  const reduce = useShouldReduceMotion()
  const chat = useChatStore(selectActiveChat)
  const run = useChatStore(selectActiveRun)
  const character = useChatStore(selectActiveCharacter)
  const avatarUrl = useChatStore((state) =>
    state.activeCharacter === null ? null : (state.avatarUrls[state.activeCharacter] ?? null)
  )
  const avatarUrls = useChatStore((state) => state.avatarUrls)
  const cardScriptsAutoRun = useChatStore((state) => state.settings?.cardScriptsAutoRun ?? true)
  const busy = run !== undefined
  const scrollRef = useRef<HTMLDivElement>(null)
  const stickRef = useRef(true)
  const [atBottom, setAtBottom] = useState(true)
  const [unread, setUnread] = useState(false)
  const items = useMemo(
    () => (chat === undefined ? [] : transcriptItems(chat, run ?? null)),
    [chat, run]
  )
  // The oldest settled floor that carries a frontend hosts the shared scripts.
  // A card frontend is a persistent UI (a galgame reader or status panel); it
  // must stay mounted and receive later floors instead of being reloaded when a
  // newer frontend appears. In a group chat the speaker names the card; the
  // bridge follows the open group chat through its active-session lookup.
  const hostMessage = useMemo(() => {
    if (chat === undefined) {
      return null
    }
    for (const message of chat.messages) {
      if (message.isUser || message.isSystem) {
        continue
      }
      if (extractFrontendDocuments(message.displayText).length > 0) {
        return message
      }
    }
    return null
  }, [chat])
  const hostCharacter =
    chat === undefined || hostMessage === null
      ? null
      : hostMessage.name !== ''
        ? hostMessage.name
        : chat.group === null
          ? chat.character
          : null
  const scripts = useAsyncValue<CharacterScriptsView>(
    () =>
      hostCharacter === null
        ? Promise.resolve({ world: null, scripts: [] })
        : readCharacterScripts(hostCharacter),
    hostCharacter
  )
  const hostScripts = useMemo(
    () =>
      !cardScriptsAutoRun || scripts.value === null
        ? NO_SCRIPTS
        : scripts.value.scripts.filter((script) => script.enabled),
    [scripts.value, cardScriptsAutoRun]
  )
  // Everything a card script can observe: floors, swipe/body changes, per-floor
  // variables and the chat variable tree. The host frame refetches on change.
  const refreshKey = useMemo(() => {
    if (chat === undefined) {
      return ''
    }
    const floors = chat.messages
      .map(
        (message) =>
          `${String(message.index)}:${String(message.displayText.length)}:${String(message.swipeId)}:${String(Object.keys(message.variables).length)}`
      )
      .join(',')
    return `${floors}|${String(Object.keys(chat.variables).length)}|${chat.preset}`
  }, [chat])

  const scrollToBottom = useCallback(() => {
    const element = scrollRef.current
    if (element) {
      element.scrollTop = element.scrollHeight
    }
  }, [])

  const onScroll = useCallback((): void => {
    const element = scrollRef.current
    if (element === null) {
      return
    }
    const near = element.scrollHeight - element.scrollTop - element.clientHeight < STICKY_DISTANCE
    stickRef.current = near
    setAtBottom((previous) => (previous === near ? previous : near))
    if (near) {
      setUnread(false)
    }
  }, [])

  useEffect(() => {
    const element = scrollRef.current
    if (element === null) {
      return
    }
    element.addEventListener('scroll', onScroll, { passive: true })
    return () => element.removeEventListener('scroll', onScroll)
  }, [onScroll])

  // A newly opened chat always starts at its newest message instead of inheriting the old offset.
  const chatId = chat?.chatId ?? ''
  useLayoutEffect(() => {
    stickRef.current = true
    setAtBottom(true)
    setUnread(false)
    scrollToBottom()
  }, [chatId, scrollToBottom])

  useLayoutEffect(() => {
    if (stickRef.current) {
      scrollToBottom()
      return
    }
    setUnread(true)
  }, [items, scrollToBottom])

  const jumpToLatest = useCallback((): void => {
    const element = scrollRef.current
    if (element === null) {
      return
    }
    stickRef.current = true
    setAtBottom(true)
    setUnread(false)
    element.scrollTo({
      top: element.scrollHeight,
      behavior: reduce ? 'auto' : 'smooth',
    })
  }, [reduce])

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
      <div className={styles.root}>
        <div
          ref={scrollRef}
          className={styles.scroll}
          data-testid="transcript"
          role="region"
          aria-label={t('transcript')}
          aria-busy={busy || undefined}
        >
          <div className={styles.column}>
            {items.map((item) => {
              // A group reply is spoken by one member; the stored name is that member, not the group.
              const speakerName =
                group !== null && !item.message.isUser && !item.message.isSystem
                  ? item.message.name === ''
                    ? group.name
                    : item.message.name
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
                  character={
                    item.message.isUser || item.message.isSystem
                      ? null
                      : item.message.name !== ''
                        ? item.message.name
                        : group === null
                          ? chat.character
                          : null
                  }
                  chatId={chat.chatId}
                  hostScripts={item.message.index === hostMessage?.index ? hostScripts : NO_SCRIPTS}
                  refreshKey={item.message.index === hostMessage?.index ? refreshKey : ''}
                  speakerName={speakerName}
                  speakerAvatarUrl={speakerName === null ? null : (avatarUrls[speakerName] ?? null)}
                />
              )
            })}
          </div>
        </div>
        {atBottom ? null : (
          <button
            type="button"
            className={styles.jump}
            data-testid="jump-to-latest"
            aria-label={t('jumpToLatest')}
            onClick={jumpToLatest}
          >
            <IconArrowDown16 />
            {unread ? <span className={styles.unreadDot} aria-hidden="true" /> : null}
          </button>
        )}
      </div>
    </ScrollToBottomContext.Provider>
  )
}
