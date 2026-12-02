import { useRef, useState } from 'react'
import type { WorldDetailView, WorldEntry } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { useChatStore } from '../../services/chat/store.js'
import {
  createWorld,
  exportWorld,
  importWorld,
  readWorld,
  removeWorld,
  renameWorld,
  saveWorld,
} from '../../services/library.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { EmptyState } from '../base/EmptyState.js'
import { IconButton } from '../base/IconButton.js'
import { RenameDialog } from '../base/RenameDialog.js'
import {
  IconBook16,
  IconChevronLeft16,
  IconExport16,
  IconImport16,
  IconPencil16,
  IconPlus16,
  IconTrash16,
  IconX16,
} from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { NumberField } from '../base/NumberField.js'
import { SegmentedControl, type SegmentOption } from '../base/SegmentedControl.js'
import { TextArea } from '../base/TextArea.js'
import { TextField } from '../base/TextField.js'
import { Toggle } from '../base/Toggle.js'
import { showToast } from '../base/toastState.js'
import { useEditorCopy } from './useEditorCopy.js'
import styles from './Library.module.css'

/* ST encodings: position and role. The numbers are what the file stores; the labels are what the user picks. */
const POSITION_LABELS: Record<number, TranslationKey> = {
  0: 'libraryWorldPositionBeforeChar',
  1: 'libraryWorldPositionAfterChar',
  2: 'libraryWorldPositionNoteTop',
  3: 'libraryWorldPositionNoteBottom',
  4: 'libraryWorldPositionAtDepth',
  5: 'libraryWorldPositionExamples',
  6: 'libraryWorldPositionExamplesAfter',
  7: 'libraryWorldPositionOutlet',
}

const ROLE_LABELS: readonly TranslationKey[] = [
  'libraryWorldRoleSystem',
  'libraryWorldRoleUser',
  'libraryWorldRoleAssistant',
]

const PROBABILITY_MIN = 0
const PROBABILITY_MAX = 100
const TITLE_MAX_LENGTH = 120
const KEYWORDS_MAX_LENGTH = 2000
const NAME_MAX_LENGTH = 120

/** A new entry with every declared field: a keyword entry placed before the character. */
const newEntry = (): WorldEntry => ({
  uid: 0,
  key: [],
  keysecondary: [],
  comment: '',
  content: '',
  constant: false,
  vectorized: false,
  selective: false,
  selectiveLogic: 0,
  addMemo: true,
  order: 100,
  position: 0,
  disable: false,
  ignoreBudget: false,
  excludeRecursion: false,
  preventRecursion: false,
  delayUntilRecursion: 0,
  probability: 100,
  useProbability: true,
  depth: 4,
  outletName: '',
  group: '',
  groupOverride: false,
  groupWeight: 100,
  scanDepth: null,
  caseSensitive: null,
  matchWholeWords: null,
  useGroupScoring: null,
  automationId: '',
  role: 0,
  sticky: null,
  cooldown: null,
  delay: null,
  triggers: [],
  matchPersonaDescription: false,
  matchCharacterDescription: false,
  matchCharacterPersonality: false,
  matchCharacterDepthPrompt: false,
  matchScenario: false,
  matchCreatorNotes: false,
  extra: {},
})

/** Keywords as the editor shows them: comma separated. */
const keywordsOf = (keys: readonly string[]): string => keys.join(', ')

/** The stored keys behind the editor text: trimmed, empty ones dropped. */
const keysOf = (text: string): readonly string[] =>
  text
    .split(',')
    .map((key) => key.trim())
    .filter((key) => key !== '')

/** The list label of an entry: its title, else its keywords, else a dash. */
const entryTitle = (entry: WorldEntry): string => {
  const title = entry.comment.trim()
  if (title !== '') {
    return title
  }
  return entry.key.length > 0 ? entry.key.join(', ') : '—'
}

const segmentOptions = (
  t: ReturnType<typeof useTranslate>,
  labels: readonly (readonly [string, TranslationKey])[]
): readonly SegmentOption<string>[] => labels.map(([value, label]) => ({ value, label: t(label) }))

interface EntryEditorProps {
  readonly entry: WorldEntry
  readonly onChange: (next: WorldEntry) => void
  readonly onRemove: () => void
}

