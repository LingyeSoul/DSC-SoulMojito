import { useRef, useState } from 'react'
import type { CharacterCardInput, CharacterView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { useChatStore } from '../../services/chat/store.js'
import {
  createCharacter,
  duplicateCharacter,
  exportCharacter,
  importCharacter,
  newCard,
  readCharacter,
  removeCharacter,
  removeCharacterAvatar,
  restoreCharacter,
  saveCharacter,
  setCharacterAvatar,
} from '../../services/library.js'
import { Avatar } from '../base/Avatar.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { EmptyState } from '../base/EmptyState.js'
import { IconButton } from '../base/IconButton.js'
import {
  IconChevronLeft16,
  IconCopy16,
  IconExport16,
  IconImage16,
  IconPencil16,
  IconPlus16,
  IconRefresh16,
  IconImport16,
  IconTerminal16,
  IconTrash16,
  IconUser16,
  IconX16,
} from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { RenameDialog } from '../base/RenameDialog.js'
import { TextArea } from '../base/TextArea.js'
import { TextField } from '../base/TextField.js'
import { showToast } from '../base/toastState.js'
import { CardScriptsDialog } from './CardScriptsDialog.js'
import { useEditorCopy } from './useEditorCopy.js'
import styles from './Library.module.css'

const NAME_MAX_LENGTH = 120
const TAGS_MAX_LENGTH = 2000

/** Alternate openings as text, one per line; an empty field stores no openings. */
const linesOf = (lines: readonly string[]): string => lines.join('\n')
const linesFrom = (text: string): readonly string[] => (text.length === 0 ? [] : text.split('\n'))

/** Tags as text, comma separated, and back; blanks are dropped. */
const tagsOf = (tags: readonly string[]): string => tags.join(', ')
const tagsFrom = (text: string): readonly string[] =>
  text
    .split(',')
    .map((tag) => tag.trim())
    .filter((tag) => tag !== '')

interface EditorProps {
  readonly name: string
  readonly onBack: () => void
}

/** One character: the card fields, the avatar, and the way back to the imported original. */
const CharacterEditor = ({ name, onBack }: EditorProps) => {
  const t = useTranslate()
  const stored = useAsyncValue((): Promise<CharacterView> => readCharacter(name), name)
  // The editor edits its own copy of the card; what was read is only its starting point.
  const copy = useEditorCopy(stored.value)
  const [saving, setSaving] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const avatarUrls = useChatStore((state) => state.avatarUrls)
  const avatarInputRef = useRef<HTMLInputElement>(null)

  if (copy.shown === null || stored.value === null) {
    return <LoadStatus error={stored.error} onRetry={stored.reload} />
  }
  // The avatar and the imported original are not edited here, so they are read from what is stored now.
  const storedView = stored.value
  const view = copy.shown
  const card = view.card
  const dirty = copy.dirty
  const set = (patch: Partial<CharacterCardInput>): void =>
    copy.edit({ ...view, card: { ...card, ...patch } })

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await saveCharacter(name, card)
      // The copy is what is stored now. It stays on screen while the card is read again.
      copy.markSaved()
      stored.reload()
      showToast(t('librarySaved'))
    } catch {
      // The library service reported the failure with its cause.
    } finally {
      setSaving(false)
    }
  }

  const changeAvatar = async (file: File): Promise<void> => {
    try {
      await setCharacterAvatar(name, file)
      stored.reload()
    } catch {
      // The library service reported the failure with its cause.
    }
  }

  const dropAvatar = async (): Promise<void> => {
    try {
      await removeCharacterAvatar(name)
      stored.reload()
    } catch {
      // The library service reported the failure with its cause.
    }
  }

  return (
    // `data-saving` is the observable signal that a save is in flight: the button is disabled then and when the editor is clean.
    <div
      className={styles.stack}
      data-testid="character-editor"
      data-saving={saving ? 'true' : 'false'}
    >
      <div className={styles.toolbar}>
        <IconButton
          size="xs"
          tone="tertiary"
          icon={<IconChevronLeft16 />}
          tooltip={t('back')}
          data-testid="character-back"
          onClick={onBack}
        />
        <Avatar
          name={card.nickname === '' ? card.name : card.nickname}
          src={avatarUrls[name] ?? null}
          size={40}
          hue={null}
          shape="rounded"
        />
        <h2 className={styles.sectionTitle}>{card.nickname === '' ? card.name : card.nickname}</h2>
        <IconButton
          size="xs"
          tone="tertiary"
          icon={<IconPencil16 />}
          tooltip={t('libraryRename')}
          data-testid="character-rename"
          onClick={() => setRenaming(true)}
        />
        <span className={styles.toolbarSpacer} />
        <Button
          variant="primary"
          size="s"
          data-testid="character-save"
          disabled={saving || !dirty}
          onClick={() => void save()}
        >
          {t('librarySave')}
        </Button>
      </div>
      {renaming ? (
        <RenameDialog
          current={card.name}
          label={t('libraryCharacterName')}
          testId="character-rename-input"
          onRename={(next) => saveCharacter(name, { ...card, name: next }).then(() => onBack())}
          onClose={() => setRenaming(false)}
        />
      ) : null}

      <div className={styles.rowActions}>
        <Button
          variant="outlined"
          size="s"
          data-testid="character-avatar-change"
          onClick={() => avatarInputRef.current?.click()}
        >
          <IconImage16 />
          {t('libraryCharacterAvatarChange')}
        </Button>
        {storedView.avatarRevision === null ? null : (
          <Button
            variant="outlined"
            size="s"
            data-testid="character-avatar-remove"
            onClick={() => void dropAvatar()}
          >
            <IconX16 />
            {t('libraryCharacterAvatarRemove')}
          </Button>
        )}
      </div>
      <input
        ref={avatarInputRef}
        type="file"
        hidden
        accept="image/png"
        data-testid="character-avatar-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            void changeAvatar(file)
          }
        }}
      />

      {storedView.hasOriginal ? (
        <div className={styles.row}>
          <div className={styles.rowText}>
            <span className={styles.rowLabel}>{t('libraryCharacterRestoreOriginal')}</span>
            <span className={styles.rowHint}>{t('libraryCharacterRestoreOriginalHint')}</span>
          </div>
          <Button
            variant="dangerOutlined"
            size="s"
            data-testid="character-restore"
            onClick={() =>
              void restoreCharacter(name).then(
                () => stored.reload(),
                () => undefined
              )
            }
          >
            <IconRefresh16 />
            {t('libraryCharacterRestoreOriginal')}
          </Button>
        </div>
      ) : (
        <p className={styles.hint}>{t('libraryCharacterNoOriginal')}</p>
      )}

      <h3 className={styles.rowLabel}>{t('libraryCharacterFields')}</h3>
      <div className={styles.form}>
        {/* The name is the character's identity in storage and in every chat under it, so it is renamed
            through the dialog above (which moves the chats along) and is not edited as a field here. */}
        <TextField
          value={card.name}
          onChange={() => undefined}
          label={t('libraryCharacterName')}
          hint={t('libraryCharacterNameHint')}
          error={null}
          placeholder=""
          type="text"
          name="characterName"
          autoComplete="off"
          disabled={true}
          testId="character-name"
          maxLength={NAME_MAX_LENGTH}
        />
        <TextField
          value={card.nickname}
          onChange={(value) => set({ nickname: value })}
          label={t('libraryCharacterNickname')}
          hint={null}
          error={null}
          placeholder={card.name}
          type="text"
          name="characterNickname"
          autoComplete="off"
          disabled={false}
          testId="character-nickname"
          maxLength={NAME_MAX_LENGTH}
        />
        <div className={styles.formWide}>
          <TextArea
            value={card.description}
            onChange={(value) => set({ description: value })}
            label={t('libraryCharacterDescription')}
            hint={null}
            error={null}
            placeholder=""
            rows={6}
            minRows={4}
            maxRows={24}
            monospace={false}
            disabled={false}
            testId="character-description"
            spellCheck={true}
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={card.personality}
            onChange={(value) => set({ personality: value })}
            label={t('libraryCharacterPersonality')}
            hint={null}
            error={null}
            placeholder=""
            rows={3}
            minRows={2}
            maxRows={12}
            monospace={false}
            disabled={false}
            testId="character-personality"
            spellCheck={true}
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={card.scenario}
            onChange={(value) => set({ scenario: value })}
            label={t('libraryCharacterScenario')}
            hint={null}
            error={null}
            placeholder=""
            rows={3}
            minRows={2}
            maxRows={12}
            monospace={false}
            disabled={false}
            testId="character-scenario"
            spellCheck={true}
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={card.firstMes}
            onChange={(value) => set({ firstMes: value })}
            label={t('libraryCharacterFirstMes')}
            hint={null}
            error={null}
            placeholder=""
            rows={6}
            minRows={3}
            maxRows={24}
            monospace={false}
            disabled={false}
            testId="character-first-mes"
            spellCheck={true}
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={linesOf(card.alternateGreetings)}
            onChange={(value) => set({ alternateGreetings: linesFrom(value) })}
            label={t('libraryCharacterAlternate')}
            hint={t('libraryCharacterAlternateHint')}
            error={null}
            placeholder=""
            rows={4}
            minRows={2}
            maxRows={16}
            monospace={false}
            disabled={false}
            testId="character-alternate"
            spellCheck={true}
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={card.mesExample}
            onChange={(value) => set({ mesExample: value })}
            label={t('libraryCharacterMesExample')}
            hint={null}
            error={null}
            placeholder={'<START>\n{{user}}: …\n{{char}}: …'}
            rows={6}
            minRows={3}
            maxRows={20}
            monospace={false}
            disabled={false}
            testId="character-mes-example"
            spellCheck={false}
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={card.systemPrompt}
            onChange={(value) => set({ systemPrompt: value })}
            label={t('libraryCharacterSystemPrompt')}
            hint={null}
            error={null}
            placeholder=""
            rows={4}
            minRows={2}
            maxRows={16}
            monospace={false}
            disabled={false}
            testId="character-system-prompt"
            spellCheck={true}
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={card.postHistoryInstructions}
            onChange={(value) => set({ postHistoryInstructions: value })}
            label={t('libraryCharacterPostHistory')}
            hint={null}
            error={null}
            placeholder=""
            rows={4}
            minRows={2}
            maxRows={16}
            monospace={false}
            disabled={false}
            testId="character-post-history"
            spellCheck={true}
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={card.creatorNotes}
            onChange={(value) => set({ creatorNotes: value })}
            label={t('libraryCharacterCreatorNotes')}
            hint={null}
            error={null}
            placeholder=""
            rows={4}
            minRows={2}
            maxRows={16}
            monospace={false}
            disabled={false}
            testId="character-creator-notes"
            spellCheck={true}
          />
        </div>
        <TextField
          value={tagsOf(card.tags)}
          onChange={(value) => set({ tags: tagsFrom(value) })}
          label={t('libraryCharacterTags')}
          hint={t('libraryCharacterTagsHint')}
          error={null}
          placeholder="sci-fi, cozy"
          type="text"
          name="characterTags"
          autoComplete="off"
          disabled={false}
          testId="character-tags"
          maxLength={TAGS_MAX_LENGTH}
        />
        <TextField
          value={card.creator}
          onChange={(value) => set({ creator: value })}
          label={t('libraryCharacterCreator')}
          hint={null}
          error={null}
          placeholder=""
          type="text"
          name="characterCreator"
          autoComplete="off"
          disabled={false}
          testId="character-creator"
          maxLength={NAME_MAX_LENGTH}
        />
        <TextField
          value={card.characterVersion}
          onChange={(value) => set({ characterVersion: value })}
          label={t('libraryCharacterVersion')}
          hint={null}
          error={null}
          placeholder=""
          type="text"
          name="characterVersion"
          autoComplete="off"
          disabled={false}
          testId="character-version"
          maxLength={NAME_MAX_LENGTH}
        />
      </div>
    </div>
  )
}

