import { useMemo, useRef, useState } from 'react'
import {
  REGEX_PLACEMENT,
  type RegexScriptEntry,
  type RegexScriptView,
} from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { exportRegex, importRegex, saveRegexScripts } from '../../services/library.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { Button } from '../base/Button.js'
import { IconButton } from '../base/IconButton.js'
import { IconDownload16, IconPlus16, IconTrash16, IconUpload16 } from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { Tag } from '../base/Tag.js'
import { TextArea } from '../base/TextArea.js'
import { TextField } from '../base/TextField.js'
import { Toggle } from '../base/Toggle.js'
import { showToast } from '../base/toastState.js'
import { useEditorCopy } from './useEditorCopy.js'
import styles from './Library.module.css'

const PLACEMENT_LABELS: Record<number, TranslationKey> = {
  [REGEX_PLACEMENT.USER_INPUT]: 'libraryRegexPlacementUser',
  [REGEX_PLACEMENT.AI_OUTPUT]: 'libraryRegexPlacementAi',
  [REGEX_PLACEMENT.SLASH_COMMAND]: 'libraryRegexPlacementSlash',
  [REGEX_PLACEMENT.WORLD_INFO]: 'libraryRegexPlacementWorld',
  [REGEX_PLACEMENT.REASONING]: 'libraryRegexPlacementReasoning',
}

const SOURCE_LABELS: Record<RegexScriptEntry['source'], TranslationKey> = {
  global: 'libraryRegexSourceGlobal',
  preset: 'libraryRegexSourcePreset',
  character: 'libraryRegexSourceCharacter',
}

const listScripts = (): Promise<readonly RegexScriptEntry[]> =>
  tavernRpc.call('regex.list', { character: null })

const newScript = (): RegexScriptView => ({
  id: crypto.randomUUID(),
  scriptName: '',
  findRegex: '',
  replaceString: '',
  trimStrings: [],
  placement: [REGEX_PLACEMENT.USER_INPUT],
  disabled: false,
  markdownOnly: false,
  promptOnly: false,
  runOnEdit: true,
  substituteRegex: false,
  minDepth: null,
  maxDepth: null,
  extra: {},
})

const togglePlacement = (placement: readonly number[], value: number): readonly number[] =>
  placement.includes(value) ? placement.filter((entry) => entry !== value) : [...placement, value]

/** True when the pattern is written but is not a valid regular expression. */
const patternIsBroken = (findRegex: string): boolean => {
  if (findRegex === '') {
    return false
  }
  try {
    new RegExp(findRegex)
    return false
  } catch {
    return true
  }
}

interface EditorProps {
  readonly script: RegexScriptView
  readonly onChange: (next: RegexScriptView) => void
  readonly onRemove: () => void
}

/** One global script: what it matches, what it writes, and where it is allowed to act. */
const ScriptEditor = ({ script, onChange, onRemove }: EditorProps) => {
  const t = useTranslate()
  const broken = patternIsBroken(script.findRegex)
  return (
    <li className={styles.row} data-testid="regex-script">
      <div className={styles.form}>
        <TextField
          value={script.scriptName}
          onChange={(scriptName) => onChange({ ...script, scriptName })}
          label={t('libraryRegexName')}
          hint={null}
          error={null}
          placeholder={t('libraryRegexNew')}
          type="text"
          name="regexName"
          autoComplete="off"
          disabled={false}
          testId="regex-name"
          maxLength={120}
        />
        <div />
        <TextArea
          value={script.findRegex}
          onChange={(findRegex) => onChange({ ...script, findRegex })}
          label={t('libraryRegexFind')}
          hint={null}
          error={broken ? t('libraryRegexPatternInvalid') : null}
          placeholder={'\\*[^*\\n]+\\*'}
          rows={2}
          minRows={1}
          maxRows={4}
          monospace={true}
          disabled={false}
          testId="regex-find"
          spellCheck={false}
        />
        <TextArea
          value={script.replaceString}
          onChange={(replaceString) => onChange({ ...script, replaceString })}
          label={t('libraryRegexReplace')}
          hint={t('libraryRegexReplaceHint')}
          error={null}
          placeholder=""
          rows={2}
          minRows={1}
          maxRows={4}
          monospace={true}
          disabled={false}
          testId="regex-replace"
          spellCheck={false}
        />
        <div className={`${styles.formWide} ${styles.checkboxRow}`} role="group" aria-label={t('libraryRegexPlacement')}>
          {Object.entries(PLACEMENT_LABELS).map(([value, label]) => {
            const id = Number(value)
            return (
              <Toggle
                key={id}
                checked={script.placement.includes(id)}
                onChange={() => onChange({ ...script, placement: togglePlacement(script.placement, id) })}
                label={t(label)}
                description={null}
                disabled={false}
                testId={`regex-placement-${String(id)}`}
              />
            )
          })}
        </div>
        <div className={`${styles.formWide} ${styles.checkboxRow}`}>
          <Toggle
            checked={script.markdownOnly}
            onChange={(markdownOnly) => onChange({ ...script, markdownOnly })}
            label={t('libraryRegexMarkdownOnly')}
            description={t('libraryRegexMarkdownOnlyHint')}
            disabled={false}
            testId="regex-markdown-only"
          />
          <Toggle
            checked={script.promptOnly}
            onChange={(promptOnly) => onChange({ ...script, promptOnly })}
            label={t('libraryRegexPromptOnly')}
            description={t('libraryRegexPromptOnlyHint')}
            disabled={false}
            testId="regex-prompt-only"
          />
          <Toggle
            checked={script.runOnEdit}
            onChange={(runOnEdit) => onChange({ ...script, runOnEdit })}
            label={t('libraryRegexRunOnEdit')}
            description={null}
            disabled={false}
            testId="regex-run-on-edit"
          />
          <Toggle
            checked={script.disabled}
            onChange={(disabled) => onChange({ ...script, disabled })}
            label={t('libraryRegexDisabled')}
            description={null}
            disabled={false}
            testId="regex-disabled"
          />
        </div>
        <div className={styles.rowActions}>
          <IconButton
            size="xs"
            tone="tertiary"
            icon={<IconTrash16 />}
            tooltip={t('libraryDelete')}
            data-testid="regex-remove"
            onClick={onRemove}
          />
        </div>
      </div>
    </li>
  )
}

