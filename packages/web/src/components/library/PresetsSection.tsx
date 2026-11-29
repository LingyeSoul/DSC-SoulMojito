import { useRef, useState } from 'react'
import type { PresetDetailView, PresetSampler, PresetView } from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { patchSettings, useChatStore } from '../../services/chat/store.js'
import {
  duplicatePreset,
  exportPreset,
  importPreset,
  readPreset,
  removePreset,
  renamePreset,
  savePreset,
} from '../../services/library.js'
import { Button } from '../base/Button.js'
import { ConfirmDialog } from '../base/ConfirmDialog.js'
import { IconButton } from '../base/IconButton.js'
import {
  IconChevronLeft16,
  IconCopy16,
  IconDownload16,
  IconPencil16,
  IconSliders16,
  IconStar16,
  IconStarFill16,
  IconTrash16,
  IconUpload16,
} from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { NumberField } from '../base/NumberField.js'
import { RenameDialog } from '../base/RenameDialog.js'
import { Tag } from '../base/Tag.js'
import { TextArea } from '../base/TextArea.js'
import { Toggle } from '../base/Toggle.js'
import { TokenLengthField } from '../base/TokenLengthField.js'
import { showToast } from '../base/toastState.js'
import { useEditorCopy } from './useEditorCopy.js'
import styles from './Library.module.css'

/** Stop sequences as text, one per line, and back; blank lines are dropped, none left means null. */
const stopLinesOf = (stop: readonly string[] | null): string => (stop ?? []).join('\n')
const stopOf = (text: string): readonly string[] | null => {
  const lines = text.split('\n').map((line) => line.trim()).filter((line) => line !== '')
  return lines.length === 0 ? null : lines
}

/** The named numeric settings the editor exposes; a null value means "the preset sets none". */
interface SamplerField {
  readonly key: Exclude<keyof PresetSampler, 'extra' | 'stop' | 'stream' | 'squashSystemMessages' | 'wiFormat' | 'scenarioFormat' | 'personalityFormat' | 'groupNudgePrompt'>
  readonly label: TranslationKey
  readonly min: number
  readonly max: number
  readonly step: number
  readonly tokens: boolean
}

const isEditable = (kind: PresetView['kind']): boolean => kind === 'chat-completion'

interface EditorProps {
  readonly name: string
  readonly onBack: () => void
}

