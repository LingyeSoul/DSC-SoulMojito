import clsx from 'clsx'
import { AnimatePresence } from 'motion/react'
import { div as MotionDiv } from 'motion/react-m'
import { useEffect, useRef, useState } from 'react'
import {
  transition as motionTransition,
  useShouldReduceMotion,
} from '@animate-ui/react/utils/motion'
import { useTranslate } from '../../i18n/index.js'
import { closeChat, importCharacterCard, useChatStore } from '../../services/chat/store.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { Button } from '../base/Button.js'
import { EmptyState } from '../base/EmptyState.js'
import { IconButton } from '../base/IconButton.js'
import { Logo } from '../base/Logo.js'
import { IconPanelLeftOutline16 } from '../base/icons.js'
import { IconImport16, IconPlus16, IconX16 } from '../base/icons-extra.js'
import { PanelSlot } from '../panel/PanelSlot.js'
import { ChatList } from './ChatList.js'
import { CharacterList } from './CharacterList.js'
import { GroupList } from './GroupList.js'
import { trapTabKey, useFocusContainment } from '../base/overlayFocus.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import styles from './Sider.module.css'

/**
 * Navigation rail: characters on top, the chats of the active character below,
 * and the management panel at the bottom. On mobile it lives in a drawer.
 */
export const Sider = ({ mobile }: { mobile: boolean }) => {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const hasCharacter = useChatStore((state) => state.activeCharacter !== null)
  const libraryEmpty = useChatStore((state) => state.characters.length === 0)

  const onFile = async (file: File): Promise<void> => {
    setImporting(true)
    try {
      await importCharacterCard(file)
    } finally {
      setImporting(false)
    }
  }

  return (
    <div className={clsx(styles.sider, mobile && styles.mobile)}>
      <div className={styles.brand}>
        <Logo size={22} />
        <span className={styles.wordmark}>{t('appName')}</span>
        <IconButton
          size="m"
          tone="primary"
          icon={mobile ? <IconX16 /> : <IconPanelLeftOutline16 />}
          tooltip={mobile ? t('close') : t('collapseSidebar')}
          onClick={() => (mobile ? closeMobileSider() : setSiderCollapsed(true))}
        />
      </div>
      <div className={styles.actions}>
        <button
          type="button"
          className={styles.newChat}
          disabled={!hasCharacter}
          onClick={() => {
            closeChat()
            closeMobileSider()
          }}
        >
          <IconPlus16 />
          <span>{t('newChat')}</span>
        </button>
        {mobile && libraryEmpty ? null : (
          <button
            type="button"
            className={styles.importButton}
            aria-label={t('importCharacter')}
            title={t('importCharacterHint')}
            disabled={importing}
            data-testid="import-character-button"
            onClick={() => inputRef.current?.click()}
          >
            <IconImport16 />
            <span className={styles.importLabel}>{t('libraryImport')}</span>
          </button>
        )}
        <input
          ref={inputRef}
          type="file"
          hidden
          accept=".png,.charx,.zip,.json,application/json,image/png"
          data-testid="import-character"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file) {
              void onFile(file)
            }
          }}
        />
        {hasCharacter ? null : <p className={styles.actionHint}>{t('newChatNeedsCharacter')}</p>}
      </div>
      <div className={styles.scroll} data-testid="sider-scroll">
        {mobile && libraryEmpty ? (
          <div className={styles.drawerEmpty}>
            <EmptyState
              icon={<IconImport16 />}
              title={t('noCharactersTitle')}
              description={t('drawerEmptyBody')}
              actions={
                <Button
                  variant="primary"
                  size="m"
                  block={false}
                  data-testid="drawer-import-character"
                  onClick={() => inputRef.current?.click()}
                >
                  <IconImport16 />
                  {t('importCharacter')}
                </Button>
              }
            />
          </div>
        ) : null}
        <GroupList />
        <CharacterList />
        <ChatList />
      </div>
      <div className={styles.footer}>
        <PanelSlot name="sidebar.footer.action" testId="panel-sidebar-footer" />
      </div>
    </div>
  )
}

/** Mobile drawer: the rail floats above the page, closes on the mask or Esc, and traps focus. */
export const MobileSider = () => {
  const t = useTranslate()
  const open = useMobileSider((state) => state.open)
  const reduce = useShouldReduceMotion()
  const drawerRef = useRef<HTMLDivElement>(null)
  useFocusContainment(drawerRef, open)

  useEffect(() => {
    if (!open) {
      return
    }
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        closeMobileSider()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [open])

  return (
    <AnimatePresence>
      {open ? (
        <MotionDiv
          key="mask"
          className={styles.drawerMask}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: motionTransition.dismiss }}
          transition={motionTransition.overlay}
          onClick={closeMobileSider}
        />
      ) : null}
      {open ? (
        <MotionDiv
          key="drawer"
          ref={drawerRef}
          className={styles.drawer}
          role="dialog"
          aria-modal="true"
          aria-label={t('navigation')}
          tabIndex={-1}
          onKeyDown={(event) => {
            if (drawerRef.current !== null) {
              trapTabKey(event, drawerRef.current)
            }
          }}
          initial={{
            opacity: 0,
            transform: reduce ? 'translateX(0%)' : 'translateX(-100%)',
          }}
          animate={{ opacity: 1, transform: 'translateX(0%)' }}
          exit={{
            opacity: 0,
            transform: reduce ? 'translateX(0%)' : 'translateX(-100%)',
            transition: motionTransition.drawerOut,
          }}
          transition={motionTransition.drawer}
        >
          <Sider mobile />
        </MotionDiv>
      ) : null}
    </AnimatePresence>
  )
}
