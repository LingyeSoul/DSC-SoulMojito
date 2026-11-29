import clsx from 'clsx'
import { useRef, type KeyboardEvent } from 'react'
import type { ScriptGenerationMode } from '@dsc/contracts'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { toAgentProvider, useActiveProvider } from '../../services/provider.js'
import { useSettings } from '../../services/settings.js'
import {
  continueReply,
  impersonate,
  regenerateReply,
  runScript,
  selectActiveRun,
  sendMessage,
  setDraftText,
  stopReply,
  triggerReply,
  useChatStore,
  useDraft,
} from '../../services/chat/store.js'
import { openSettings } from '../settings/settingsDialogState.js'
import { IconStopFill16 } from '../base/icons.js'
import { IconChevronDown16, IconSend16, IconWand16 } from '../base/icons-extra.js'
import { IconButton } from '../base/IconButton.js'
import { AutoGrowTextArea } from './AutoGrowTextArea.js'
import styles from './Composer.module.css'

const MIN_ROWS = 1
const MAX_ROWS_DESKTOP = 10
const MAX_ROWS_MOBILE = 6

/** The message box of the open chat: draft, model chip, write-as-me, send or stop. */
export const Composer = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const sessionId = useChatStore((state) => state.activeId)
  const run = useChatStore(selectActiveRun)
  const active = useActiveProvider()
  const sendWithEnter = useSettings((state) => state.sendWithEnter)
  const draft = useDraft(sessionId)
  const boxRef = useRef<HTMLDivElement>(null)
  const providerReady = active !== null && toAgentProvider(active) !== null

  const submit = async (): Promise<void> => {
    const text = draft.trim()
    if (text === '' || run !== undefined) {
      return
    }
    if (text.startsWith('/')) {
      // The line stays in the box until the script has run: a mistyped command must not cost the user its text.
      const run = await runScript(text)
      if (!run.ok) {
        return
      }
      setDraftText(sessionId, '')
      // A lookup rather than a chain: a mode added to the contract without a reply here fails to compile.
      const start: Record<ScriptGenerationMode, () => Promise<boolean>> = {
        trigger: triggerReply,
        regenerate: regenerateReply,
        continue: continueReply,
      }
      if (run.generation !== null) {
        void start[run.generation.mode]()
      }
      return
    }
    if (await sendMessage(text)) {
      setDraftText(sessionId, '')
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>): void => {
    const enter = event.key === 'Enter' && !event.shiftKey
    const plainEnterSends = sendWithEnter && !event.nativeEvent.isComposing
    if (enter && (event.ctrlKey || event.metaKey || plainEnterSends)) {
      event.preventDefault()
      void submit()
    }
  }

  return (
    <div className={styles.composer}>
      <div
        ref={boxRef}
        className={clsx(styles.box, run !== undefined && styles.boxBusy)}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            boxRef.current?.querySelector('textarea')?.focus({ preventScroll: true })
          }
        }}
      >
        <AutoGrowTextArea
          value={draft}
          onChange={(value) => setDraftText(sessionId, value)}
          placeholder={t('inputPlaceholder')}
          ariaLabel={t('inputPlaceholder')}
          minRows={MIN_ROWS}
          maxRows={isMobile ? MAX_ROWS_MOBILE : MAX_ROWS_DESKTOP}
          disabled={false}
          testId="chat-input"
          onKeyDown={onKeyDown}
          autoFocus={!isMobile}
        />
        <div className={styles.functionRow}>
          <button
            type="button"
            className={clsx(styles.model, !providerReady && styles.modelMissing)}
            onClick={() => openSettings('models')}
            title={active === null ? t('providerMissing') : active.profile.name}
          >
            <span className={styles.modelName}>
              {providerReady && active !== null ? active.profile.model : t('modelMissing')}
            </span>
            <IconChevronDown16 />
          </button>
          <div className={styles.spacer} />
          <IconButton
            icon={<IconWand16 />}
            tooltip={t('impersonate')}
            tooltipPlacement="top"
            disabled={run !== undefined || !providerReady}
            onClick={() => void impersonate()}
          />
          {run !== undefined ? (
            <button
              type="button"
              data-testid="stop-message"
              className={clsx(styles.sendButton, run.stopping && styles.stopping)}
              aria-label={t('stop')}
              disabled={run.stopping}
              onClick={stopReply}
            >
              <IconStopFill16 />
            </button>
          ) : (
            <button
              type="button"
              data-testid="send-message"
              className={clsx(styles.sendButton, draft.trim() === '' && styles.sendDisabled)}
              aria-label={t('send')}
              aria-disabled={draft.trim() === ''}
              onClick={() => void submit()}
            >
              <IconSend16 />
            </button>
          )}
        </div>
      </div>
      <p className={styles.caveat}>{t('contentCaveat')}</p>
    </div>
  )
}
