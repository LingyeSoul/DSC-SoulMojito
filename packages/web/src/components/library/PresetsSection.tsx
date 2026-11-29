import { useRef, useState } from 'react'
import type {
  PresetDetailView,
  PresetOrderEntryView,
  PresetPromptRole,
  PresetPromptView,
  PresetSampler,
  PresetView,
} from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate, type TranslationKey } from '../../i18n/index.js'
import { previewTemplate } from '../../services/chat/actions.js'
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
import { Field } from '../base/Field.js'
import { IconButton } from '../base/IconButton.js'
import {
  IconChevronLeft16,
  IconChevronDown16,
  IconCopy16,
  IconExport16,
  IconEye16,
  IconImport16,
  IconPencil16,
  IconPlus16,
  IconSliders16,
  IconStar16,
  IconStarFill16,
  IconTrash16,
  IconChevronUp16,
} from '../base/icons-extra.js'
import { LoadStatus } from '../base/LoadStatus.js'
import { NumberField } from '../base/NumberField.js'
import { RenameDialog } from '../base/RenameDialog.js'
import { Select } from '../base/Select.js'
import { Tag } from '../base/Tag.js'
import { TextArea } from '../base/TextArea.js'
import { TextField } from '../base/TextField.js'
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

/** ST's character id for the shared chat-completion order set; used when none exists yet. */
const DEFAULT_ORDER_CHARACTER_ID = 100001

/** SillyTavern's `injection_position` for a prompt injected into the chat at a depth. */
const INJECTION_AT_DEPTH = 1

/** Replaces the nth entry with an identifier; duplicate identifiers stay independent while edited. */
const updateOrderOccurrence = (
  order: readonly PresetOrderEntryView[],
  identifier: string,
  occurrence: number,
  update: (entry: PresetOrderEntryView) => PresetOrderEntryView
): readonly PresetOrderEntryView[] => {
  let seen = 0
  return order.map((entry) => {
    if (entry.identifier !== identifier) {
      return entry
    }
    const current = seen
    seen += 1
    return current === occurrence ? update(entry) : entry
  })
}

/** A prompt with its position in the file array, which stays put while the row is edited. */
interface PresetPromptRow {
  readonly prompt: PresetPromptView
  readonly promptIndex: number
}

/** The last EJS preview the editor asked for; `running` is true until the runtime answers. */
interface PromptPreview {
  readonly promptId: string
  readonly running: boolean
  readonly rendered: boolean
  readonly text: string
  readonly error: string | null
}

