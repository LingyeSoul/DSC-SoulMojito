import clsx from 'clsx'
import { button as MotionButton } from 'motion/react-m'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type {
  QuickReplySetView,
  ScriptGenerationMode,
  ScriptGenerationRequest,
} from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useIsMobile } from '../../app/viewport.js'
import { useTranslate } from '../../i18n/index.js'
import { onQuickRepliesChanged, readQuickReplySets } from '../../services/library.js'
import { toAgentProvider, useActiveProvider } from '../../services/provider.js'
import { useSettings } from '../../services/settings.js'
import {
  continueReply,
  impersonate,
  regenerateReply,
  restoreDraftText,
  runScript,
  selectActiveChat,
  selectActiveRun,
  sendMessage,
  setDraftText,
  setSpeaker,
  stopReply,
  triggerReply,
  useChatStore,
  useDraft,
  useSpeaker,
} from '../../services/chat/store.js'
import { IconStopFill16 } from '../base/icons.js'
import { IconList16, IconSend16, IconSparkles16, IconWand16 } from '../base/icons-extra.js'
import { IconButton } from '../base/IconButton.js'
import { Menu } from '../base/Menu.js'
import { AutoGrowTextArea } from './AutoGrowTextArea.js'
import { MemberPicker } from './MemberPicker.js'
import { usePressFeedback } from '../base/press.js'
import { ContextRing } from './ContextRing.js'
import { ModelPicker } from './ModelPicker.js'
import { OutputSpeed } from './OutputSpeed.js'
import { PanelSlot } from '../panel/PanelSlot.js'
import { CandidatesDialog } from '../chat/CandidatesDialog.js'
import styles from './Composer.module.css'

const MIN_ROWS = 1
const MAX_ROWS_DESKTOP = 10
const MAX_ROWS_MOBILE = 6

/** Starts the reply a script asked for; the mode mapping is complete by construction. */
const startGeneration = (generation: ScriptGenerationRequest, member: string | undefined): void => {
  if (generation.mode === 'trigger') {
    void triggerReply(generation.member ?? member)
    return
  }
  const start: Record<Exclude<ScriptGenerationMode, 'trigger'>, () => Promise<boolean>> = {
    regenerate: regenerateReply,
    continue: continueReply,
  }
  void start[generation.mode]()
}

