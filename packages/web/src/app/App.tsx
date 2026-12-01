import { lazy, Suspense, useEffect } from 'react'
import { useSettings } from '../services/settings.js'
import { useIsMobile, useMobileViewport, usePreventPageScroll } from './viewport.js'
import {
  initChat,
  reloadActiveChat,
  selectActiveChat,
  selectActiveGroup,
  useChatStore,
} from '../services/chat/store.js'
import { EmptyWorkspace } from '../components/session/EmptyWorkspace.js'
import { LoadScreen } from '../components/session/LoadScreen.js'
import { StartScreen } from '../components/session/StartScreen.js'
import { GroupStartScreen } from '../components/session/GroupStartScreen.js'
import { useSettingsDialog } from '../components/settings/settingsDialogState.js'
import { useLibraryDialog } from '../components/library/libraryState.js'
import { PanelSlot } from '../components/panel/PanelSlot.js'
import { DisclaimerDialog } from '../components/disclaimer/DisclaimerDialog.js'
import { Toast } from '../components/base/Toast.js'
import { closeMobileSider } from '../components/sider/mobileSiderState.js'
import { MobileSider, Sider } from '../components/sider/Sider.js'
import { CollapsedSider } from '../components/sider/CollapsedSider.js'
import styles from './App.module.css'

/** The chat surface, settings and library load on first open; the start screen never pays for them. */
const ChatScreen = lazy(async () => ({
  default: (await import('../components/session/ChatScreen.js')).ChatScreen,
}))
const SettingsDialog = lazy(async () => ({
  default: (await import('../components/settings/SettingsDialog.js')).SettingsDialog,
}))
const LibraryDialog = lazy(async () => ({
  default: (await import('../components/library/LibraryDialog.js')).LibraryDialog,
}))

/** Chooses the screen the main area shows: the open chat, the character's start screen, or a status. */
const MainStage = () => {
  const ready = useChatStore((state) => state.ready)
  const initError = useChatStore((state) => state.initError)
  const characters = useChatStore((state) => state.characters)
  const activeCharacter = useChatStore((state) => state.activeCharacter)
  const activeId = useChatStore((state) => state.activeId)
  const group = useChatStore(selectActiveGroup)
  const chat = useChatStore(selectActiveChat)
  const chatError = useChatStore((state) =>
    state.activeId === null ? null : (state.chatErrors[state.activeId] ?? null)
  )

  if (!ready || initError !== null) {
    return <LoadScreen error={initError} onRetry={() => void initChat()} />
  }
  if (characters.length === 0) {
    return <EmptyWorkspace />
  }
  if (activeCharacter === null) {
    return <LoadScreen error={null} onRetry={() => undefined} />
  }
  if (activeId === null) {
    return group === undefined ? <StartScreen /> : <GroupStartScreen />
  }
  if (chat === undefined) {
    return <LoadScreen error={chatError} onRetry={() => void reloadActiveChat()} />
  }
  return (
    <Suspense fallback={<LoadScreen error={null} onRetry={() => undefined} />}>
      <ChatScreen />
    </Suspense>
  )
}

/** The application frame: the navigation rail and the main stage, with the dialogs above them. */
export const App = () => {
  const locale = useSettings((state) => state.locale)
  const isMobile = useIsMobile()
  const siderCollapsed = useSettings((state) => state.siderCollapsed) && !isMobile
  const disclaimerAccepted = useSettings((state) => state.disclaimerAccepted)
  const settingsOpen = useSettingsDialog((state) => state.open)
  const libraryOpen = useLibraryDialog((state) => state.open)
  const frameRef = useMobileViewport(isMobile)

  usePreventPageScroll(isMobile)

  useEffect(() => {
    document.documentElement.lang = locale
  }, [locale])

  // Selecting a chat, switching character or leaving the mobile layout closes the drawer.
  const activeId = useChatStore((state) => state.activeId)
  const activeCharacter = useChatStore((state) => state.activeCharacter)
  useEffect(closeMobileSider, [activeId, activeCharacter, isMobile])

  useEffect(() => {
    void initChat()
  }, [])

  return (
    <>
      <div ref={frameRef} className={styles.frame} inert={!disclaimerAccepted}>
        {isMobile ? <MobileSider /> : siderCollapsed ? <CollapsedSider /> : <Sider mobile={false} />}
        <main className={styles.main}>
          <div className={styles.content}>
            <MainStage />
          </div>
        </main>
      </div>
      {settingsOpen && (
        <Suspense fallback={null}>
          <SettingsDialog />
        </Suspense>
      )}
      {libraryOpen && (
        <Suspense fallback={null}>
          <LibraryDialog />
        </Suspense>
      )}
      <DisclaimerDialog />
      <PanelSlot name="shell.overlay" testId="panel-overlay" />
      <Toast />
    </>
  )
}