/** One entry: what triggers it, what it says, and where in the request it lands. */
const EntryEditor = ({ entry, onChange, onRemove }: EntryEditorProps) => {
  const t = useTranslate()
  const set = (patch: Partial<WorldEntry>): void => onChange({ ...entry, ...patch })
  return (
    <div className={styles.stack} data-testid="world-entry-editor">
      <div className={styles.toolbar}>
        <div className={styles.toolbarFill}>
          <TextField
            value={entry.comment}
            onChange={(comment) => set({ comment })}
            label={t('libraryWorldEntryTitle')}
            hint={null}
            error={null}
            placeholder={t('libraryWorldEntryTitle')}
            type="text"
            name="entryTitle"
            autoComplete="off"
            disabled={false}
            testId="world-entry-title"
            maxLength={TITLE_MAX_LENGTH}
          />
        </div>
        <IconButton
          size="xs"
          tone="tertiary"
          icon={<IconTrash16 />}
          tooltip={t('libraryDelete')}
          data-testid="world-entry-remove"
          onClick={onRemove}
        />
      </div>
      <TextField
        value={keywordsOf(entry.key)}
        onChange={(text) => set({ key: keysOf(text) })}
        label={t('libraryWorldEntryKeywords')}
        hint={t('libraryWorldEntryKeywordsHint')}
        error={null}
        placeholder="harbor, dock, night"
        type="text"
        name="entryKeys"
        autoComplete="off"
        disabled={false}
        testId="world-entry-keywords"
        maxLength={KEYWORDS_MAX_LENGTH}
      />
      <TextField
        value={keywordsOf(entry.keysecondary)}
        onChange={(text) => set({ keysecondary: keysOf(text) })}
        label={t('libraryWorldEntrySecondary')}
        hint={null}
        error={null}
        placeholder=""
        type="text"
        name="entrySecondary"
        autoComplete="off"
        disabled={false}
        testId="world-entry-secondary"
        maxLength={KEYWORDS_MAX_LENGTH}
      />
      <TextArea
        value={entry.content}
        onChange={(content) => set({ content })}
        label={t('libraryWorldEntryContent')}
        hint={null}
        error={null}
        placeholder=""
        rows={6}
        minRows={4}
        maxRows={20}
        monospace={false}
        disabled={false}
        testId="world-entry-content"
        spellCheck={true}
      />
      <div className={styles.checkboxRow}>
        <Toggle
          checked={entry.constant}
          onChange={(constant) => set({ constant })}
          label={t('libraryWorldEntryConstant')}
          description={null}
          disabled={false}
          testId="world-entry-constant"
        />
        <Toggle
          checked={entry.disable}
          onChange={(disable) => set({ disable })}
          label={t('libraryWorldEntryDisabled')}
          description={null}
          disabled={false}
          testId="world-entry-disabled"
        />
      </div>
      <div className={styles.form}>
        <div className={styles.formWide}>
          <span className={styles.rowLabel}>{t('libraryWorldEntryPosition')}</span>
          <SegmentedControl<string>
            options={segmentOptions(t, Object.entries(POSITION_LABELS))}
            value={String(entry.position)}
            onChange={(value) => set({ position: Number(value) })}
            ariaLabel={t('libraryWorldEntryPosition')}
            size="s"
            disabled={false}
            fill
          />
        </div>
        <div className={styles.formWide}>
          <span className={styles.rowLabel}>{t('libraryWorldEntryRole')}</span>
          <div>
            <SegmentedControl<string>
              options={segmentOptions(
                t,
                ROLE_LABELS.map((label, index) => [String(index), label] as const)
              )}
              value={String(entry.role)}
              onChange={(value) => set({ role: Number(value) })}
              ariaLabel={t('libraryWorldEntryRole')}
              size="s"
              disabled={false}
              fill={false}
            />
          </div>
        </div>
        <NumberField
          value={entry.depth}
          onChange={(depth) => set({ depth: depth ?? entry.depth })}
          label={t('libraryWorldEntryDepth')}
          hint={null}
          error={null}
          min={0}
          max={null}
          step={1}
          disabled={false}
          testId="world-entry-depth"
        />
        <NumberField
          value={entry.order}
          onChange={(order) => set({ order: order ?? entry.order })}
          label={t('libraryWorldEntryOrder')}
          hint={null}
          error={null}
          min={0}
          max={1000}
          step={1}
          disabled={false}
          testId="world-entry-order"
        />
        <NumberField
          value={entry.probability}
          onChange={(probability) => set({ probability: probability ?? entry.probability })}
          label={t('libraryWorldEntryProbability')}
          hint={null}
          error={null}
          min={PROBABILITY_MIN}
          max={PROBABILITY_MAX}
          step={1}
          disabled={false}
          testId="world-entry-probability"
        />
      </div>
    </div>
  )
}

