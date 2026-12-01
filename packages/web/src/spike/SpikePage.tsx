import { useEffect, useRef, useState, type FormEvent } from 'react'
import {
  PROTOCOL_VERSION,
  type AgentAbortRequest,
  type AgentProvider,
  type AgentRunRequest,
  type CanonicalContextInput,
  type StorageProbeCheck,
  type StorageProbeRequest,
  type ToolExecutionEvent,
  type ToolExecutionPhase,
  type WorkerToMain,
} from '@dsc/contracts'
import {
  DEFAULT_PROVIDER_SETTINGS,
  loadProviderSettings,
  saveProviderSettings,
  type ProviderSettings,
} from './settings.js'
import styles from './SpikePage.module.css'

type ProviderKind = 'openai-compatible' | 'faux-tools' | 'faux-slow'
type RunStatus = 'idle' | 'running' | 'finished' | 'aborted' | 'error'

interface ProviderForm {
  baseUrl: string
  model: string
  apiKey: string
  temperature: string
  maxTokens: string
}

interface ToolStepView {
  callId: string
  toolName: string
  phase: ToolExecutionPhase
  args: Readonly<Record<string, unknown>>
  partialResult: string | null
  result: string | null
  isError: boolean
  durationMs: number | null
}

const CANONICAL_CONTEXT: CanonicalContextInput = {
  characterName: 'Test Oracle',
  persona: 'Synthetic character for the P0 spike.',
  worldInfo: 'A synthetic room with one desk.',
  instructions: 'Use the store tools before answering.',
}

const DEFAULT_PROMPT = '请先用工具查看存储里的数据，然后用一句话概括你看到的内容。'

const ARGS_SUMMARY_LIMIT = 320

/** Keeps the id and the Playwright test id of a contract element in lockstep. */
const testId = (id: string) => ({ id, 'data-testid': id })

const toFormState = (settings: ProviderSettings): ProviderForm => ({
  baseUrl: settings.baseUrl,
  model: settings.model,
  apiKey: settings.apiKey,
  temperature: String(settings.temperature),
  maxTokens: String(settings.maxTokens),
})

const isProviderKind = (value: string): value is ProviderKind =>
  value === 'openai-compatible' || value === 'faux-tools' || value === 'faux-slow'

const parseTemperature = (raw: string): number | null => {
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : null
}

const parseMaxTokens = (raw: string): number | null => {
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) ? value : null
}

/** Form values in, persisted/generated settings out; `null` means the numbers are unusable. */
const toProviderSettings = (form: ProviderForm): ProviderSettings | null => {
  const temperature = parseTemperature(form.temperature)
  const maxTokens = parseMaxTokens(form.maxTokens)
  if (temperature === null || maxTokens === null) {
    return null
  }
  return {
    baseUrl: form.baseUrl.trim(),
    model: form.model.trim(),
    apiKey: form.apiKey,
    temperature,
    maxTokens,
  }
}

const toAgentProvider = (kind: ProviderKind, form: ProviderForm): AgentProvider | null => {
  if (kind === 'faux-tools') {
    return { kind: 'faux', scenario: 'tools' }
  }
  if (kind === 'faux-slow') {
    return { kind: 'faux', scenario: 'slow' }
  }
  const settings = toProviderSettings(form)
  if (settings === null) {
    return null
  }
  return {
    kind: 'openai-compatible',
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    temperature: settings.temperature,
    maxTokens: settings.maxTokens,
    reasoningEffort: 'off',
  }
}

/** One row per `callId`: later phases replace the earlier row in place. */
const applyToolStep = (
  steps: readonly ToolStepView[],
  event: ToolExecutionEvent
): readonly ToolStepView[] => {
  const next: ToolStepView = {
    callId: event.callId,
    toolName: event.toolName,
    phase: event.phase,
    args: event.args,
    partialResult: event.partialResult,
    result: event.result,
    isError: event.isError,
    durationMs: event.durationMs,
  }
  const index = steps.findIndex((step) => step.callId === event.callId)
  if (index === -1) {
    return [...steps, next]
  }
  return steps.map((step, position) => (position === index ? next : step))
}

