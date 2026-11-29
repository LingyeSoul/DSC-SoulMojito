import clsx from 'clsx'
import { AnimatePresence } from 'motion/react'
import { div as MotionDiv } from 'motion/react-m'
import { useRef, useState } from 'react'
import {
  transition as motionTransition,
  useShouldReduceMotion,
} from '@animate-ui/react/utils/motion'
import { useTranslate } from '../../i18n/index.js'
import { closeChat, importCharacterCard, useChatStore } from '../../services/chat/store.js'
import { setSiderCollapsed } from '../../services/settings.js'
import { IconButton } from '../base/IconButton.js'
import { Logo } from '../base/Logo.js'
import { IconPanelLeftOutline16, IconSettingsOutline16 } from '../base/icons.js'
import { IconBook16, IconImport16, IconPlus16 } from '../base/icons-extra.js'
import { openLibrary } from '../library/libraryState.js'
import { PanelSlot } from '../panel/PanelSlot.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { ChatList } from './ChatList.js'
import { CharacterList } from './CharacterList.js'
import { GroupList } from './GroupList.js'
import { closeMobileSider, useMobileSider } from './mobileSiderState.js'
import styles from './Sider.module.css'

/**
 * Navigation rail: characters on top, the chats of the active character below,
 * and the library and settings at the bottom. On mobile it lives in a drawer.
 */
export const Sider = ({ mobile }: { mobile: boolean }) => {
  const t = useTranslate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [importing, setImporting] = useState(false)
  const hasCharacter = useChatStore((state) => state.activeCharacter !== null)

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
          icon={<IconPanelLeftOutline16 />}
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
        </button>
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
      </div>
      <GroupList />
      <CharacterList />
      <ChatList />
      <div className={styles.footer}>
        <button
          type="button"
          className={styles.footerButton}
          data-testid="open-library"
          onClick={() => {
            openLibrary('characters')
            closeMobileSider()
          }}
        >
          <IconBook16 />
          <span>{t('library')}</span>
        </button>
        <button
          type="button"
          className={styles.footerButton}
          data-testid="open-settings"
          onClick={() => {
            openSettings('general')
            closeMobileSider()
          }}
        >
          <IconSettingsOutline16 />
          <span>{t('settings')}</span>
        </button>
        <PanelSlot name="sidebar.footer.action" testId="panel-sidebar-footer" />
      </div>
    </div>
  )
}

/** Mobile drawer: the rail floats above the page and closes on the mask. */
export const MobileSider = () => {
  const open = useMobileSider((state) => state.open)
  const reduce = useShouldReduceMotion()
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
          className={styles.drawer}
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
