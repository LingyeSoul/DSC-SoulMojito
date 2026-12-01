/**
 * The JSR panel: the three script trees, global script variables and the
 * runtime switches that gate what card scripts may reach.
 *
 * Reads and writes go through the typed Tavern RPC; no script body is executed
 * here. Running a character script stays in the existing card-scripts dialog,
 * which owns the sandboxed frame and the helper bridge.
 */
import { useEffect, useState } from 'react'
import type { ChatVariableValue, CharacterSummary } from '@dsc/contracts'
import { useAsyncValue } from '../../../../app/useAsyncValue.js'
import { useTranslate } from '../../../../i18n/index.js'
import { patchSettings } from '../../../../services/chat/store.js'
import { useChatStore } from '../../../../services/chat/state.js'
import { tavernRpc } from '../../../../services/tavern/rpc.js'
import { Button } from '../../../base/Button.js'
import { IconButton } from '../../../base/IconButton.js'
import { IconPlay16, IconPlus16, IconTrash16 } from '../../../base/icons-extra.js'
import { LoadStatus } from '../../../base/LoadStatus.js'
import { Select } from '../../../base/Select.js'
import { TextField } from '../../../base/TextField.js'
import { Toggle } from '../../../base/Toggle.js'
import { showToast } from '../../../base/toastState.js'
import { CardScriptsDialog } from '../../../library/CardScriptsDialog.js'
import styles from '../../Panel.module.css'
import { ScriptTreeEditor } from './ScriptTreeEditor.js'
import { countStoredScripts, toRawNode, toScriptDrafts, type ScriptNodeDraft } from './tree.js'
import jsr from './JsrSection.module.css'

interface VariableRow {
  readonly key: string
  readonly value: string
}

const variableRowOf = ([key, value]: [string, ChatVariableValue]): VariableRow => ({
  key,
  value: String(value),
})

const variableOf = (raw: string): ChatVariableValue => {
  const trimmed = raw.trim()
  if (trimmed === 'true') {
    return true
  }
  if (trimmed === 'false') {
    return false
  }
  if (trimmed !== '' && Number.isFinite(Number(trimmed))) {
    return Number(trimmed)
  }
  return raw
}

const hasInvalidVariables = (rows: readonly VariableRow[]): boolean =>
  rows.some((row) => row.key.trim() === '') ||
  new Set(rows.map((row) => row.key.trim())).size !== rows.length