/** A character name followed by a number, the first that no existing character uses. */
const freeName = (base: string, taken: readonly string[]): string => {
  if (!taken.includes(base)) {
    return base
  }
  let counter = 2
  while (taken.includes(`${base} ${String(counter)}`)) {
    counter += 1
  }
  return `${base} ${String(counter)}`
}

/** Characters: the cards of the workspace, and the editor behind each one. */
export const CharactersSection = () => {
  const t = useTranslate()
  const characters = useChatStore((state) => state.characters)
  const avatarUrls = useChatStore((state) => state.avatarUrls)
  const [open, setOpen] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<(typeof characters)[number] | null>(null)
  const [scriptsOf, setScriptsOf] = useState<(typeof characters)[number] | null>(null)
  const [importing, setImporting] = useState(false)
  const importRef = useRef<HTMLInputElement>(null)

  if (open !== null) {
    return <CharacterEditor name={open} onBack={() => setOpen(null)} />
  }

  const importCard = async (file: File): Promise<void> => {
    setImporting(true)
    try {
      const view = await importCharacter(file)
      showToast(t('characterImported', { name: view.card.name }))
    } catch {
      // The library service reported the failure with its cause.
    } finally {
      setImporting(false)
    }
  }

  // A new card starts blank under a free name; the user fills it in in the editor that opens.
  const create = async (): Promise<void> => {
    const name = freeName(
      t('libraryCharacterNewName'),
      characters.map((character) => character.name)
    )
    try {
      const view = await createCharacter(newCard(name))
      setOpen(view.name)
    } catch {
      // The library service reported the failure with its cause.
    }
  }

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <h2 className={styles.sectionTitle}>{t('librarySectionCharacters')}</h2>
        {characters.length === 0 ? null : (
          <>
            <span className={styles.toolbarSpacer} />
            <Button
              variant="outlined"
              size="s"
              data-testid="character-import"
              disabled={importing}
              onClick={() => importRef.current?.click()}
            >
              <IconImport16 />
              {t('libraryImport')}
            </Button>
            <Button
              variant="outlined"
              size="s"
              data-testid="character-new"
              onClick={() => void create()}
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
        accept=".png,.charx,.zip,.json,application/json,image/png"
        data-testid="character-import-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            void importCard(file)
          }
        }}
      />
      {characters.length === 0 ? (
        <EmptyState
          icon={<IconUser16 />}
          title={t('libraryCharactersEmptyTitle')}
          description={t('libraryCharactersEmptyBody')}
          actions={
            <>
              <Button
                variant="primary"
                size="m"
                data-testid="character-import"
                disabled={importing}
                onClick={() => importRef.current?.click()}
              >
                <IconImport16 />
                {t('libraryImport')}
              </Button>
              <Button
                variant="outlined"
                size="m"
                data-testid="character-new"
                onClick={() => void create()}
              >
                <IconPlus16 />
                {t('libraryNew')}
              </Button>
            </>
          }
        />
      ) : (
        <ul className={styles.list}>
          {characters.map((character) => (
            <li key={character.name} className={styles.row} data-testid="library-character-item">
              <button
                type="button"
                className={`${styles.rowText} ${styles.rowClickable}`}
                data-testid="character-open"
                onClick={() => setOpen(character.name)}
              >
                <span className={styles.labelWithTag}>
                  <Avatar
                    name={character.nickname}
                    src={avatarUrls[character.name] ?? null}
                    size={40}
                    hue={null}
                    shape="rounded"
                  />
                  <span className={styles.rowText}>
                    <span className={styles.rowLabel}>{character.nickname}</span>
                    <span className={styles.rowHint}>
                      {t('chatCount', { count: character.chatCount })}
                    </span>
                  </span>
                </span>
              </button>
              <div className={styles.rowActions}>
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconTerminal16 />}
                  tooltip={t('characterScripts')}
                  data-testid="character-scripts"
                  onClick={() => setScriptsOf(character)}
                />
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconCopy16 />}
                  tooltip={t('libraryDuplicate')}
                  data-testid="character-duplicate"
                  onClick={() => void duplicateCharacter(character.name).catch(() => undefined)}
                />
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconExport16 />}
                  tooltip={t('libraryExport')}
                  data-testid="character-export"
                  onClick={() => void exportCharacter(character.name).catch(() => undefined)}
                />
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconTrash16 />}
                  tooltip={t('libraryDelete')}
                  data-testid="character-delete"
                  onClick={() => setDeleting(character)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('libraryDeleteTitle', { name: deleting?.nickname ?? '' })}
        description={t('libraryDeleteCharacterBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={false}
        onConfirm={() => {
          if (deleting !== null) {
            void removeCharacter(deleting.name).catch(() => undefined)
          }
          setDeleting(null)
        }}
        onCancel={() => setDeleting(null)}
      />
      {scriptsOf === null ? null : (
        <CardScriptsDialog
          name={scriptsOf.name}
          displayName={scriptsOf.nickname}
          onClose={() => setScriptsOf(null)}
        />
      )}
    </div>
  )
}