/** Regex scripts: the global table is edited here; scripts owned by a character or a preset are listed read-only. */
export const RegexSection = () => {
  const t = useTranslate()
  const stored = useAsyncValue(listScripts, 'regex')
  // The global scripts as they are stored: the same array on every render until storage is read again.
  const loaded = useMemo(
    (): readonly RegexScriptView[] =>
      stored.value === null
        ? []
        : stored.value.filter((entry) => entry.source === 'global').map((entry) => entry.script),
    [stored.value]
  )
  // The editor edits its own copy of them; what was read is only its starting point.
  const copy = useEditorCopy(stored.value === null ? null : loaded)
  const [saving, setSaving] = useState(false)
  const importRef = useRef<HTMLInputElement>(null)

  if (copy.shown === null || stored.value === null) {
    return <LoadStatus error={stored.error} onRetry={stored.reload} />
  }
  const foreign = stored.value.filter((entry) => entry.source !== 'global')
  const shown: readonly RegexScriptView[] = copy.shown
  // Edits that were undone leave nothing to save, so they do not hold an import back either.
  const dirty = copy.dirty && JSON.stringify(shown) !== JSON.stringify(loaded)

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      await saveRegexScripts(shown)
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

  const replace = (id: string, next: RegexScriptView | null): void =>
    copy.edit(shown.flatMap((entry) => (entry.id !== id ? [entry] : next === null ? [] : [next])))

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <h2 className={styles.sectionTitle}>{t('librarySectionRegex')}</h2>
        <span className={styles.toolbarSpacer} />
        {/* An import replaces the stored table; with unsaved edits in the way it would be hidden by them, then removed by the next save. */}
        <Button
          variant="outlined"
          size="s"
          data-testid="regex-import"
          disabled={saving || dirty}
          onClick={() => importRef.current?.click()}
        >
          <IconUpload16 />
          {t('libraryImport')}
        </Button>
        <Button
          variant="outlined"
          size="s"
          data-testid="regex-export"
          onClick={() => void exportRegex().catch(() => undefined)}
        >
          <IconDownload16 />
          {t('libraryExport')}
        </Button>
        <Button variant="outlined" size="s" data-testid="regex-add" onClick={() => copy.edit([...shown, newScript()])}>
          <IconPlus16 />
          {t('libraryNew')}
        </Button>
        <Button
          variant="primary"
          size="s"
          data-testid="regex-save"
          disabled={saving || !dirty}
          onClick={() => void save()}
        >
          {t('librarySave')}
        </Button>
      </div>
      <input
        ref={importRef}
        type="file"
        hidden
        accept=".json,application/json"
        data-testid="regex-import-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            // The library service reports a failed import; the list is re-read either way.
            void importRegex(file).then(
              () => stored.reload(),
              () => undefined
            )
          }
        }}
      />
      {shown.length === 0 && foreign.length === 0 ? (
        <p className={styles.hint}>{t('libraryRegexEmptyBody')}</p>
      ) : null}
      {shown.length === 0 ? null : (
        <ul className={styles.list}>
          {shown.map((script) => (
            <ScriptEditor
              key={script.id}
              script={script}
              onChange={(next) => replace(script.id, next)}
              onRemove={() => replace(script.id, null)}
            />
          ))}
        </ul>
      )}
      {foreign.length === 0 ? null : (
        <>
          <h3 className={styles.rowLabel}>{t('libraryRegexFromAssets')}</h3>
          <ul className={styles.list}>
            {foreign.map((entry) => (
              <li
                key={`${entry.source}:${String(entry.sourceName)}:${entry.script.scriptName}`}
                className={styles.row}
                data-testid="regex-foreign"
              >
                <div className={styles.rowText}>
                  <span className={styles.labelWithTag}>
                    <span className={styles.rowLabel}>{entry.script.scriptName}</span>
                    <Tag tone="neutral" onRemove={null}>
                      {t(SOURCE_LABELS[entry.source])}
                      {entry.sourceName === null ? '' : ` · ${entry.sourceName}`}
                    </Tag>
                  </span>
                  <span className={styles.rowHint}>{entry.script.findRegex}</span>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
