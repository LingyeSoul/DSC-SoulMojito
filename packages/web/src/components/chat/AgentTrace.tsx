import { cn } from 'cn'
import type { ChatToolStepView, ChatTraceEntry } from '@dsc/contracts'
import { isRecord } from '@dsc/contracts'
import { useTranslate, type Translate } from '../../i18n/index.js'
import { useSettings } from '../../services/settings.js'
import { Reasoning } from '../ui/reasoning.js'
import { StepItem, type Step, type StepStatus, type StepText } from '../ui/tool-steps.js'

interface AgentTraceProps {
  readonly trace: readonly ChatTraceEntry[]
  /** True while the run is still streaming. */
  readonly live: boolean
  /** True while the model is thinking and has not started the reply text. */
  readonly thinking: boolean
  readonly className: string | null
}

/** Tool arguments arrive as JSON text; a truncated preview or malformed call falls back to no fields. */
const parseArgs = (text: string): Readonly<Record<string, unknown>> => {
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : {}
  } catch {
    return {}
  }
}

const textOf = (args: Readonly<Record<string, unknown>>, key: string): string | null => {
  const value = args[key]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null
}

const valueTextOf = (value: unknown): string => {
  if (typeof value === 'string') {
    return `"${value}"`
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return JSON.stringify(value) ?? String(value)
}

interface StepCopy {
  readonly label: string
  readonly detail: string | null
}

/** Say what the call did, not its tool name and arguments; the detail carries the object of the action. */
const stepCopyOf = (step: ChatToolStepView, t: Translate): StepCopy => {
  const args = parseArgs(step.args)
  const query = textOf(args, 'query')
  const name = textOf(args, 'name')
  switch (step.toolName) {
    case 'tavern_character_get':
      return { label: t('toolStepReadCharacter'), detail: null }
    case 'tavern_lore_search':
      return { label: t('toolStepSearchLore'), detail: query === null ? null : `“${query}”` }
    case 'tavern_history_search':
      return { label: t('toolStepSearchHistory'), detail: query === null ? null : `“${query}”` }
    case 'variable_list':
      return { label: t('toolStepListVariables'), detail: null }
    case 'variable_get':
      return { label: t('toolStepGetVariable'), detail: name }
    case 'variable_set':
      return {
        label: t('toolStepSetVariable'),
        detail: name === null ? null : `${name} = ${valueTextOf(args['value'])}`,
      }
    case 'memory_search':
      return { label: t('toolStepSearchMemories'), detail: query === null ? null : `“${query}”` }
    case 'memory_write':
      return { label: t('toolStepWriteMemory'), detail: textOf(args, 'text') }
    case 'data_bank_search':
      return { label: t('toolStepSearchDataBank'), detail: query === null ? null : `“${query}”` }
    default:
      return { label: t('toolStepCalled', { tool: step.toolName }), detail: step.args === '' ? null : step.args }
  }
}

const stepOf = (step: ChatToolStepView, t: Translate): Step => {
  const copy = stepCopyOf(step, t)
  const running = !step.isError && step.result === '' && step.durationMs === null
  const status: StepStatus = step.isError ? 'error' : running ? 'running' : 'done'
  const base: Step = {
    id: step.callId,
    label: copy.label,
    status,
    ...(copy.detail === null ? {} : { detail: copy.detail }),
  }
  if (step.result === '') {
    return base
  }
  return step.isError ? { ...base, error: step.result } : { ...base, output: step.result }
}

const labelsOf = (t: Translate): StepText => ({
  details: t('toolStepDetails'),
  output: t('toolStepOutput'),
  error: t('toolStepError'),
  patch: t('toolStepPatch'),
  running: t('toolStatusRunning'),
  done: t('toolStatusOk'),
  failed: t('toolStatusFailed'),
})

/** The reasoning and tool calls of one turn, interleaved in the order the model produced them. */
export const AgentTrace = ({ trace, live, thinking, className }: AgentTraceProps) => {
  const t = useTranslate()
  const autoExpand = useSettings((state) => state.autoExpandReasoning)
  const visible = trace.filter((entry) => entry.kind === 'tool' || entry.text.trim() !== '')
  if (visible.length === 0) {
    return null
  }
  const labels = labelsOf(t)
  return (
    <div className={cn('glass-scope flex flex-col gap-1.5', className)} data-testid="agent-trace">
      {visible.map((entry, index) => {
        if (entry.kind === 'reasoning') {
          const last = index === visible.length - 1
          return (
            <Reasoning
              key={`reasoning-${String(index)}`}
              thinking={live && thinking && last}
              defaultOpen={autoExpand && live}
              label={t('reasoning')}
              thinkingLabel={t('reasoningStreaming')}
              previewText={entry.text}
              testId="reasoning"
            >
              {entry.text}
            </Reasoning>
          )
        }
        return <StepItem key={entry.step.callId} step={stepOf(entry.step, t)} labels={labels} testId={null} />
      })}
    </div>
  )
}