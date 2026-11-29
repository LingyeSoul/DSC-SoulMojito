import { useState } from 'react'
import type { ChatNotesView, ConversationGuideView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { saveNotes } from '../../services/chat/store.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { IconPlus16, IconTrash16 } from '../base/icons-extra.js'
import { NumberField } from '../base/NumberField.js'
import { SegmentedControl, type SegmentOption } from '../base/SegmentedControl.js'
import { TextArea } from '../base/TextArea.js'
import { TextField } from '../base/TextField.js'
import { showToast } from '../base/toastState.js'
import styles from './Panel.module.css'

const GUIDE_MAX_COUNT = 8
const GUIDE_MAX_LENGTH = 500
const DEPTH_MAX = 100
const INTERVAL_MAX = 100

type NotePosition = ChatNotesView['noteSettings']['position']
type NoteRole = ChatNotesView['noteSettings']['role']

const POSITION_OPTIONS: readonly (readonly [NotePosition, 'notesPositionInPrompt' | 'notesPositionAtDepth'])[] = [
  ['in_prompt', 'notesPositionInPrompt'],
  ['at_depth', 'notesPositionAtDepth'],
]

const ROLE_OPTIONS: readonly (readonly [NoteRole, 'notesRoleSystem' | 'notesRoleUser' | 'notesRoleAssistant'])[] = [
  ['system', 'notesRoleSystem'],
  ['user', 'notesRoleUser'],
  ['assistant', 'notesRoleAssistant'],
]

/** "Every generation" below two, else the interval spelled out. */
const intervalText = (count: number, every: string, everyN: string): string =>
  count <= 1 ? every : everyN.replace('{count}', String(count))

const newGuide = (): ConversationGuideView => ({
  id: crypto.randomUUID(),
  text: '',
  createdAt: new Date().toISOString(),
})

/** True when a guide is over the limit; the runtime refuses it, so the save waits and the field says why. */
const guideIsTooLong = (text: string): boolean => text.trim().length > GUIDE_MAX_LENGTH

/** The notes as they are stored: a guide left blank was added but never written, so it is not kept. */
const withoutBlankGuides = (notes: ChatNotesView): ChatNotesView => ({
  ...notes,
  guides: notes.guides.filter((guide) => guide.text.trim() !== ''),
})

interface NotesTabProps {
  /** The notes as stored; the editor starts from them and is rebuilt whenever the chat changes. */
  readonly notes: ChatNotesView
}

/** The notes of one chat: author's note and where it goes, the summary, and the conversation guides. */
export const NotesTab = ({ notes }: NotesTabProps) => {
  const t = useTranslate()
  const [draft, setDraft] = useState<ChatNotesView>(notes)
  const [saving, setSaving] = useState(false)
  const dirty = JSON.stringify(draft) !== JSON.stringify(notes)
  const guidesTooLong = draft.guides.some((guide) => guideIsTooLong(guide.text))
  const guidesFull = draft.guides.length >= GUIDE_MAX_COUNT

  const setSettings = (patch: Partial<ChatNotesView['noteSettings']>): void =>
    setDraft((current) => ({ ...current, noteSettings: { ...current.noteSettings, ...patch } }))

  const save = async (): Promise<void> => {
    setSaving(true)
    const toStore = withoutBlankGuides(draft)
    if (await saveNotes(toStore)) {
      // The stored notes are the new starting point, blank guides dropped.
      setDraft(toStore)
      showToast(t('notesSaved'))
    }
    setSaving(false)
  }

  return (
    <div className={styles.stack} data-testid="panel-notes">
      <section className={styles.card}>
        <TextArea
          value={draft.notePrompt}
          onChange={(notePrompt) => setDraft((current) => ({ ...current, notePrompt }))}
          label={t('notesAuthorTitle')}
          hint={t('notesAuthorHint')}
          error={null}
          placeholder=""
          rows={4}
          minRows={3}
          maxRows={10}
          monospace={false}
          disabled={false}
          testId="note-prompt"
          spellCheck={true}
        />
        <div className={styles.settingsGrid}>
          <div className={`${styles.fieldGroup} ${styles.settingsSpan}`}>
            <span className={styles.fieldLabel}>{t('notesPosition')}</span>
            <SegmentedControl<NotePosition>
              options={POSITION_OPTIONS.map(([value, label]): SegmentOption<NotePosition> => ({ value, label: t(label) }))}
              value={draft.noteSettings.position}
              onChange={(position) => setSettings({ position })}
              ariaLabel={t('notesPosition')}
              size="s"
              disabled={false}
              fill={true}
            />
          </div>
          <div className={`${styles.fieldGroup} ${styles.settingsSpan}`}>
            <span className={styles.fieldLabel}>{t('notesRole')}</span>
            <SegmentedControl<NoteRole>
              options={ROLE_OPTIONS.map(([value, label]): SegmentOption<NoteRole> => ({ value, label: t(label) }))}
              value={draft.noteSettings.role}
              onChange={(role) => setSettings({ role })}
              ariaLabel={t('notesRole')}
              size="s"
              disabled={false}
              fill={true}
            />
          </div>
          {draft.noteSettings.position === 'at_depth' ? (
            <NumberField
              value={draft.noteSettings.depth}
              onChange={(depth) => setSettings({ depth: depth ?? draft.noteSettings.depth })}
              label={t('notesDepth')}
              hint={null}
              error={null}
              min={0}
              max={DEPTH_MAX}
              step={1}
              disabled={false}
              testId="note-depth"
            />
          ) : null}
          <div className={draft.noteSettings.position === 'at_depth' ? undefined : styles.settingsSpan}>
            <NumberField
              value={draft.noteSettings.interval}
              onChange={(interval) => setSettings({ interval: interval ?? draft.noteSettings.interval })}
              label={t('notesInterval')}
              hint={intervalText(draft.noteSettings.interval, t('notesIntervalEvery'), t('notesIntervalEveryN'))}
              error={null}
              min={0}
              max={INTERVAL_MAX}
              step={1}
              disabled={false}
              testId="note-interval"
            />
          </div>
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{t('notesSummaryTitle')}</h2>
          {draft.summary.length > 0 ? (
            <span className={styles.charCount}>{draft.summary.length}</span>
          ) : null}
        </div>
        <TextArea
          value={draft.summary}
          onChange={(summary) => setDraft((current) => ({ ...current, summary }))}
          label={null}
          ariaLabel={t('notesSummaryTitle')}
          hint={t('notesSummaryHint')}
          error={null}
          placeholder=""
          rows={5}
          minRows={3}
          maxRows={14}
          monospace={false}
          disabled={false}
          testId="note-summary"
          spellCheck={true}
        />
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{t('notesGuidesTitle')}</h2>
          <span className={styles.countPill}>
            {draft.guides.length} / {GUIDE_MAX_COUNT}
          </span>
        </div>
        <p className={styles.empty}>{t('notesGuidesHint')}</p>
        <ul className={styles.stackTight} data-testid="note-guides">
          {draft.guides.map((guide, index) => {
            const length = guide.text.trim().length
            const tooLong = length > GUIDE_MAX_LENGTH
            return (
              <li key={guide.id} className={styles.guideRow}>
                <span className={styles.rowIndex} aria-hidden="true">
                  {index + 1}
                </span>
                <TextField
                  value={guide.text}
                  onChange={(text) =>
                    setDraft((current) => ({
                      ...current,
                      guides: current.guides.map((entry) => (entry.id === guide.id ? { ...entry, text } : entry)),
                    }))
                  }
                  label={null}
                  ariaLabel={`${t('notesGuidesTitle')} ${String(index + 1)}`}
                  hint={null}
                  error={tooLong ? t('notesGuideTooLong') : null}
                  placeholder={t('notesGuidePlaceholder')}
                  type="text"
                  name={`guide-${guide.id}`}
                  autoComplete="off"
                  disabled={false}
                  testId="note-guide"
                  maxLength={GUIDE_MAX_LENGTH * 2}
                />
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconTrash16 />}
                  tooltip={t('libraryDelete')}
                  data-testid="note-guide-remove"
                  onClick={() =>
                    setDraft((current) => ({
                      ...current,
                      guides: current.guides.filter((entry) => entry.id !== guide.id),
                    }))
                  }
                />
              </li>
            )
          })}
        </ul>
        <div>
          <Button
            variant="outlined"
            size="s"
            data-testid="note-guide-add"
            disabled={guidesFull}
            onClick={() => setDraft((current) => ({ ...current, guides: [...current.guides, newGuide()] }))}
          >
            <IconPlus16 />
            {t('notesGuideAdd')}
          </Button>
        </div>
      </section>

      <div className={styles.saveBar}>
        <div className={styles.actionsInline}>
          <Button
            variant="primary"
            size="s"
            data-testid="notes-save"
            disabled={saving || !dirty || guidesTooLong}
            onClick={() => void save()}
          >
            {t('librarySave')}
          </Button>
          {dirty ? (
            <Button variant="outlined" size="s" disabled={saving} onClick={() => setDraft(notes)}>
              {t('panelReset')}
            </Button>
          ) : null}
        </div>
        {dirty ? <span className={styles.dirtyBadge}>{t('libraryUnsaved')}</span> : null}
      </div>
    </div>
  )
}