/** The JSR section body. */
export const JsrSection = () => {
  const t = useTranslate()
  const characters = useChatStore((state) => state.characters)
  const presets = useChatStore((state) => state.presets)
  const settings = useChatStore((state) => state.settings)
  const global = useAsyncValue(() => tavernRpc.call('script.globalTrees', null), 'jsr-global-trees')
  const variables = useAsyncValue(() => tavernRpc.call('script.variables', null), 'jsr-variables')
  const [globalDraft, setGlobalDraft] = useState<readonly ScriptNodeDraft[]>([])
  const [variableRows, setVariableRows] = useState<readonly VariableRow[]>([])
  const [savingGlobal, setSavingGlobal] = useState(false)
  const [savingVariables, setSavingVariables] = useState(false)
  const [savingPreset, setSavingPreset] = useState(false)
  const [scriptsOf, setScriptsOf] = useState<CharacterSummary | null>(null)

  const presetOptions = presets.map((preset) => ({ value: preset.name, label: preset.name }))
  const [presetName, setPresetName] = useState(() => settings?.activePreset ?? '')
  const preset = useAsyncValue(
    () =>
      presetName === ''
        ? Promise.resolve({ scriptTrees: [] })
        : tavernRpc.call('preset.scripts', { name: presetName }),
    presetName === '' ? null : presetName
  )
  const [presetDraft, setPresetDraft] = useState<readonly ScriptNodeDraft[]>([])
  const [presetReady, setPresetReady] = useState(false)

  useEffect(() => {
    if (global.value !== null) {
      setGlobalDraft(toScriptDrafts(global.value.scriptTrees))
    }
  }, [global.value])

  useEffect(() => {
    if (variables.value !== null) {
      setVariableRows(Object.entries(variables.value.globals).map(variableRowOf))
    }
  }, [variables.value])

  useEffect(() => {
    setPresetReady(false)
    setPresetDraft([])
  }, [presetName])

  useEffect(() => {
    if (preset.value !== null) {
      setPresetDraft(toScriptDrafts(preset.value.scriptTrees))
      setPresetReady(true)
    }
  }, [preset.value])

  useEffect(() => {
    if (presetName === '' && presets.length > 0) {
      setPresetName(presets[0].name)
    }
  }, [presetName, presets])

  const saveGlobal = async (): Promise<void> => {
    setSavingGlobal(true)
    try {
      await tavernRpc.call('script.globalTrees.put', { scriptTrees: globalDraft.map(toRawNode) })
      showToast(t('jsrSaved'))
      global.reload()
    } catch (error) {
      showToast({
        type: 'error',
        key: 'loadFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
      })
    } finally {
      setSavingGlobal(false)
    }
  }

  const savePreset = async (): Promise<void> => {
    if (presetName === '') {
      return
    }
    setSavingPreset(true)
    try {
      await tavernRpc.call('preset.scripts.put', {
        name: presetName,
        scriptTrees: presetDraft.map(toRawNode),
      })
      showToast(t('jsrSaved'))
      preset.reload()
    } catch (error) {
      showToast({
        type: 'error',
        key: 'loadFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
      })
    } finally {
      setSavingPreset(false)
    }
  }

  const saveVariables = async (): Promise<void> => {
    if (hasInvalidVariables(variableRows)) {
      showToast(t('jsrInvalidVariable'))
      return
    }
    setSavingVariables(true)
    try {
      const globals = Object.fromEntries(
        variableRows.map((row) => [row.key.trim(), variableOf(row.value)])
      ) as Record<string, ChatVariableValue>
      await tavernRpc.call('script.variables.replace', { scriptId: null, variables: globals })
      showToast(t('jsrSavedVariables'))
      variables.reload()
    } catch (error) {
      showToast({
        type: 'error',
        key: 'loadFailed',
        params: { message: error instanceof Error ? error.message : String(error) },
      })
    } finally {
      setSavingVariables(false)
    }
  }

  const settingsReady = settings !== null

  return (
    <div className={styles.stack} data-testid="full-panel-jsr">
      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{t('jsrGlobalTitle')}</h2>
          <span
            className={styles.countPill}
            data-testid="jsr-global-count"
            data-count={String(countStoredScripts(global.value?.scriptTrees ?? []))}
          >
            {t('jsrScriptCount', { count: countStoredScripts(global.value?.scriptTrees ?? []) })}
          </span>
        </div>
        <p className={styles.empty}>{t('jsrGlobalHint')}</p>
        {global.error === null ? null : <LoadStatus error={global.error} onRetry={global.reload} />}
        {global.value === null ? null : (
          <>
            <ScriptTreeEditor
              nodes={globalDraft}
              onChange={setGlobalDraft}
              testIdPrefix="jsr-global"
            />
            <div className={jsr.saveRow}>
              <Button
                variant="primary"
                size="s"
                data-testid="jsr-global-save"
                disabled={savingGlobal}
                onClick={() => void saveGlobal()}
              >
                {t('jsrSaveTree')}
              </Button>
            </div>
          </>
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{t('jsrPresetTitle')}</h2>
          <span className={styles.countPill}>
            {t('jsrScriptCount', { count: countStoredScripts(preset.value?.scriptTrees ?? []) })}
          </span>
        </div>
        <p className={styles.empty}>{t('jsrPresetHint')}</p>
        {presets.length === 0 ? (
          <p className={styles.empty}>{t('jsrNoPresets')}</p>
        ) : (
          <>
            <Select
              value={presetName}
              options={presetOptions}
              onChange={setPresetName}
              placeholder={t('jsrSelectPreset')}
              ariaLabel={t('jsrSelectPreset')}
              testId="jsr-preset-select"
            />
            {preset.error === null ? null : (
              <LoadStatus error={preset.error} onRetry={preset.reload} />
            )}
            {preset.value === null ? null : (
              <>
                <ScriptTreeEditor
                  nodes={presetDraft}
                  onChange={setPresetDraft}
                  testIdPrefix="jsr-preset"
                />
                <div className={jsr.saveRow}>
                  <Button
                    variant="primary"
                    size="s"
                    disabled={savingPreset || presetName === '' || !presetReady}
                    onClick={() => void savePreset()}
                  >
                    {t('jsrSaveTree')}
                  </Button>
                </div>
              </>
            )}
          </>
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{t('jsrCharacterTitle')}</h2>
          <span className={styles.countPill}>{characters.length}</span>
        </div>
        <p className={styles.empty}>{t('jsrCharacterHint')}</p>
        {characters.length === 0 ? (
          <p className={styles.empty}>{t('jsrNoCharacters')}</p>
        ) : (
          <ul className={jsr.characterList} data-testid="jsr-character-list">
            {characters.map((character) => (
              <li key={character.name} className={jsr.characterRow}>
                <span className={jsr.characterName}>{character.nickname}</span>
                <Button
                  variant="outlined"
                  size="s"
                  onClick={() => setScriptsOf(character)}
                  data-testid={`jsr-character-${character.name}`}
                >
                  <IconPlay16 />
                  {t('jsrRunCharacterScripts')}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.cardHeader}>
          <h2 className={styles.sectionTitle}>{t('jsrVariablesTitle')}</h2>
          <span className={styles.countPill}>{variableRows.length}</span>
        </div>
        <p className={styles.empty}>{t('jsrVariablesHint')}</p>
        {variables.error === null ? null : (
          <LoadStatus error={variables.error} onRetry={variables.reload} />
        )}
        {variables.value === null ? null : (
          <>
            <div className={jsr.variableList}>
              {variableRows.map((row, index) => (
                <div key={String(index)} className={jsr.variableRow}>
                  <div className={jsr.variableName}>
                    <TextField
                      value={row.key}
                      onChange={(key) =>
                        setVariableRows(
                          variableRows.map((entry, entryIndex) =>
                            entryIndex === index ? { ...entry, key } : entry
                          )
                        )
                      }
                      label={null}
                      ariaLabel={t('jsrVariableName')}
                      hint={null}
                      error={null}
                      placeholder={t('jsrVariableName')}
                      type="text"
                      name=""
                      autoComplete="off"
                      disabled={false}
                      testId={`jsr-variable-key-${String(index)}`}
                      maxLength={null}
                    />
                  </div>
                  <div className={jsr.variableValue}>
                    <TextField
                      value={row.value}
                      onChange={(value) =>
                        setVariableRows(
                          variableRows.map((entry, entryIndex) =>
                            entryIndex === index ? { ...entry, value } : entry
                          )
                        )
                      }
                      label={null}
                      ariaLabel={t('jsrVariableValue')}
                      hint={null}
                      error={null}
                      placeholder={t('jsrVariableValue')}
                      type="text"
                      name=""
                      autoComplete="off"
                      disabled={false}
                      testId={`jsr-variable-value-${String(index)}`}
                      maxLength={null}
                    />
                  </div>
                  <IconButton
                    size="xs"
                    tone="tertiary"
                    icon={<IconTrash16 />}
                    tooltip={t('remove')}
                    onClick={() =>
                      setVariableRows(
                        variableRows.filter((_entry, entryIndex) => entryIndex !== index)
                      )
                    }
                  />
                </div>
              ))}
            </div>
            <div className={jsr.saveRow}>
              <Button
                variant="outlined"
                size="s"
                onClick={() => setVariableRows([...variableRows, { key: '', value: '' }])}
              >
                <IconPlus16 />
                {t('jsrAddVariable')}
              </Button>
              <Button
                variant="primary"
                size="s"
                data-testid="jsr-variables-save"
                disabled={savingVariables}
                onClick={() => void saveVariables()}
              >
                {t('save')}
              </Button>
            </div>
          </>
        )}
      </section>

      <section className={styles.card}>
        <h2 className={styles.sectionTitle}>{t('jsrRuntimeTitle')}</h2>
        <p className={styles.empty}>{t('jsrRuntimeHint')}</p>
        {settingsReady ? (
          <div className={jsr.toggles}>
            <Toggle
              checked={settings.cardScriptsAutoRun}
              onChange={(checked) => void patchSettings({ cardScriptsAutoRun: checked })}
              label={t('jsrToggleCardScripts')}
              description={null}
              disabled={false}
              testId="jsr-toggle-card-scripts"
            />
            <Toggle
              checked={settings.allowPresetTemplates}
              onChange={(checked) => void patchSettings({ allowPresetTemplates: checked })}
              label={t('jsrTogglePresetTemplates')}
              description={null}
              disabled={false}
              testId="jsr-toggle-preset-templates"
            />
            <Toggle
              checked={settings.allowMvuRuleScripts}
              onChange={(checked) => void patchSettings({ allowMvuRuleScripts: checked })}
              label={t('jsrToggleMvuScripts')}
              description={null}
              disabled={false}
              testId="jsr-toggle-mvu-scripts"
            />
            <Toggle
              checked={settings.allowMessageFrontendWrites}
              onChange={(checked) => void patchSettings({ allowMessageFrontendWrites: checked })}
              label={t('jsrToggleFrontendWrites')}
              description={null}
              disabled={false}
              testId="jsr-toggle-frontend-writes"
            />
          </div>
        ) : null}
      </section>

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
