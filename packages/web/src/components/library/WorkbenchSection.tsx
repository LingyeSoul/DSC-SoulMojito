import { useEffect, useState } from 'react'
import type {
  CharacterSummary,
  WorkbenchAssetKind,
  WorkbenchNativeStateView,
  WorkbenchPlanView,
} from '@dsc/contracts'
import { useAsyncValue } from '../../app/useAsyncValue.js'
import { useTranslate } from '../../i18n/index.js'
import { useChatStore } from '../../services/chat/store.js'
import { toAgentProvider, useActiveProvider } from '../../services/provider.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { showToast } from '../base/toastState.js'
import { Button } from '../base/Button.js'
import { TextArea } from '../base/TextArea.js'
import { TextField } from '../base/TextField.js'
import styles from './WorkbenchSection.module.css'

const jsonText = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value, null, 2)

/** Plan-first card editing: inventory, instructions, diff review, apply/reject and audition. */
export const WorkbenchSection = () => {
  const t = useTranslate()
  const active = useActiveProvider()
  const provider = active === null ? null : toAgentProvider(active)
  const settings = useChatStore((state) => state.settings)
  const inventory = useAsyncValue(() => tavernRpc.call('workbench.inventory', null), 'workbench.inventory')
  const plans = useAsyncValue(() => tavernRpc.call('workbench.plans', null), 'workbench.plans')
  const [mode, setMode] = useState<'panel' | 'native'>('panel')
  const [assetKind, setAssetKind] = useState<WorkbenchAssetKind>('character')
  const [selected, setSelected] = useState<string | null>(null)
  const [instructions, setInstructions] = useState('')
  const [scenario, setScenario] = useState('')
  const [audition, setAudition] = useState('')
  const [native, setNative] = useState<WorkbenchNativeStateView | null>(null)
  const [nativePrompt, setNativePrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const characters: readonly CharacterSummary[] = inventory.value?.characters ?? []
  const worlds = inventory.value?.worlds ?? []
  const presets = inventory.value?.presets ?? []
  const pending: readonly WorkbenchPlanView[] = plans.value ?? []
  const targets: readonly { readonly name: string; readonly label: string }[] =
    assetKind === 'character' || assetKind === 'mvu'
      ? characters.map((character) => ({ name: character.name, label: character.nickname }))
      : assetKind === 'world'
        ? worlds.map((world) => ({ name: world.name, label: world.name }))
        : presets.map((preset) => ({ name: preset.name, label: preset.name }))
  const maxTokens = settings?.defaultResponseTokens ?? 1024
  const newLabel =
    assetKind === 'character'
      ? t('workbenchNewCard')
      : assetKind === 'mvu'
        ? t('workbenchSelectMvuCard')
        : assetKind === 'world'
          ? t('workbenchNewWorld')
          : t('workbenchNewPreset')

  useEffect(() => {
    if (mode !== 'native' || native !== null) {
      return
    }
    let cancelled = false
    tavernRpc
      .call('workbench.native.state', null)
      .then((state) => {
        if (!cancelled) {
          setNative(state)
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      })
    return () => {
      cancelled = true
    }
  }, [mode, native])

  const act = async (operation: () => Promise<void>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await operation()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }

  const propose = (): void => {
    if (provider === null) {
      setError(t('workbenchProviderMissing'))
      return
    }
    const text = instructions.trim()
    if (text === '') {
      return
    }
    void act(async () => {
      await tavernRpc.call('workbench.plan', {
        asset: assetKind,
        character: selected,
        instructions: text,
        provider,
        maxResponseTokens: maxTokens,
      })
      plans.reload()
    })
  }

  const apply = (plan: WorkbenchPlanView): void => {
    void act(async () => {
      await tavernRpc.call('workbench.apply', { id: plan.id })
      showToast({ key: 'workbenchApplied' })
      plans.reload()
      inventory.reload()
    })
  }

  const reject = (plan: WorkbenchPlanView): void => {
    void act(async () => {
      await tavernRpc.call('workbench.reject', { id: plan.id })
      plans.reload()
    })
  }

  const runAudition = (): void => {
    if (provider === null || selected === null || scenario.trim() === '') {
      return
    }
    void act(async () => {
      const result = await tavernRpc.call('workbench.audition', {
        character: selected,
        scenario: scenario.trim(),
        provider,
        maxResponseTokens: maxTokens,
      })
      setAudition(result.text)
    })
  }

  const runNative = (): void => {
    if (provider === null || nativePrompt.trim() === '') {
      return
    }
    void act(async () => {
      const state = await tavernRpc.call('workbench.native.run', {
        provider,
        prompt: nativePrompt.trim(),
        maxResponseTokens: maxTokens,
      })
      setNative(state)
      setNativePrompt('')
      plans.reload()
      inventory.reload()
    })
  }

  const resetNative = (): void => {
    void act(async () => {
      await tavernRpc.call('workbench.native.reset', null)
      setNative({ messages: [], plans: pending })
    })
  }

  return (
    <div className={styles.stack}>
      <div className={styles.targetRow}>
        <label className={styles.modeLabel}>
          {t('workbenchMode')}
          <select
            className={styles.select}
            data-testid="workbench-mode"
            value={mode}
            onChange={(event) => setMode(event.currentTarget.value === 'native' ? 'native' : 'panel')}
          >
            <option value="panel">{t('workbenchModePanel')}</option>
            <option value="native">{t('workbenchModeNative')}</option>
          </select>
        </label>
      </div>
      {mode === 'panel' ? (
        <>
          <p className={styles.hint}>{t('workbenchHint')}</p>
          <div className={styles.targetRow}>
            <select
              className={styles.select}
              aria-label={t('workbenchAsset')}
              data-testid="workbench-asset"
              value={assetKind}
              onChange={(event) => {
                setAssetKind(event.currentTarget.value as WorkbenchAssetKind)
                setSelected(null)
              }}
            >
              <option value="character">{t('workbenchAssetCharacter')}</option>
              <option value="world">{t('workbenchAssetWorld')}</option>
              <option value="preset">{t('workbenchAssetPreset')}</option>
              <option value="mvu">{t('workbenchAssetMvu')}</option>
            </select>
            <select
              className={styles.select}
              aria-label={
                assetKind === 'character'
                  ? t('workbenchSelectCharacter')
                  : assetKind === 'world'
                    ? t('workbenchSelectWorld')
                    : t('workbenchSelectPreset')
              }
              data-testid="workbench-select"
              value={selected ?? ''}
              onChange={(event) => setSelected(event.currentTarget.value === '' ? null : event.currentTarget.value)}
            >
              <option value="">{newLabel}</option>
              {targets.map((target) => (
                <option key={target.name} value={target.name}>
                  {target.label}
                </option>
              ))}
            </select>
            <span className={styles.targetHint}>{selected === null ? newLabel : selected}</span>
          </div>
          <TextArea
            value={instructions}
            onChange={setInstructions}
            label={t('workbenchInstructions')}
            ariaLabel={t('workbenchInstructions')}
            hint={null}
            error={null}
            placeholder={t('workbenchInstructionsPlaceholder')}
            rows={4}
            minRows={3}
            maxRows={8}
            monospace={false}
            disabled={busy}
            testId="workbench-instructions"
            spellCheck={false}
          />
          <div className={styles.actions}>
            <Button
              size="s"
              disabled={busy || instructions.trim() === ''}
              data-testid="workbench-propose"
              onClick={propose}
            >
              {t('workbenchGenerate')}
            </Button>
          </div>
        </>
      ) : (
        <section className={styles.native}>
          <p className={styles.hint}>{t('workbenchNativeHint')}</p>
          <div className={styles.messages} data-testid="workbench-native-messages">
            {(native?.messages ?? []).length === 0 ? (
              <p className={styles.muted}>{t('workbenchNativeEmpty')}</p>
            ) : (
              (native?.messages ?? []).map((message) => (
                <article
                  key={message.id}
                  className={message.role === 'user' ? styles.nativeUser : styles.nativeAssistant}
                >
                  <strong>
                    {t(message.role === 'user' ? 'workbenchNativeYou' : 'workbenchNativeAgent')}
                  </strong>
                  <p>{message.text}</p>
                  {message.tools.length === 0 ? null : (
                    <details className={styles.tools}>
                      <summary>{t('workbenchNativeTools')}</summary>
                      {message.tools.map((tool, index) => (
                        <div key={`${message.id}-${String(index)}`} className={styles.tool}>
                          <code>{tool.toolName}</code>
                          <pre>{tool.args}</pre>
                          <pre className={tool.isError ? styles.toolError : undefined}>{tool.result}</pre>
                        </div>
                      ))}
                    </details>
                  )}
                </article>
              ))
            )}
          </div>
          <TextArea
            value={nativePrompt}
            onChange={setNativePrompt}
            label={t('workbenchNativePlaceholder')}
            ariaLabel={t('workbenchNativePlaceholder')}
            hint={null}
            error={null}
            placeholder={t('workbenchNativePlaceholder')}
            rows={3}
            minRows={3}
            maxRows={8}
            monospace={false}
            disabled={busy}
            testId="workbench-native-input"
            spellCheck={false}
          />
          <div className={styles.actions}>
            <Button
              size="s"
              disabled={busy || nativePrompt.trim() === '' || provider === null}
              data-testid="workbench-native-send"
              onClick={runNative}
            >
              {busy ? t('workbenchNativeBusy') : t('workbenchNativeSend')}
            </Button>
            <Button
              size="s"
              variant="outlined"
              disabled={busy}
              data-testid="workbench-native-reset"
              onClick={resetNative}
            >
              {t('workbenchNativeReset')}
            </Button>
          </div>
        </section>
      )}
      {provider === null ? <p className={styles.muted}>{t('workbenchProviderMissing')}</p> : null}
      {error === null ? null : (
        <p className={styles.error} data-testid="workbench-error">
          {t('workbenchFailed', { message: error })}
        </p>
      )}
      <section className={styles.section}>
        <h3 className={styles.title}>{t('workbenchPlans')}</h3>
        {pending.length === 0 ? (
          <p className={styles.muted}>{t('workbenchNoPlans')}</p>
        ) : (
          <ul className={styles.plans} data-testid="workbench-plans">
            {pending.map((plan) => (
              <li key={plan.id} className={styles.plan}>
                <div className={styles.planHead}>
                  <strong>{plan.name}</strong>
                  <span className={styles.muted}>{plan.action === 'create' ? t('workbenchNewCard') : plan.character}</span>
                </div>
                <p className={styles.instructions}>{plan.instructions}</p>
                <div className={styles.changes}>
                  <div className={styles.changeHead}>
                    <span>{t('workbenchField')}</span>
                    <span>{t('workbenchBefore')}</span>
                    <span>{t('workbenchAfter')}</span>
                  </div>
                  {plan.changes.map((change) => (
                    <div key={change.field} className={styles.change}>
                      <code>{change.field}</code>
                      <pre>{jsonText(change.before)}</pre>
                      <pre>{jsonText(change.after)}</pre>
                    </div>
                  ))}
                </div>
                <div className={styles.actions}>
                  <Button
                    size="s"
                    variant="outlined"
                    disabled={busy}
                    data-testid={`workbench-reject-${plan.id}`}
                    onClick={() => reject(plan)}
                  >
                    {t('workbenchReject')}
                  </Button>
                  <Button
                    size="s"
                    disabled={busy}
                    data-testid={`workbench-apply-${plan.id}`}
                    onClick={() => apply(plan)}
                  >
                    {t('workbenchApply')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
      {mode !== 'panel' || assetKind !== 'character' || selected === null ? null : (
        <section className={styles.section}>
          <h3 className={styles.title}>{t('workbenchAudition')}</h3>
          <TextField
            value={scenario}
            onChange={setScenario}
            label={t('workbenchAuditionScenario')}
            hint={null}
            error={null}
            placeholder={t('workbenchAuditionScenario')}
            type="text"
            name="workbench-audition-scenario"
            autoComplete="off"
            disabled={busy}
            testId="workbench-audition-scenario"
            maxLength={500}
          />
          <div className={styles.actions}>
            <Button
              size="s"
              variant="outlined"
              disabled={busy || scenario.trim() === '' || provider === null}
              data-testid="workbench-audition-run"
              onClick={runAudition}
            >
              {t('workbenchAuditionRun')}
            </Button>
          </div>
          <p className={styles.audition} data-testid="workbench-audition-result">
            {audition === '' ? t('workbenchAuditionEmpty') : audition}
          </p>
        </section>
      )}
    </div>
  )
}