interface WorldEditorProps {
  readonly name: string
  readonly onBack: () => void
}

/** One world info file: its entries on the left, the selected entry on the right, save at the end. */
const WorldEditor = ({ name, onBack }: WorldEditorProps) => {
  const t = useTranslate()
  const stored = useAsyncValue((): Promise<WorldDetailView> => readWorld(name), name)
  // The editor edits its own copy of the entries; what was read is only its starting point.
  const copy = useEditorCopy(stored.value === null ? null : stored.value.entries)
  const [selectedUid, setSelectedUid] = useState<number | null>(null)
  const [saving, setSaving] = useState(false)
  const [renaming, setRenaming] = useState(false)

  if (copy.shown === null) {
    return <LoadStatus error={stored.error} onRetry={stored.reload} />
  }
  const shown: readonly WorldEntry[] = copy.shown
  const dirty = copy.dirty
  const selected = shown.find((entry) => entry.uid === selectedUid) ?? shown[0] ?? null

  const update = (uid: number, next: WorldEntry): void =>
    copy.edit(shown.map((entry) => (entry.uid === uid ? next : entry)))

  const add = (): void => {
    // The new entry takes the next free uid so it can be selected at once; the runtime re-resolves uids on save.
    const uid = shown.reduce((max, entry) => Math.max(max, entry.uid), -1) + 1
    copy.edit([...shown, { ...newEntry(), uid }])
    setSelectedUid(uid)
  }

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await saveWorld(name, shown)
      // The copy is what is stored now. It stays on screen until the entries have been read again.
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
    // `data-saving` is the observable signal that a save is in flight; `data-dirty` that the editor differs from storage.
    <div
      className={styles.stack}
      data-testid="world-editor"
      data-saving={saving ? 'true' : 'false'}
      data-dirty={dirty ? 'true' : 'false'}
    >
      <div className={styles.toolbar}>
        <IconButton
          size="xs"
          tone="tertiary"
          icon={<IconChevronLeft16 />}
          tooltip={t('back')}
          aria-label={t('back')}
          data-testid="world-back"
          onClick={onBack}
        />
        <h2 className={styles.sectionTitle}>{name}</h2>
        <IconButton
          size="xs"
          tone="tertiary"
          icon={<IconPencil16 />}
          tooltip={t('libraryRename')}
          data-testid="world-rename"
          onClick={() => setRenaming(true)}
        />
        <span className={styles.toolbarSpacer} />
        <Button
          variant="primary"
          size="s"
          data-testid="world-save"
          disabled={saving || !dirty}
          onClick={() => void save()}
        >
          {t('librarySave')}
        </Button>
      </div>
      {renaming ? (
        <RenameDialog
          current={name}
          label={t('libraryWorldNewName')}
          testId="world-rename-input"
          onRename={(next) => renameWorld(name, next).then(() => onBack())}
          onClose={() => setRenaming(false)}
        />
      ) : null}
      <div className={styles.split}>
        <div className={styles.splitList} role="list">
          {shown.map((entry) => (
            <button
              key={entry.uid}
              type="button"
              role="listitem"
              className={`${styles.splitItem} ${selected?.uid === entry.uid ? styles.splitItemActive : ''} ${entry.disable ? styles.splitItemDisabled : ''}`}
              data-testid="world-entry-item"
              onClick={() => setSelectedUid(entry.uid)}
            >
              {entryTitle(entry)}
            </button>
          ))}
          <Button variant="outlined" size="s" data-testid="world-entry-add" onClick={add}>
            <IconPlus16 />
            {t('libraryWorldAddEntry')}
          </Button>
        </div>
        <div className={styles.stack}>
          {selected === null ? (
            <p className={styles.hint}>{t('libraryWorldNoEntries')}</p>
          ) : (
            <EntryEditor
              key={selected.uid}
              entry={selected}
              onChange={(next) => update(selected.uid, next)}
              onRemove={() => {
                copy.edit(shown.filter((entry) => entry.uid !== selected.uid))
                setSelectedUid(null)
              }}
            />
          )}
        </div>
      </div>
    </div>
  )
}

