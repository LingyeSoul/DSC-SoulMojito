import { useState } from 'react'
import type { QuickReplySetView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { saveQuickReplies } from '../../services/library.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { Button } from '../base/Button.js'
import { EmptyState } from '../base/EmptyState.js'
import { IconButton } from '../base/IconButton.js'
import { IconMessage16, IconPlus16, IconTrash16 } from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { TextArea } from '../base/TextArea.js'
import { Toggle } from '../base/Toggle.js'
import { showToast } from '../base/toastState.js'
import { useEditorCopy } from './useEditorCopy.js'
import styles from './Library.module.css'

const newSet = (): QuickReplySetView => ({
  id: crypto.randomUUID(),
  name: '',
  enabled: true,
  isGlobal: true,
  automationId: '',
  commands: [],
})

/** The commands of a set as the editor shows them: one line each. */
const linesOf = (commands: readonly string[]): string => commands.join('\n')

/** The stored commands behind the editor text: trimmed lines, empty ones dropped. */
const commandsOf = (text: string): readonly string[] =>
  text.split('\n').map((line) => line.trim()).filter((line) => line !== '')

const listQuickReplies = (): Promise<readonly QuickReplySetView[]> => tavernRpc.call('quickReplies.list', null)

interface SetEditorProps {
  readonly set: QuickReplySetView
  readonly onChange: (next: QuickReplySetView) => void
  readonly onRemove: () => void
}

/** One quick reply group: its name, whether it runs, and its command lines. */
const SetEditor = ({ set, onChange, onRemove }: SetEditorProps) => {
  const t = useTranslate()
  return (
    <li className={styles.row} data-testid="quick-reply-set">
      <div className={styles.form}>
        <div className={styles.formWide}>
          <TextArea
            value={set.name}
            onChange={(name) => onChange({ ...set, name })}
            label={t('libraryQuickReplyName')}
            hint={null}
            error={null}
            placeholder={t('libraryQuickReplyName')}
            rows={1}
            minRows={1}
            maxRows={1}
            monospace={false}
            disabled={false}
            testId="quick-reply-name"
            spellCheck={true}
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={linesOf(set.commands)}
            onChange={(text) => onChange({ ...set, commands: commandsOf(text) })}
            label={t('libraryQuickReplyCommands')}
            hint={t('libraryQuickReplyCommandsHint')}
            error={null}
            placeholder={'/echo hello\n/sendas name={{char}} Hello'}
            rows={4}
            minRows={2}
            maxRows={12}
            monospace={true}
            disabled={false}
            testId="quick-reply-commands"
            spellCheck={false}
          />
        </div>
        <div className={styles.checkboxRow}>
          <Toggle
            checked={set.enabled}
            onChange={(enabled) => onChange({ ...set, enabled })}
            label={t('libraryQuickReplyEnabled')}
            description={null}
            disabled={false}
            testId="quick-reply-enabled"
          />
          <IconButton
            size="xs"
            tone="tertiary"
            icon={<IconTrash16 />}
            tooltip={t('libraryDelete')}
            data-testid="quick-reply-remove"
            onClick={onRemove}
          />
        </div>
      </div>
    </li>
  )
}

/** Quick reply groups: named lists of STscript lines the composer runs with one click. */
export const QuickRepliesSection = () => {
  const t = useTranslate()
  const stored = useAsyncValue(listQuickReplies, 'quickReplies')
  // The editor works on its own copy; the stored table is only its starting point.
  const copy = useEditorCopy(stored.value)
  const [saving, setSaving] = useState(false)

  if (copy.shown === null && stored.error === null) {
    return <LoadStatus error={null} onRetry={stored.reload} />
  }
  if (copy.shown === null) {
    return <LoadStatus error={stored.error} onRetry={stored.reload} />
  }
  const shown: readonly QuickReplySetView[] = copy.shown

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await saveQuickReplies(shown)
      // The copy is what is stored now. It stays on screen until the table has been read again.
      copy.markSaved()
      stored.reload()
      showToast(t('librarySaved'))
    } catch {
      // The library service reported the failure with its cause.
    } finally {
      setSaving(false)
    }
  }

  return (
    // `data-saving` is the observable signal that a save is in flight: the copy shows the sets before storage has them.
    <div
      className={styles.stack}
      data-testid="quick-replies"
      data-saving={saving ? 'true' : 'false'}
    >
      <div className={styles.toolbar}>
        <h2 className={styles.sectionTitle}>{t('librarySectionQuickReplies')}</h2>
        <span className={styles.toolbarSpacer} />
        <Button variant="outlined" size="s" data-testid="quick-reply-add" onClick={() => copy.edit([...shown, newSet()])}>
          <IconPlus16 />
          {t('libraryQuickReplyNew')}
        </Button>
        <Button variant="primary" size="s" data-testid="quick-reply-save" disabled={saving} onClick={() => void save()}>
          {t('librarySave')}
        </Button>
      </div>
      {shown.length === 0 ? (
        <EmptyState
          icon={<IconMessage16 />}
          title={t('libraryEmptyTitle')}
          description={t('libraryQuickRepliesEmptyBody')}
          actions={null}
        />
      ) : (
        <ul className={styles.list}>
          {shown.map((set) => (
            <SetEditor
              key={set.id}
              set={set}
              onChange={(next) => copy.edit(shown.map((entry) => (entry.id === set.id ? next : entry)))}
              onRemove={() => copy.edit(shown.filter((entry) => entry.id !== set.id))}
            />
          ))}
        </ul>
      )}
      <p className={styles.hint}>{t('slashHint')}</p>
    </div>
  )
}
