import { useRef, useState } from 'react'
import { PERSONA_POSITION, type PersonaInput, type PersonaView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { useChatStore } from '../../services/chat/store.js'
import {
  activatePersona,
  createPersona,
  importPersona,
  removePersona,
  savePersona,
} from '../../services/library.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { EmptyState } from '../base/EmptyState.js'
import { IconButton } from '../base/IconButton.js'
import { IconImport16, IconPlus16, IconStar16, IconStarFill16, IconTrash16, IconUser16 } from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { SegmentedControl, type SegmentOption } from '../base/SegmentedControl.js'
import { Tag } from '../base/Tag.js'
import { TextArea } from '../base/TextArea.js'
import { TextField } from '../base/TextField.js'
import styles from './Library.module.css'

const POSITION_LABELS: Record<number, TranslationKey> = {
  [PERSONA_POSITION.IN_PROMPT]: 'libraryPersonaPositionInPrompt',
  [PERSONA_POSITION.AT_DEPTH]: 'libraryPersonaPositionAtDepth',
  [PERSONA_POSITION.NOTE_TOP]: 'libraryPersonaPositionNoteTop',
  [PERSONA_POSITION.NOTE_BOTTOM]: 'libraryPersonaPositionNoteBottom',
  [PERSONA_POSITION.EXCLUDED]: 'libraryPersonaPositionExcluded',
}

const positionOptions = (t: ReturnType<typeof useTranslate>): readonly SegmentOption<string>[] =>
  Object.entries(POSITION_LABELS).map(([value, label]) => ({ value, label: t(label) }))

const listPersonas = (): Promise<readonly PersonaView[]> => tavernRpc.call('persona.list', null)

const inputOf = (persona: PersonaView): PersonaInput => ({
  name: persona.name,
  description: persona.description,
  position: persona.position,
  depth: persona.depth,
  role: persona.role,
  title: persona.title,
})

const blankInput = (): PersonaInput => ({
  name: '',
  description: '',
  position: PERSONA_POSITION.IN_PROMPT,
  depth: null,
  role: 0,
  title: null,
})

interface EditorProps {
  readonly initial: PersonaInput
  readonly existing: string | null
  readonly onDone: () => void
  readonly onCancel: () => void
}

/** The form of one persona; `existing` null creates a new one, otherwise it updates that persona. */
const PersonaEditor = ({ initial, existing, onDone, onCancel }: EditorProps) => {
  const t = useTranslate()
  const [input, setInput] = useState<PersonaInput>(initial)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const invalid = input.name.trim() === ''

  const submit = async (): Promise<void> => {
    if (invalid) {
      return
    }
    setSaving(true)
    try {
      const trimmed: PersonaInput = { ...input, name: input.name.trim() }
      if (existing === null) {
        await createPersona(trimmed)
      } else {
        await savePersona(existing, trimmed)
      }
      onDone()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      className={styles.form}
      data-testid="persona-form"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <TextField
        value={input.name}
        onChange={(name) => setInput({ ...input, name })}
        label={t('libraryCharacterName')}
        hint={null}
        error={invalid && error !== null ? t('libraryPersonaNameRequired') : null}
        placeholder={t('libraryPersonaNewName')}
        type="text"
        name="personaName"
        autoComplete="off"
        disabled={false}
        testId="persona-name"
        maxLength={80}
      />
      <div className={styles.formWide}>
        <TextArea
          value={input.description}
          onChange={(description) => setInput({ ...input, description })}
          label={t('libraryPersonaDescription')}
          hint={t('libraryPersonaDescriptionHint')}
          error={null}
          placeholder=""
          rows={6}
          minRows={4}
          maxRows={14}
          monospace={false}
          disabled={false}
          testId="persona-description"
          spellCheck={true}
        />
      </div>
      <div className={styles.formWide}>
        <span className={styles.rowLabel}>{t('libraryPersonaPosition')}</span>
        <SegmentedControl<string>
          options={positionOptions(t)}
          value={String(input.position)}
          onChange={(value) => setInput({ ...input, position: Number(value) })}
          ariaLabel={t('libraryPersonaPosition')}
          size="s"
          disabled={false}
          fill={false}
        />
      </div>
      <div className={`${styles.actions} ${styles.formWide}`}>
        <Button type="submit" variant="primary" size="m" block={false} disabled={saving || invalid}>
          {t('librarySave')}
        </Button>
        <Button type="button" variant="outlined" size="m" block={false} disabled={saving} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  )
}

/** Personas: who the user is in a story, and which one the next chat speaks as. */
export const PersonasSection = () => {
  const t = useTranslate()
  const stored = useAsyncValue(listPersonas, 'personas')
  const activePersona = useChatStore((state) => state.settings?.activePersona ?? '')
  const [editing, setEditing] = useState<{ readonly initial: PersonaInput; readonly existing: string | null } | null>(
    null
  )
  const [deleting, setDeleting] = useState<PersonaView | null>(null)
  const importRef = useRef<HTMLInputElement>(null)

  if (stored.value === null) {
    return <LoadStatus error={stored.error} onRetry={stored.reload} />
  }
  const personas = stored.value

  const refresh = (): void => {
    setEditing(null)
    stored.reload()
  }

  if (editing !== null) {
    return (
      <PersonaEditor initial={editing.initial} existing={editing.existing} onDone={refresh} onCancel={() => setEditing(null)} />
    )
  }

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <h2 className={styles.sectionTitle}>{t('librarySectionPersonas')}</h2>
        <span className={styles.toolbarSpacer} />
        <Button variant="outlined" size="s" data-testid="persona-import" onClick={() => importRef.current?.click()}>
          <IconImport16 />
          {t('libraryPersonaImportCard')}
        </Button>
        <Button
          variant="primary"
          size="s"
          data-testid="persona-add"
          onClick={() => setEditing({ initial: blankInput(), existing: null })}
        >
          <IconPlus16 />
          {t('libraryNew')}
        </Button>
      </div>
      <input
        ref={importRef}
        type="file"
        hidden
        accept=".png,image/png"
        data-testid="persona-import-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            void importPersona(file).then(
              () => stored.reload(),
              () => undefined
            )
          }
        }}
      />
      {personas.length === 0 ? (
        <EmptyState
          icon={<IconUser16 />}
          title={t('libraryEmptyTitle')}
          description={t('libraryPersonaDescriptionHint')}
          actions={null}
        />
      ) : (
        <ul className={styles.list}>
          {personas.map((persona) => {
            const active = persona.name === activePersona
            return (
              <li key={persona.name} className={`${styles.row} ${active ? styles.rowActive : ''}`} data-testid="persona-item">
                <div className={styles.rowText}>
                  <span className={styles.labelWithTag}>
                    <span className={styles.rowLabel}>{persona.title ?? persona.name}</span>
                    {active ? (
                      <Tag tone="mint" onRemove={null}>
                        {t('libraryInUse')}
                      </Tag>
                    ) : null}
                  </span>
                  <span className={styles.rowHint}>{persona.description}</span>
                </div>
                <div className={styles.rowActions}>
                  <IconButton
                    size="xs"
                    tone={active ? 'primary' : 'tertiary'}
                    icon={active ? <IconStarFill16 /> : <IconStar16 />}
                    tooltip={active ? t('libraryInUse') : t('libraryUse')}
                    disabled={active}
                    data-testid="persona-activate"
                    onClick={() => void activatePersona(persona.name)}
                  />
                  <Button
                    variant="outlined"
                    size="s"
                    data-testid="persona-edit"
                    onClick={() => setEditing({ initial: inputOf(persona), existing: persona.name })}
                  >
                    {t('edit')}
                  </Button>
                  <IconButton
                    size="xs"
                    tone="tertiary"
                    icon={<IconTrash16 />}
                    tooltip={t('libraryDelete')}
                    data-testid="persona-delete"
                    onClick={() => setDeleting(persona)}
                  />
                </div>
              </li>
            )
          })}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('libraryDeleteTitle', { name: deleting?.name ?? '' })}
        description={t('libraryDeletePersonaBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={false}
        onConfirm={() => {
          if (deleting !== null) {
            void removePersona(deleting.name).then(
              () => stored.reload(),
              () => undefined
            )
          }
          setDeleting(null)
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