/** World info files: the list of worlds, and the editor behind each one. */
export const WorldsSection = () => {
  const t = useTranslate()
  const worlds = useChatStore((state) => state.worlds)
  const [open, setOpen] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [newName, setNewName] = useState('')
  const importRef = useRef<HTMLInputElement>(null)

  if (open !== null) {
    return <WorldEditor name={open} onBack={() => setOpen(null)} />
  }

  const create = async (): Promise<void> => {
    const name = newName.trim()
    if (name === '') {
      return
    }
    try {
      const world = await createWorld(name)
      setCreating(false)
      setNewName('')
      setOpen(world.name)
    } catch {
      // The library service reported the failure with its cause.
    }
  }

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <h2 className={styles.sectionTitle}>{t('librarySectionWorlds')}</h2>
        {worlds.length === 0 ? null : (
          <>
            <span className={styles.toolbarSpacer} />
            <Button
              variant="outlined"
              size="s"
              data-testid="world-import"
              onClick={() => importRef.current?.click()}
            >
              <IconImport16 />
              {t('libraryImport')}
            </Button>
            <Button
              variant="outlined"
              size="s"
              data-testid="world-new"
              onClick={() => setCreating(true)}
            >
              <IconPlus16 />
              {t('libraryNew')}
            </Button>
          </>
        )}
      </div>
      <input
        ref={importRef}
        type="file"
        hidden
        accept=".json,application/json"
        data-testid="world-import-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            const name = file.name.replace(/\.json$/i, '')
            void importWorld(name, file).then(
              (world) => setOpen(world.name),
              () => undefined
            )
          }
        }}
      />
      {creating ? (
        <div className={styles.toolbar} data-testid="world-create-form">
          <TextField
            value={newName}
            onChange={setNewName}
            label={t('libraryWorldNewName')}
            hint={null}
            error={null}
            placeholder={t('libraryWorldNewName')}
            type="text"
            name="newWorldName"
            autoComplete="off"
            disabled={false}
            testId="world-new-name"
            maxLength={NAME_MAX_LENGTH}
          />
          <Button
            variant="primary"
            size="s"
            data-testid="world-create-confirm"
            disabled={newName.trim() === ''}
            onClick={() => void create()}
          >
            {t('confirm')}
          </Button>
          <IconButton
            size="xs"
            tone="tertiary"
            icon={<IconX16 />}
            tooltip={t('cancel')}
            data-testid="world-create-cancel"
            onClick={() => setCreating(false)}
          />
        </div>
      ) : null}
      {worlds.length === 0 ? (
        <EmptyState
          icon={<IconBook16 />}
          title={t('libraryWorldEmptyTitle')}
          description={t('libraryWorldsEmptyBody')}
          actions={
            <>
              <Button
                variant="primary"
                size="m"
                data-testid="world-import"
                onClick={() => importRef.current?.click()}
              >
                <IconImport16 />
                {t('libraryImport')}
              </Button>
              <Button
                variant="outlined"
                size="m"
                data-testid="world-new"
                onClick={() => setCreating(true)}
              >
                <IconPlus16 />
                {t('libraryNew')}
              </Button>
            </>
          }
        />
      ) : (
        <ul className={styles.list}>
          {worlds.map((world) => (
            <li key={world.name} className={styles.row} data-testid="world-item">
              <button
                type="button"
                className={`${styles.rowText} ${styles.rowClickable}`}
                data-testid="world-open"
                onClick={() => setOpen(world.name)}
              >
                <span className={styles.labelWithTag}>
                  <IconBook16 />
                  <span className={styles.rowLabel}>{world.name}</span>
                </span>
                <span className={styles.rowHint}>
                  {t('libraryEntryCount', { count: world.entryCount })}
                  {world.entryCount > 0
                    ? ` · ${t('libraryEnabled')} ${String(world.enabledCount)}`
                    : ''}
                </span>
              </button>
              <div className={styles.rowActions}>
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconExport16 />}
                  tooltip={t('libraryExport')}
                  data-testid="world-export"
                  onClick={() => void exportWorld(world.name).catch(() => undefined)}
                />
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconTrash16 />}
                  tooltip={t('libraryDelete')}
                  data-testid="world-delete"
                  onClick={() => setDeleting(world.name)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('libraryDeleteTitle', { name: deleting ?? '' })}
        description={t('libraryDeleteWorldBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={false}
        onConfirm={() => {
          if (deleting !== null) {
            void removeWorld(deleting).catch(() => undefined)
          }
          setDeleting(null)
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