const summarizeArgs = (args: Readonly<Record<string, unknown>>): string => {
  const keys = Object.keys(args)
  if (keys.length === 0) {
    return '（无参数）'
  }
  let serialized: string
  try {
    serialized = JSON.stringify(args)
  } catch {
    serialized = keys.join(', ')
  }
  return serialized.length > ARGS_SUMMARY_LIMIT
    ? `${serialized.slice(0, ARGS_SUMMARY_LIMIT)}…`
    : serialized
}

const allProbeChecksPassed = (
  checks: readonly StorageProbeCheck[],
  error: string | null
): boolean => error === null && checks.length > 0 && checks.every((check) => check.passed)

export const SpikePage = () => {
  const [worker] = useState(
    () => new Worker(new URL('./agentWorker.ts', import.meta.url), { type: 'module' })
  )
  const [providerKind, setProviderKind] = useState<ProviderKind>('openai-compatible')
  const [form, setForm] = useState<ProviderForm>(() => toFormState(DEFAULT_PROVIDER_SETTINGS))
  const [prompt, setPrompt] = useState(DEFAULT_PROMPT)
  const [status, setStatus] = useState<RunStatus>('idle')
  const [statusDetail, setStatusDetail] = useState('')
  const [output, setOutput] = useState('')
  const [canonicalPrompt, setCanonicalPrompt] = useState('')
  const [toolSteps, setToolSteps] = useState<readonly ToolStepView[]>([])
  const [probeChecks, setProbeChecks] = useState<readonly StorageProbeCheck[] | null>(null)
  const [probeError, setProbeError] = useState<string | null>(null)
  const [probePending, setProbePending] = useState(false)
  const [settingsNotice, setSettingsNotice] = useState('')
  const activeRunIdRef = useRef<string | null>(null)

  useEffect(() => {
    let cancelled = false
    loadProviderSettings()
      .then((settings) => {
        if (!cancelled) {
          setForm(toFormState(settings))
        }
      })
      .catch(() => {
        if (!cancelled) {
          setSettingsNotice('读取已保存的配置失败，当前显示默认值。')
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const handleMessage = (event: MessageEvent<WorkerToMain>) => {
      const message = event.data
      if (message.type === 'storage.result') {
        setProbeChecks(message.checks)
        setProbeError(message.error)
        setProbePending(false)
        return
      }
      if (
        message.type === 'tavern.rpc.result' ||
        message.type === 'tavern.script.event' ||
        message.type === 'tavern.sandbox' ||
        message.type.startsWith('tavern.chat.')
      ) {
        return
      }
      if (message.runId !== activeRunIdRef.current) {
        return
      }
      switch (message.type) {
        case 'agent.text':
          setOutput((previous) => previous + message.delta)
          break
        case 'agent.context':
          setCanonicalPrompt(message.canonicalPrompt)
          break
        case 'tool.execution':
          setToolSteps((previous) => applyToolStep(previous, message))
          break
        case 'agent.finished':
          activeRunIdRef.current = null
          setStatus('finished')
          break
        case 'agent.aborted':
          activeRunIdRef.current = null
          setStatus('aborted')
          setStatusDetail(message.reason)
          break
        case 'agent.failed':
          activeRunIdRef.current = null
          setStatus('error')
          setStatusDetail(message.message)
          break
      }
    }
    worker.addEventListener('message', handleMessage)
    return () => {
      worker.removeEventListener('message', handleMessage)
    }
  }, [worker])

  useEffect(
    () => () => {
      worker.terminate()
    },
    [worker]
  )

  const updateFormField = (field: keyof ProviderForm, value: string) => {
    setForm((previous) => ({ ...previous, [field]: value }))
  }

  const handleRun = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (status === 'running') {
      return
    }
    const provider = toAgentProvider(providerKind, form)
    if (provider === null) {
      setStatus('error')
      setStatusDetail('温度与最大 token 数必须是数字。')
      return
    }
    if (provider.kind === 'openai-compatible' && (provider.baseUrl === '' || provider.model === '')) {
      setStatus('error')
      setStatusDetail('OpenAI 兼容模式需要填写 Base URL 与模型名称。')
      return
    }
    const runId = crypto.randomUUID()
    activeRunIdRef.current = runId
    setStatus('running')
    setStatusDetail('')
    setOutput('')
    setCanonicalPrompt('')
    setToolSteps([])
    const request: AgentRunRequest = {
      type: 'agent.run',
      protocol: PROTOCOL_VERSION,
      runId,
      prompt,
      provider,
      canonicalContext: CANONICAL_CONTEXT,
    }
    worker.postMessage(request)
  }

  const handleAbort = () => {
    const runId = activeRunIdRef.current
    if (runId === null) {
      return
    }
    const request: AgentAbortRequest = {
      type: 'agent.abort',
      protocol: PROTOCOL_VERSION,
      runId,
    }
    worker.postMessage(request)
  }

  const handleSaveProvider = () => {
    const settings = toProviderSettings(form)
    if (settings === null) {
      setSettingsNotice('保存失败：温度与最大 token 数必须是数字。')
      return
    }
    saveProviderSettings(settings)
      .then(() => {
        setSettingsNotice('已保存到本地 IndexedDB。')
      })
      .catch(() => {
        setSettingsNotice('保存失败：IndexedDB 不可用。')
      })
  }

  const handleStorageProbe = () => {
    setProbeChecks(null)
    setProbeError(null)
    setProbePending(true)
    const request: StorageProbeRequest = {
      type: 'storage.probe',
      protocol: PROTOCOL_VERSION,
      probeId: crypto.randomUUID(),
    }
    worker.postMessage(request)
  }

  const probeVerdict =
    probeChecks === null ? '' : allProbeChecksPassed(probeChecks, probeError) ? 'passed' : 'failed'

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>契约验证 · P0 Spike</h1>
        <p className={styles.subtitle}>
          浏览器 Worker 运行时端到端验证：流式正文、工具执行、中止与 IndexedDB 存储探测。
        </p>
      </header>

      <div className={styles.layout}>
        <form className={styles.card} onSubmit={handleRun} noValidate>
          <h2 className={styles.cardTitle}>Provider</h2>

          <div className={styles.field}>
            <label htmlFor="provider-kind">Provider 类型</label>
            <select
              {...testId('provider-kind')}
              value={providerKind}
              onChange={(event) => {
                const next = event.target.value
                if (isProviderKind(next)) {
                  setProviderKind(next)
                }
              }}
            >
              <option value="openai-compatible">openai-compatible</option>
              <option value="faux-tools">faux-tools</option>
              <option value="faux-slow">faux-slow</option>
            </select>
          </div>

          <div className={styles.field}>
            <label htmlFor="provider-base-url">Base URL</label>
            <input
              {...testId('provider-base-url')}
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              value={form.baseUrl}
              onChange={(event) => {
                updateFormField('baseUrl', event.target.value)
              }}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="provider-model">模型</label>
            <input
              {...testId('provider-model')}
              type="text"
              autoComplete="off"
              spellCheck={false}
              value={form.model}
              onChange={(event) => {
                updateFormField('model', event.target.value)
              }}
            />
          </div>

          <div className={styles.field}>
            <label htmlFor="provider-key">API Key</label>
            <input
              {...testId('provider-key')}
              type="password"
              autoComplete="off"
              value={form.apiKey}
              onChange={(event) => {
                updateFormField('apiKey', event.target.value)
              }}
            />
          </div>

          <div className={styles.grid2}>
            <div className={styles.field}>
              <label htmlFor="provider-temperature">温度</label>
              <input
                {...testId('provider-temperature')}
                type="text"
                inputMode="decimal"
                autoComplete="off"
                value={form.temperature}
                onChange={(event) => {
                  updateFormField('temperature', event.target.value)
                }}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="provider-max-tokens">最大 Token</label>
              <input
                {...testId('provider-max-tokens')}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                value={form.maxTokens}
                onChange={(event) => {
                  updateFormField('maxTokens', event.target.value)
                }}
              />
            </div>
          </div>

          <div className={styles.field}>
            <label htmlFor="spike-prompt">提示词</label>
            <textarea
              {...testId('spike-prompt')}
              rows={4}
              value={prompt}
              onChange={(event) => {
                setPrompt(event.target.value)
              }}
            />
          </div>

          <div className={styles.actions}>
            <button
              {...testId('run-agent')}
              type="submit"
              className={styles.primary}
              disabled={status === 'running'}
            >
              运行
            </button>
            <button
              {...testId('abort-agent')}
              type="button"
              disabled={status !== 'running'}
              onClick={handleAbort}
            >
              中止
            </button>
            <button {...testId('save-provider')} type="button" onClick={handleSaveProvider}>
              保存配置
            </button>
          </div>

          {settingsNotice !== '' && (
            <p className={styles.notice} aria-live="polite">
              {settingsNotice}
            </p>
          )}
        </form>

        <div className={styles.card}>
          <div className={styles.rowBetween}>
            <h2 className={styles.cardTitle}>运行状态</h2>
            <span
              {...testId('agent-status')}
              data-status={status}
              className={styles.status}
              role="status"
              aria-live="polite"
            >
              {status}
            </span>
          </div>

          {statusDetail !== '' && <p className={styles.detail}>{statusDetail}</p>}

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>正文</h3>
            <pre {...testId('agent-output')} className={`${styles.mono} ${styles.output}`}>
              {output}
            </pre>
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Canonical Prompt</h3>
            <pre {...testId('canonical-prompt')} className={styles.mono}>
              {canonicalPrompt}
            </pre>
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>工具执行</h3>
            {toolSteps.length === 0 ? (
              <p className={styles.notice}>暂无工具调用。</p>
            ) : (
              <ul className={styles.steps}>
                {toolSteps.map((step) => (
                  <li
                    key={step.callId}
                    data-testid="tool-step"
                    data-tool-name={step.toolName}
                    data-phase={step.phase}
                    data-error={step.isError ? 'true' : 'false'}
                    className={styles.step}
                  >
                    <div className={styles.stepHead}>
                      <span className={styles.stepName}>{step.toolName}</span>
                      <span>{step.phase}</span>
                      <span>{step.durationMs === null ? '—' : `${step.durationMs} ms`}</span>
                    </div>
                    <div className={styles.stepArgs}>{summarizeArgs(step.args)}</div>
                    {step.partialResult !== null && (
                      <pre className={`${styles.mono} ${styles.stepBody}`}>{step.partialResult}</pre>
                    )}
                    {step.result !== null && (
                      <pre className={`${styles.mono} ${styles.stepBody}`}>{step.result}</pre>
                    )}
                    {step.isError && <p className={styles.detail}>工具调用失败。</p>}
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className={styles.section}>
            <div className={styles.rowBetween}>
              <h3 className={styles.sectionTitle}>存储探测</h3>
              <button
                {...testId('storage-probe')}
                type="button"
                className={styles.smallButton}
                onClick={handleStorageProbe}
              >
                运行探测
              </button>
            </div>
            <ul {...testId('probe-result')} className={styles.probeList}>
              {(probeChecks ?? []).map((check, index) => (
                <li
                  key={`${check.name}-${String(index)}`}
                  data-check={check.name}
                  data-passed={check.passed ? 'true' : 'false'}
                  className={styles.probeRow}
                >
                  <span className={styles.probeName}>{check.name}</span>
                  <span>{check.passed ? '通过' : '失败'}</span>
                  <span className={styles.probeDetail}>{check.detail}</span>
                </li>
              ))}
            </ul>
            {probePending && <p className={styles.notice}>检测中…</p>}
            {probeError !== null && (
              <p {...testId('probe-error')} className={styles.detail}>
                {probeError}
              </p>
            )}
            <p
              {...testId('probe-status')}
              data-status={probeVerdict}
              className={styles.verdict}
              role="status"
              aria-live="polite"
            >
              {probeVerdict}
            </p>
          </section>
        </div>
      </div>
    </main>
  )
}