/** The message box of the open chat: draft, model chip, write-as-me, send or stop. */
export const Composer = () => {
  const t = useTranslate()
  const isMobile = useIsMobile()
  const sessionId = useChatStore((state) => state.activeId)
  const chat = useChatStore(selectActiveChat)
  const run = useChatStore(selectActiveRun)
  const active = useActiveProvider()
  const sendWithEnter = useSettings((state) => state.sendWithEnter)
  const quickRepliesEnabled = useChatStore((state) => state.settings?.quickRepliesEnabled ?? false)
  const quickReplies = useAsyncValue(readQuickReplySets, quickRepliesEnabled ? 'quickReplies' : null)
  const draft = useDraft(sessionId)
  const speaker = useSpeaker(sessionId)
  const group = chat?.group ?? null
  const enabledMembers =
    group === null ? [] : group.members.filter((member) => !group.disabledMembers.includes(member))
  // A member removed or disabled since the selection was made falls back to Auto.
  const selectedMember =
    speaker !== '' && enabledMembers.includes(speaker) ? speaker : ''
  const triggerMember = selectedMember === '' ? undefined : selectedMember
  const boxRef = useRef<HTMLDivElement>(null)
  const [candidatesOpen, setCandidatesOpen] = useState(false)
  const press = usePressFeedback()
  const providerReady = active !== null && toAgentProvider(active) !== null
  const quickReplySets = (quickReplies.value ?? []).filter((set) => set.enabled)

  useEffect(() => onQuickRepliesChanged(quickReplies.reload), [quickReplies.reload])

  const submit = async (): Promise<void> => {
    const submitted = draft
    const text = submitted.trim()
    if (text === '' || run !== undefined) {
      return
    }
    // The box empties as the message is taken, not when the worker answers: a message
    // typed while the reply starts belongs to the next send and must not be swallowed.
    setDraftText(sessionId, '')
    if (text.startsWith('/')) {
      // A mistyped command puts the line back: it must not cost the user its text.
      const result = await runScript(text)
      if (!result.ok) {
        restoreDraftText(sessionId, submitted)
        return
      }
      if (result.generation !== null) {
        startGeneration(result.generation, triggerMember)
      }
      return
    }
    if (!(await sendMessage(text, triggerMember))) {
      restoreDraftText(sessionId, submitted)
    }
  }

  /** Runs a stored set; the set's own commands decide whether a reply follows. */
  const runQuickReply = async (set: QuickReplySetView): Promise<void> => {
    const result = await runScript(`/run ${set.name}`)
    if (result.generation !== null) {
      startGeneration(result.generation, triggerMember)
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
      <PanelSlot name="conversation.composer" testId="panel-composer" />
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
          <ModelPicker active={active} providerReady={providerReady} />
          {/* State, not action: who speaks and what the run costs, on one line. */}
          <div className={styles.metaRow}>
            {group === null ? null : (
              <div className={styles.memberSlot}>
                <MemberPicker
                  members={enabledMembers}
                  value={selectedMember}
                  onChange={(member) => setSpeaker(sessionId, member)}
                />
              </div>
            )}
            <ContextRing />
            <OutputSpeed />
          </div>
          <div className={styles.spacer} />
          {quickReplySets.length === 0 ? null : (
            <Menu
              options={quickReplySets.map((set) => ({
                key: set.id,
                label: set.name.trim() === '' ? t('quickRepliesUntitled') : set.name,
                detail: set.commands.join(' · '),
                icon: <IconSparkles16 />,
                testId: `quick-reply-run-${set.id}`,
                disabled: run !== undefined,
                onSelect: () => {
                  void runQuickReply(set)
                },
              }))}
            >
              {({ open }) => (
                <IconButton
                  data-testid="quick-replies-toggle"
                  icon={<IconSparkles16 />}
                  tooltip={t('quickRepliesLauncher')}
                  tooltipPlacement="top"
                  aria-haspopup="menu"
                  aria-expanded={open}
                  disabled={run !== undefined}
                />
              )}
            </Menu>
          )}
          <IconButton
            icon={<IconList16 />}
            tooltip={t('candidates')}
            tooltipPlacement="top"
            aria-haspopup="dialog"
            disabled={run !== undefined || !providerReady}
            data-testid="candidates-open"
            onClick={() => setCandidatesOpen(true)}
          />
          <IconButton
            icon={<IconWand16 />}
            tooltip={t('impersonate')}
            tooltipPlacement="top"
            disabled={run !== undefined || !providerReady}
            onClick={() => void impersonate()}
          />
          {run !== undefined ? (
            <MotionButton
              type="button"
              data-testid="stop-message"
              className={clsx(styles.sendButton, run.stopping && styles.stopping)}
              aria-label={t('stop')}
              disabled={run.stopping}
              onClick={stopReply}
              {...press}
            >
              <IconStopFill16 />
            </MotionButton>
          ) : (
            <MotionButton
              type="button"
              data-testid="send-message"
              className={clsx(styles.sendButton, draft.trim() === '' && styles.sendDisabled)}
              aria-label={providerReady ? t('send') : t('sendNeedsModel')}
              title={providerReady ? t('send') : t('sendNeedsModel')}
              aria-disabled={draft.trim() === ''}
              onClick={() => void submit()}
              {...press}
            >
              <IconSend16 />
            </MotionButton>
          )}
        </div>
      </div>
      <p className={styles.caveat} data-testid="composer-caveat">
        {t('contentCaveat')}
      </p>
      <CandidatesDialog
        open={candidatesOpen}
        onClose={() => setCandidatesOpen(false)}
        onPick={(text) => setDraftText(sessionId, text)}
      />
    </div>
  )
}