/** Prompts in the order the first prompt_order set sends them; the rest keep their file order. */
const orderedPrompts = (preset: PresetDetailView): readonly PresetPromptRow[] => {
  const positions = new Map<string, number>()
  for (const [index, entry] of (preset.promptOrder[0]?.order ?? []).entries()) {
    if (!positions.has(entry.identifier)) {
      positions.set(entry.identifier, index)
    }
  }
  return preset.prompts
    .map((prompt, promptIndex) => ({ prompt, promptIndex }))
    .sort((left, right) => {
      const leftPosition = positions.get(left.prompt.identifier) ?? Number.MAX_SAFE_INTEGER
      const rightPosition = positions.get(right.prompt.identifier) ?? Number.MAX_SAFE_INTEGER
      return leftPosition === rightPosition
        ? left.promptIndex - right.promptIndex
        : leftPosition - rightPosition
    })
}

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
  const [preview, setPreview] = useState<PromptPreview | null>(null)
  const previewTicket = useRef(0)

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

  const occurrenceOf = (promptIndex: number): number => {
    const identifier = shown.prompts[promptIndex].identifier
    return shown.prompts
      .slice(0, promptIndex)
      .filter((prompt) => prompt.identifier === identifier).length
  }

  const togglePrompt = (promptIndex: number, enabled: boolean): void => {
    const prompt = shown.prompts[promptIndex]
    const occurrence = occurrenceOf(promptIndex)
    copy.edit({
      ...shown,
      promptOrder: shown.promptOrder.map((set) => ({
        ...set,
        order: updateOrderOccurrence(set.order, prompt.identifier, occurrence, (entry) => ({
          ...entry,
          enabled,
        })),
      })),
    })
  }

  const enabledOf = (promptIndex: number): boolean => {
    const prompt = shown.prompts[promptIndex]
    const occurrence = occurrenceOf(promptIndex)
    return shown.promptOrder.some(
      (set) =>
        set.order.filter((entry) => entry.identifier === prompt.identifier)[occurrence]?.enabled ===
        true
    )
  }

  const identifierIssue = (prompt: PresetPromptView): string | null => {
    if (prompt.identifier.trim() === '') {
      return t('libraryPresetPromptIdentifierRequired')
    }
    return shown.prompts.some(
      (other) => other !== prompt && other.identifier === prompt.identifier
    )
      ? t('libraryPresetPromptIdentifierDuplicate')
      : null
  }
  const promptsValid = shown.prompts.every((prompt) => identifierIssue(prompt) === null)

  const save = async (): Promise<void> => {
    if (!promptsValid) {
      return
    }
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

  const patchPrompt = (promptIndex: number, patch: Partial<PresetPromptView>): void =>
    copy.edit({
      ...shown,
      prompts: shown.prompts.map((prompt, index) =>
        index === promptIndex ? { ...prompt, ...patch } : prompt
      ),
    })

  const editPrompt = (promptIndex: number, content: string): void =>
    patchPrompt(promptIndex, { content })

  /** Renders one prompt's EJS with the open chat; the latest click owns the result. */
  const previewPrompt = async (promptId: string, code: string): Promise<void> => {
    previewTicket.current += 1
    const ticket = previewTicket.current
    setPreview({ promptId, running: true, rendered: false, text: '', error: null })
    const result = await previewTemplate(code)
    if (previewTicket.current !== ticket) {
      return
    }
    setPreview({ promptId, running: false, ...result })
  }

  /** Renames one prompt and the matching order slot, keeping its place in the order. */
  const renamePrompt = (promptIndex: number, next: string): void => {
    const prompt = shown.prompts[promptIndex]
    const occurrence = occurrenceOf(promptIndex)
    copy.edit({
      ...shown,
      prompts: shown.prompts.map((candidate, index) =>
        index === promptIndex ? { ...candidate, identifier: next } : candidate
      ),
      promptOrder: shown.promptOrder.map((set) => ({
        ...set,
        order: updateOrderOccurrence(set.order, prompt.identifier, occurrence, (entry) => ({
          ...entry,
          identifier: next,
        })),
      })),
    })
  }

  const addPrompt = (): void => {
    let identifier = `custom-${crypto.randomUUID()}`
    while (shown.prompts.some((prompt) => prompt.identifier === identifier)) {
      identifier = `custom-${crypto.randomUUID()}`
    }
    const prompt: PresetPromptView = {
      name: '',
      identifier,
      role: 'system',
      content: '',
      systemPrompt: false,
      marker: false,
      injectionPosition: null,
      injectionDepth: null,
      forbidOverrides: false,
      extra: {},
    }
    const entry = { identifier, enabled: true, extra: {} }
    copy.edit({
      ...shown,
      prompts: [...shown.prompts, prompt],
      promptOrder:
        shown.promptOrder.length === 0
          ? [{ characterId: DEFAULT_ORDER_CHARACTER_ID, order: [entry], extra: {} }]
          : shown.promptOrder.map((set) => ({ ...set, order: [...set.order, entry] })),
    })
  }

  const removePrompt = (promptIndex: number): void => {
    const prompt = shown.prompts[promptIndex]
    const occurrence = occurrenceOf(promptIndex)
    copy.edit({
      ...shown,
      prompts: shown.prompts.filter((_, index) => index !== promptIndex),
      promptOrder: shown.promptOrder.map((set) => {
        let seen = 0
        return {
          ...set,
          order: set.order.filter((entry) => {
            if (entry.identifier !== prompt.identifier) {
              return true
            }
            const current = seen
            seen += 1
            return current !== occurrence
          }),
        }
      }),
    })
  }

  /** Swaps a prompt with its neighbour in the first order set that carries it. */
  const movePrompt = (promptIndex: number, delta: -1 | 1): void => {
    const prompt = shown.prompts[promptIndex]
    const occurrence = occurrenceOf(promptIndex)
    const setIndex = shown.promptOrder.findIndex(
      (set) => set.order.filter((entry) => entry.identifier === prompt.identifier).length > occurrence
    )
    if (setIndex === -1) {
      return
    }
    const set = shown.promptOrder[setIndex]
    const matchingIndices: number[] = []
    set.order.forEach((entry, index) => {
      if (entry.identifier === prompt.identifier) {
        matchingIndices.push(index)
      }
    })
    const index = matchingIndices[occurrence]
    if (index === undefined) {
      return
    }
    const target = index + delta
    if (target < 0 || target >= set.order.length) {
      return
    }
    const order = [...set.order]
    const entry = order[index]
    order.splice(index, 1)
    order.splice(target, 0, entry)
    copy.edit({
      ...shown,
      promptOrder: shown.promptOrder.map((candidate, current) =>
        current === setIndex ? { ...candidate, order } : candidate
      ),
    })
  }

  const roleOptions: readonly { value: PresetPromptRole; label: string; testId: string }[] = [
    { value: 'system', label: t('libraryPresetPromptRoleSystem'), testId: 'preset-prompt-role-option-system' },
    { value: 'user', label: t('libraryPresetPromptRoleUser'), testId: 'preset-prompt-role-option-user' },
    { value: 'assistant', label: t('libraryPresetPromptRoleAssistant'), testId: 'preset-prompt-role-option-assistant' },
  ]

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
  ]

  return (
    <div className={styles.stack} data-testid="preset-editor">
      <div className={styles.toolbar}>
        <IconButton size="xs" tone="tertiary" icon={<IconChevronLeft16 />} tooltip={t('back')} data-testid="preset-back" onClick={onBack} />
        <h2 className={styles.sectionTitle}>{name}</h2>
        <IconButton size="xs" tone="tertiary" icon={<IconPencil16 />} tooltip={t('libraryRename')} data-testid="preset-rename" onClick={() => setRenaming(true)} />
        <span className={styles.toolbarSpacer} />
        <Button variant="primary" size="s" data-testid="preset-save" disabled={saving || !dirty || !tokensValid || !promptsValid} onClick={() => void save()}>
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

      <div className={styles.toolbar}>
        <h3 className={styles.rowLabel}>{t('libraryPresetPrompts')}</h3>
        <span className={styles.toolbarSpacer} />
        <Button variant="outlined" size="s" data-testid="preset-prompt-add" onClick={addPrompt}>
          <IconPlus16 />
          {t('libraryPresetPromptAdd')}
        </Button>
      </div>
      <ul className={styles.list}>
        {orderedPrompts(shown).map(({ prompt, promptIndex }) => {
          const orderSet = shown.promptOrder.find((set) =>
            set.order.some((entry) => entry.identifier === prompt.identifier)
          )
          const orderIndex =
            orderSet === undefined
              ? -1
              : orderSet.order.findIndex((entry) => entry.identifier === prompt.identifier)
          const canMoveUp = orderIndex > 0
          const canMoveDown =
            orderSet !== undefined && orderIndex !== -1 && orderIndex < orderSet.order.length - 1
          const atDepth =
            prompt.marker || prompt.injectionPosition === INJECTION_AT_DEPTH
          return (
            <li key={promptIndex} className={styles.row} data-testid="preset-prompt">
              <div className={styles.editorColumn}>
                <div className={styles.toolbar}>
                  <Toggle
                    checked={enabledOf(promptIndex)}
                    onChange={(enabled) => togglePrompt(promptIndex, enabled)}
                    label={prompt.name === '' ? prompt.identifier : prompt.name}
                    description={prompt.marker ? t('libraryPresetPromptMarker') : null}
                    disabled={false}
                    testId={`preset-prompt-enabled-${prompt.identifier}`}
                  />
                  <span className={styles.toolbarSpacer} />
                  {/<%[\s\S]*?%>/.test(prompt.content) ? (
                    <IconButton
                      size="xs"
                      tone="tertiary"
                      icon={<IconEye16 />}
                      tooltip={t('libraryPresetPromptPreview')}
                      data-testid={`preset-prompt-preview-${prompt.identifier}`}
                      onClick={() => void previewPrompt(prompt.identifier, prompt.content)}
                    />
                  ) : null}
                  <IconButton
                    size="xs"
                    tone="tertiary"
                    icon={<IconChevronUp16 />}
                    tooltip={t('moveUp')}
                    data-testid={`preset-prompt-up-${prompt.identifier}`}
                    disabled={!canMoveUp}
                    onClick={() => movePrompt(promptIndex, -1)}
                  />
                  <IconButton
                    size="xs"
                    tone="tertiary"
                    icon={<IconChevronDown16 />}
                    tooltip={t('moveDown')}
                    data-testid={`preset-prompt-down-${prompt.identifier}`}
                    disabled={!canMoveDown}
                    onClick={() => movePrompt(promptIndex, 1)}
                  />
                  <IconButton
                    size="xs"
                    tone="tertiary"
                    icon={<IconTrash16 />}
                    tooltip={t('libraryPresetPromptDelete')}
                    data-testid={`preset-prompt-delete-${prompt.identifier}`}
                    onClick={() => removePrompt(promptIndex)}
                  />
                </div>
                <div className={styles.form}>
                  <TextField
                    value={prompt.name}
                    onChange={(next) => patchPrompt(promptIndex, { name: next })}
                    label={t('libraryPresetPromptName')}
                    hint={null}
                    error={null}
                    placeholder=""
                    type="text"
                    name="preset-prompt-name"
                    autoComplete="off"
                    disabled={false}
                    testId={`preset-prompt-name-${prompt.identifier}`}
                    maxLength={null}
                  />
                  <TextField
                    value={prompt.identifier}
                    onChange={(next) => renamePrompt(promptIndex, next)}
                    label={t('libraryPresetPromptIdentifier')}
                    hint={null}
                    error={identifierIssue(prompt)}
                    placeholder=""
                    type="text"
                    name="preset-prompt-identifier"
                    autoComplete="off"
                    disabled={false}
                    testId={`preset-prompt-identifier-${prompt.identifier}`}
                    maxLength={null}
                  />
                  <Field
                    label={t('libraryPresetPromptRole')}
                    hint={null}
                    error={null}
                    htmlFor={null}
                    testId={null}
                  >
                    <Select
                      value={prompt.role}
                      options={roleOptions.map((option) => ({
                        value: option.value,
                        label: option.label,
                        testId: option.testId,
                      }))}
                      onChange={(next) => patchPrompt(promptIndex, { role: next })}
                      placeholder={t('libraryPresetPromptRole')}
                      ariaLabel={t('libraryPresetPromptRole')}
                      testId={`preset-prompt-role-${prompt.identifier}`}
                      disabled={prompt.marker}
                    />
                  </Field>
                  <div className={styles.checkboxRow}>
                    <Toggle
                      checked={prompt.systemPrompt}
                      onChange={(next) => patchPrompt(promptIndex, { systemPrompt: next })}
                      label={t('libraryPresetPromptSystemPrompt')}
                      description={null}
                      disabled={false}
                      testId={`preset-prompt-system-${prompt.identifier}`}
                    />
                  </div>
                  <div className={styles.checkboxRow}>
                    <Toggle
                      checked={prompt.forbidOverrides}
                      onChange={(next) => patchPrompt(promptIndex, { forbidOverrides: next })}
                      label={t('libraryPresetPromptForbidOverrides')}
                      description={null}
                      disabled={false}
                      testId={`preset-prompt-forbid-${prompt.identifier}`}
                    />
                  </div>
                  <NumberField
                    value={prompt.injectionPosition}
                    onChange={(next) => patchPrompt(promptIndex, { injectionPosition: next })}
                    label={t('libraryPresetPromptInjectionPosition')}
                    hint={t('libraryPresetPromptInjectionPositionHint')}
                    error={null}
                    min={0}
                    max={null}
                    step={1}
                    disabled={false}
                    testId={`preset-prompt-position-${prompt.identifier}`}
                  />
                  <NumberField
                    value={prompt.injectionDepth}
                    onChange={(next) => patchPrompt(promptIndex, { injectionDepth: next })}
                    label={t('libraryPresetPromptInjectionDepth')}
                    hint={atDepth ? null : t('libraryPresetPromptInjectionHint')}
                    error={null}
                    min={0}
                    max={null}
                    step={1}
                    disabled={!atDepth}
                    testId={`preset-prompt-depth-${prompt.identifier}`}
                  />
                  {prompt.marker ? null : (
                    <div className={styles.formWide}>
                      <TextArea
                        value={prompt.content}
                        onChange={(content) => editPrompt(promptIndex, content)}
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
                {preview !== null && preview.promptId === prompt.identifier ? (
                  <div
                    className={styles.preview}
                    data-testid={`preset-prompt-preview-result-${prompt.identifier}`}
                  >
                    <span className={styles.rowLabel}>{t('libraryPresetPromptPreviewResult')}</span>
                    {preview.running ? (
                      <p className={styles.hint}>{t('libraryPresetPromptPreviewRunning')}</p>
                    ) : preview.error !== null ? (
                      <p className={styles.previewError}>{preview.error}</p>
                    ) : preview.rendered ? (
                      <pre className={styles.previewText}>{preview.text}</pre>
                    ) : (
                      <p className={styles.hint}>{t('libraryPresetPromptPreviewNoChat')}</p>
                    )}
                  </div>
                ) : null}
              </div>
            </li>
          )
        })}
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
          <IconImport16 />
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
                    icon={<IconExport16 />}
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