/** One preset: its prompts in order and its sampling values; save at the end. */
const PresetEditor = ({ name, onBack }: EditorProps) => {
  const t = useTranslate()
  const stored = useAsyncValue((): Promise<PresetDetailView> => readPreset(name), name)
  // The editor edits its own copy of the preset; what was read is only its starting point.
  const copy = useEditorCopy(stored.value)
  const [saving, setSaving] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [stopText, setStopText] = useState<string | null>(null)
  const [invalidTokens, setInvalidTokens] = useState<Readonly<Record<string, boolean>>>({})

  if (copy.shown === null) {
    return <LoadStatus error={stored.error} onRetry={stored.reload} />
  }
  const shown: PresetDetailView = copy.shown
  if (!isEditable(shown.kind)) {
    return (
      <div className={styles.stack}>
        <div className={styles.toolbar}>
          <IconButton size="xs" tone="tertiary" icon={<IconChevronLeft16 />} tooltip={t('back')} data-testid="preset-back" onClick={onBack} />
          <h2 className={styles.sectionTitle}>{name}</h2>
        </div>
        <p className={styles.hint}>{t('libraryPresetReadOnly')}</p>
      </div>
    )
  }
  const dirty = copy.dirty || stopText !== null
  const tokensValid = !Object.values(invalidTokens).some((invalid) => invalid)

  const patchSampler = (patch: Partial<PresetSampler>): void =>
    copy.edit({ ...shown, sampler: { ...shown.sampler, ...patch } })

  const togglePrompt = (identifier: string, enabled: boolean): void =>
    copy.edit({
      ...shown,
      promptOrder: shown.promptOrder.map((set) => ({
        ...set,
        order: set.order.map((entry) => (entry.identifier === identifier ? { ...entry, enabled } : entry)),
      })),
    })

  const editPrompt = (identifier: string, content: string): void =>
    copy.edit({
      ...shown,
      prompts: shown.prompts.map((prompt) => (prompt.identifier === identifier ? { ...prompt, content } : prompt)),
    })

  const save = async (): Promise<void> => {
    setSaving(true)
    try {
      const sampler = stopText === null ? shown.sampler : { ...shown.sampler, stop: stopOf(stopText) }
      await savePreset(name, { prompts: shown.prompts, promptOrder: shown.promptOrder, sampler })
      // The copy is what is stored now. It stays on screen until the preset has been read again.
      copy.markSaved()
      setStopText(null)
      stored.reload()
      showToast(t('librarySaved'))
    } catch {
      // The library service reported the failure with its cause.
    } finally {
      setSaving(false)
    }
  }

  const enabledOf = (identifier: string): boolean =>
    shown.promptOrder.some((set) => set.order.some((entry) => entry.identifier === identifier && entry.enabled))

  const samplerFields: readonly SamplerField[] = [
    { key: 'temperature', label: 'libraryPresetTemperature', min: 0, max: 2, step: 0.05, tokens: false },
    { key: 'topP', label: 'libraryPresetTopP', min: 0, max: 1, step: 0.01, tokens: false },
    { key: 'topK', label: 'libraryPresetTopK', min: 0, max: 500, step: 1, tokens: false },
    { key: 'minP', label: 'libraryPresetMinP', min: 0, max: 1, step: 0.01, tokens: false },
    { key: 'frequencyPenalty', label: 'libraryPresetFrequencyPenalty', min: -2, max: 2, step: 0.05, tokens: false },
    { key: 'presencePenalty', label: 'libraryPresetPresencePenalty', min: -2, max: 2, step: 0.05, tokens: false },
    { key: 'repetitionPenalty', label: 'libraryPresetRepetitionPenalty', min: 0.1, max: 4, step: 0.05, tokens: false },
    { key: 'maxContextTokens', label: 'libraryPresetMaxContext', min: 256, max: 2_000_000, step: 256, tokens: true },
    { key: 'maxResponseTokens', label: 'libraryPresetMaxResponse', min: 1, max: 131_072, step: 1, tokens: true },
    { key: 'seed', label: 'libraryPresetSeed', min: -1, max: 2_147_483_647, step: 1, tokens: false },
  ]

  return (
    <div className={styles.stack} data-testid="preset-editor">
      <div className={styles.toolbar}>
        <IconButton size="xs" tone="tertiary" icon={<IconChevronLeft16 />} tooltip={t('back')} data-testid="preset-back" onClick={onBack} />
        <h2 className={styles.sectionTitle}>{name}</h2>
        <IconButton size="xs" tone="tertiary" icon={<IconPencil16 />} tooltip={t('libraryRename')} data-testid="preset-rename" onClick={() => setRenaming(true)} />
        <span className={styles.toolbarSpacer} />
        <Button variant="primary" size="s" data-testid="preset-save" disabled={saving || !dirty || !tokensValid} onClick={() => void save()}>
          {t('librarySave')}
        </Button>
      </div>
      {renaming ? (
        <RenameDialog
          current={name}
          label={t('libraryRename')}
          testId="preset-rename-input"
          onRename={(next) => renamePreset(name, next).then(() => onBack())}
          onClose={() => setRenaming(false)}
        />
      ) : null}

      <h3 className={styles.rowLabel}>{t('libraryPresetSampler')}</h3>
      <div className={styles.form}>
        {samplerFields.map((field) =>
          field.tokens ? (
            <TokenLengthField
              key={field.key}
              value={shown.sampler[field.key]}
              onCommit={(value) => {
                patchSampler({ [field.key]: value })
                return true
              }}
              label={t(field.label)}
              hint={t('tokenLengthHint')}
              error={null}
              min={field.min}
              max={field.max}
              disabled={false}
              testId={`preset-sampler-${field.key}`}
              onValidityChange={(valid) =>
                setInvalidTokens((current) => ({ ...current, [field.key]: !valid }))
              }
            />
          ) : (
            <NumberField
              key={field.key}
              value={shown.sampler[field.key]}
              onChange={(value) => patchSampler({ [field.key]: value })}
              label={t(field.label)}
              hint={null}
              error={null}
              min={field.min}
              max={field.max}
              step={field.step}
              disabled={false}
              testId={`preset-sampler-${field.key}`}
            />
          )
        )}
        <div>
          <span className={styles.rowLabel}>{t('libraryPresetStream')}</span>
          <Toggle
            checked={shown.sampler.stream === true}
            onChange={(stream) => patchSampler({ stream })}
            label={t('libraryPresetStream')}
            description={null}
            disabled={false}
            testId="preset-sampler-stream"
          />
        </div>
        <div className={styles.formWide}>
          <TextArea
            value={stopText ?? stopLinesOf(shown.sampler.stop)}
            onChange={setStopText}
            label={t('libraryPresetStop')}
            hint={t('libraryPresetStopHint')}
            error={null}
            placeholder=""
            rows={3}
            minRows={2}
            maxRows={8}
            monospace={true}
            disabled={false}
            testId="preset-sampler-stop"
            spellCheck={false}
          />
        </div>
      </div>

      <h3 className={styles.rowLabel}>{t('libraryPresetPrompts')}</h3>
      <ul className={styles.list}>
        {shown.prompts.map((prompt) => (
          <li key={prompt.identifier} className={styles.row} data-testid="preset-prompt">
            <div className={styles.form}>
              <div className={`${styles.formWide} ${styles.checkboxRow}`}>
                <Toggle
                  checked={enabledOf(prompt.identifier)}
                  onChange={(enabled) => togglePrompt(prompt.identifier, enabled)}
                  label={prompt.name === '' ? prompt.identifier : prompt.name}
                  description={prompt.marker ? t('libraryPresetPromptMarker') : null}
                  disabled={false}
                  testId={`preset-prompt-enabled-${prompt.identifier}`}
                />
              </div>
              {prompt.marker ? null : (
                <div className={styles.formWide}>
                  <TextArea
                    value={prompt.content}
                    onChange={(content) => editPrompt(prompt.identifier, content)}
                    label={t('libraryPresetPromptContent')}
                    hint={null}
                    error={null}
                    placeholder=""
                    rows={4}
                    minRows={2}
                    maxRows={16}
                    monospace={false}
                    disabled={false}
                    testId={`preset-prompt-content-${prompt.identifier}`}
                    spellCheck={true}
                  />
                </div>
              )}
            </div>
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Presets: the list of preset files, and the editor behind each editable one. */
export const PresetsSection = () => {
  const t = useTranslate()
  const presets = useChatStore((state) => state.presets)
  const activePreset = useChatStore((state) => state.settings?.activePreset ?? '')
  const [open, setOpen] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<PresetView | null>(null)
  const importRef = useRef<HTMLInputElement>(null)

  if (open !== null) {
    return <PresetEditor name={open} onBack={() => setOpen(null)} />
  }

  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <h2 className={styles.sectionTitle}>{t('librarySectionPresets')}</h2>
        <span className={styles.toolbarSpacer} />
        <Button variant="outlined" size="s" data-testid="preset-import" onClick={() => importRef.current?.click()}>
          <IconUpload16 />
          {t('libraryImport')}
        </Button>
      </div>
      <input
        ref={importRef}
        type="file"
        hidden
        accept=".json,application/json"
        data-testid="preset-import-input"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (file) {
            void importPreset(file).catch(() => undefined)
          }
        }}
      />
      {presets.length === 0 ? (
        <p className={styles.hint}>{t('libraryPresetNew')}</p>
      ) : (
        <ul className={styles.list}>
          {presets.map((preset) => {
            const active = preset.name === activePreset
            return (
              <li key={preset.name} className={`${styles.row} ${active ? styles.rowActive : ''}`} data-testid="preset-item">
                <button
                  type="button"
                  className={`${styles.rowText} ${styles.rowClickable}`}
                  data-testid="preset-open"
                  onClick={() => setOpen(preset.name)}
                >
                  <span className={styles.labelWithTag}>
                    <IconSliders16 />
                    <span className={styles.rowLabel}>{preset.name}</span>
                    {active ? <Tag tone="mint" onRemove={null}>{t('libraryInUse')}</Tag> : null}
                  </span>
                  <span className={styles.rowHint}>
                    {t('libraryEntryCount', { count: preset.promptCount })}
                    {isEditable(preset.kind) ? '' : ` · ${t('libraryPresetReadOnly')}`}
                  </span>
                </button>
                <div className={styles.rowActions}>
                  <IconButton
                    size="xs"
                    tone={active ? 'primary' : 'tertiary'}
                    icon={active ? <IconStarFill16 /> : <IconStar16 />}
                    tooltip={active ? t('libraryInUse') : t('libraryPresetActivate')}
                    disabled={active || !isEditable(preset.kind)}
                    data-testid="preset-activate"
                    onClick={() => void patchSettings({ activePreset: preset.name })}
                  />
                  <IconButton
                    size="xs"
                    tone="tertiary"
                    icon={<IconCopy16 />}
                    tooltip={t('libraryDuplicate')}
                    data-testid="preset-duplicate"
                    onClick={() => void duplicatePreset(preset.name).catch(() => undefined)}
                  />
                  <IconButton
                    size="xs"
                    tone="tertiary"
                    icon={<IconDownload16 />}
                    tooltip={t('libraryExport')}
                    data-testid="preset-export"
                    onClick={() => void exportPreset(preset.name).catch(() => undefined)}
                  />
                  <IconButton
                    size="xs"
                    tone="tertiary"
                    icon={<IconTrash16 />}
                    tooltip={t('libraryDelete')}
                    data-testid="preset-delete"
                    onClick={() => setDeleting(preset)}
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
        description={t('libraryDeletePresetBody')}
        confirmLabel={t('delete')}
        cancelLabel={t('cancel')}
        tone="danger"
        busy={false}
        onConfirm={() => {
          if (deleting !== null) {
            void removePreset(deleting.name).catch(() => undefined)
          }
          setDeleting(null)
        }}
        onCancel={() => setDeleting(null)}
      />
    </div>
  )
}
