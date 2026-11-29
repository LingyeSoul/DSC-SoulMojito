import clsx from 'clsx'
import { useRef, useState } from 'react'
import type { GroupActivationStrategy, GroupInput, GroupView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { useChatStore } from '../../services/chat/store.js'
import {
  createGroup,
  exportGroup,
  importGroup,
  listGroups,
  readGroup,
  removeGroup,
  saveGroup,
} from '../../services/library.js'
import { Avatar } from '../base/Avatar.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { EmptyState } from '../base/EmptyState.js'
import { IconButton } from '../base/IconButton.js'
import { IconCheckOutline16 } from '../base/icons.js'
import {
  IconExport16,
  IconImport16,
  IconPencil16,
  IconPlus16,
  IconTrash16,
  IconUsers16,
} from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { SegmentedControl } from '../base/SegmentedControl.js'
import { TextField } from '../base/TextField.js'
import { Toggle } from '../base/Toggle.js'
import styles from './Library.module.css'

const NAME_MAX_LENGTH = 120

const STRATEGY_OPTIONS: readonly { readonly value: string; readonly label: TranslationKey }[] = [
  { value: '0', label: 'libraryGroupStrategyManual' },
  { value: '1', label: 'libraryGroupStrategyNatural' },
  { value: '2', label: 'libraryGroupStrategyListOrder' },
]

const strategyOf = (value: string): GroupActivationStrategy =>
  value === '0' ? 0 : value === '2' ? 2 : 1

/** A new group before the user fills its members. */
const blankInput = (): GroupInput => ({
  name: '',
  members: [],
  disabledMembers: [],
  activationStrategy: 1,
  allowSelfResponses: false,
})

/** Adds or removes a member; a removed member cannot stay disabled. */
const withMember = (input: GroupInput, member: string, selected: boolean): GroupInput =>
  selected
    ? { ...input, members: [...input.members, member] }
    : {
        ...input,
        members: input.members.filter((entry) => entry !== member),
        disabledMembers: input.disabledMembers.filter((entry) => entry !== member),
      }

interface EditorProps {
  readonly initial: GroupInput
  readonly existing: string | null
  readonly onDone: () => void
  readonly onCancel: () => void
}

/** The form of one group: its name, its members, which of them respond, and how a speaker is chosen. */
const GroupEditor = ({ initial, existing, onDone, onCancel }: EditorProps) => {
  const t = useTranslate()
  const characters = useChatStore((state) => state.characters)
  const avatarUrls = useChatStore((state) => state.avatarUrls)
  const [input, setInput] = useState<GroupInput>(initial)
  const [nameError, setNameError] = useState<string | null>(null)
  const [membersError, setMembersError] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (): Promise<void> => {
    const name = input.name.trim()
    const invalidName = name === ''
    const invalidMembers = input.members.length === 0
    setNameError(invalidName ? t('libraryGroupNameRequired') : null)
    setMembersError(invalidMembers ? t('libraryGroupMembersRequired') : null)
    if (invalidName || invalidMembers) {
      return
    }
    setError(null)
    setSaving(true)
    try {
      const next: GroupInput = { ...input, name }
      if (existing === null) {
        await createGroup(next)
      } else {
        await saveGroup(existing, next)
      }
      onDone()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setSaving(false)
    }
  }

  const setMemberEnabled = (member: string, enabled: boolean): void => {
    setInput((current) => ({
      ...current,
      disabledMembers: enabled
        ? current.disabledMembers.filter((entry) => entry !== member)
        : [...current.disabledMembers, member],
    }))
  }

  return (
    <form
      className={styles.form}
      data-testid="group-form"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
    >
      <TextField
        value={input.name}
        onChange={(name) => {
          setInput({ ...input, name })
          setNameError(null)
        }}
        label={t('libraryGroupName')}
        hint={null}
        error={nameError}
        placeholder={t('libraryGroupNewName')}
        type="text"
        name="groupName"
        autoComplete="off"
        disabled={existing !== null}
        testId="group-name"
        maxLength={NAME_MAX_LENGTH}
      />
      <div className={styles.formWide}>
        <span className={styles.rowLabel}>{t('libraryGroupMembers')}</span>
        <p className={styles.hint}>{t('libraryGroupMembersHint')}</p>
        {characters.length === 0 ? (
          <p className={styles.hint}>{t('libraryGroupNoCharacters')}</p>
        ) : (
          <div className={styles.memberGrid} role="group" aria-label={t('libraryGroupMembers')}>
            {characters.map((character) => {
              const selected = input.members.includes(character.name)
              return (
                <button
                  key={character.name}
                  type="button"
                  role="checkbox"
                  aria-checked={selected}
                  data-testid={`group-member-${character.name}`}
                  className={clsx(styles.memberOption, selected && styles.memberOptionOn)}
                  onClick={() => {
                    setInput((current) => withMember(current, character.name, !selected))
                    setMembersError(null)
                  }}
                >
                  <Avatar
                    name={character.nickname}
                    src={avatarUrls[character.name] ?? null}
                    size={24}
                    hue={null}
                    shape="rounded"
                  />
                  <span className={styles.memberOptionName}>{character.nickname}</span>
                  {selected ? <IconCheckOutline16 /> : null}
                </button>
              )
            })}
          </div>
        )}
        {membersError === null ? null : (
          <p className={styles.hint} role="alert">
            {membersError}
          </p>
        )}
      </div>
      {input.members.length === 0 ? null : (
        <div className={styles.formWide}>
          <span className={styles.rowLabel}>{t('libraryGroupEnabledMembers')}</span>
          <p className={styles.hint}>{t('libraryGroupEnabledHint')}</p>
          <div className={styles.memberToggles}>
            {input.members.map((member) => (
              <Toggle
                key={member}
                checked={!input.disabledMembers.includes(member)}
                onChange={(enabled) => setMemberEnabled(member, enabled)}
                label={member}
                description={null}
                disabled={saving}
                testId={`group-member-enabled-${member}`}
              />
            ))}
          </div>
        </div>
      )}
      <div className={styles.formWide}>
        <span className={styles.rowLabel}>{t('libraryGroupStrategy')}</span>
        <p className={styles.hint}>{t('libraryGroupStrategyHint')}</p>
        <div data-testid="group-strategy">
          <SegmentedControl<string>
            options={STRATEGY_OPTIONS.map(({ value, label }) => ({ value, label: t(label) }))}
            value={String(input.activationStrategy)}
            onChange={(value) =>
              setInput({ ...input, activationStrategy: strategyOf(value) })
            }
            ariaLabel={t('libraryGroupStrategy')}
            size="s"
            disabled={saving}
            fill={false}
          />
        </div>
      </div>
      <div className={styles.formWide}>
        <Toggle
          checked={input.allowSelfResponses}
          onChange={(allowSelfResponses) => setInput({ ...input, allowSelfResponses })}
          label={t('libraryGroupAllowSelf')}
          description={t('libraryGroupAllowSelfHint')}
          disabled={saving}
          testId="group-allow-self"
        />
      </div>
      {error === null ? null : (
        <p className={styles.hint} role="alert">
          {error}
        </p>
      )}
      <div className={`${styles.actions} ${styles.formWide}`}>
        <Button type="submit" variant="primary" size="m" block={false} disabled={saving} data-testid="group-save">
          {t('librarySave')}
        </Button>
        <Button type="button" variant="outlined" size="m" block={false} disabled={saving} onClick={onCancel}>
          {t('cancel')}
        </Button>
      </div>
    </form>
  )
}

/** Groups: several characters answering one chat, and who speaks next. */
export const GroupsSection = () => {
  const t = useTranslate()
  const stored = useAsyncValue(listGroups, 'groups')
  const [editing, setEditing] = useState<{ readonly initial: GroupInput; readonly existing: string | null } | null>(
    null
  )
  const [deleting, setDeleting] = useState<GroupView | null>(null)
  const [importing, setImporting] = useState(false)
  const importRef = useRef<HTMLInputElement>(null)

  const refresh = (): void => {
    setEditing(null)
    stored.reload()
  }

  const openEditor = (name: string): void => {
    void readGroup(name).then(
      (group) => setEditing({
        initial: {
          name: group.name,
          members: group.members,
          disabledMembers: group.disabledMembers,
          activationStrategy: group.activationStrategy,
          allowSelfResponses: group.allowSelfResponses,
        },
        existing: group.name,
      }),
      () => undefined
    )
  }

  if (stored.value === null) {
    return <LoadStatus error={stored.error} onRetry={stored.reload} />
  }
  const groups = stored.value

  if (editing !== null) {
    return (
      <GroupEditor
        initial={editing.initial}
        existing={editing.existing}
        onDone={refresh}
        onCancel={() => setEditing(null)}
      />
    )
  }

  return (
    <div className={styles.stack} data-testid="groups-section">
      <div className={styles.toolbar}>
        <h2 className={styles.sectionTitle}>{t('librarySectionGroups')}</h2>
        <span className={styles.toolbarSpacer} />
        <input
          ref={importRef}
          type="file"
          hidden
          accept=".json,application/json"
          data-testid="library-group-import-input"
          onChange={(event) => {
            const file = event.target.files?.[0]
            event.target.value = ''
            if (file === undefined) {
              return
            }
            setImporting(true)
            void importGroup(file)
              .then(() => stored.reload())
              .finally(() => setImporting(false))
          }}
        />
        <Button
          variant="outlined"
          size="s"
          disabled={importing}
          data-testid="library-group-import"
          onClick={() => importRef.current?.click()}
        >
          <IconImport16 />
          {t('libraryImport')}
        </Button>
        <Button
          variant="primary"
          size="s"
          data-testid="library-group-new"
          onClick={() => setEditing({ initial: blankInput(), existing: null })}
        >
          <IconPlus16 />
          {t('libraryNew')}
        </Button>
      </div>
      {groups.length === 0 ? (
        <EmptyState
          icon={<IconUsers16 />}
          title={t('libraryEmptyTitle')}
          description={t('libraryGroupsEmptyBody')}
          actions={null}
        />
      ) : (
        <ul className={styles.list}>
          {groups.map((group) => (
            <li key={group.name} className={styles.row} data-testid="library-group-item">
              <div className={styles.rowText}>
                <span className={styles.rowLabel}>{group.name}</span>
                <span className={styles.rowHint}>{t('libraryGroupMemberCount', {
                  total: group.memberCount,
                  enabled: group.enabledCount,
                })}</span>
              </div>
              <div className={styles.rowActions}>
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconExport16 />}
                  tooltip={t('libraryExport')}
                  data-testid="library-group-export"
                  onClick={() => void exportGroup(group.name)}
                />
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconPencil16 />}
                  tooltip={t('edit')}
                  data-testid="library-group-edit"
                  onClick={() => openEditor(group.name)}
                />
                <IconButton
                  size="xs"
                  tone="tertiary"
                  icon={<IconTrash16 />}
                  tooltip={t('libraryDelete')}
                  data-testid="library-group-delete"
                  onClick={() => {
                    void readGroup(group.name).then(setDeleting, () => undefined)
                  }}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={deleting !== null}
        title={t('libraryDeleteTitle', { name: deleting?.name ?? '' })}
        description={t('libraryGroupDeleteBody')}
        confirmLabel={t('libraryDelete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={false}
        onConfirm={() => {
          if (deleting !== null) {
            void removeGroup(deleting.name).then(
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