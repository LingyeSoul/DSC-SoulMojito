import clsx from 'clsx'
import { useEffect, useState } from 'react'
import type { ChatToolStepView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { Collapsible } from '../base/Collapsible.js'
import styles from './ToolActivity.module.css'

interface ToolActivityProps {
  readonly steps: readonly ChatToolStepView[]
  /** True while the run is still streaming: the section opens itself as calls arrive. */
  readonly live: boolean
}

/** One tool call: which tool, how it went, and the arguments and result it carried. */
const ToolRow = ({ step }: { readonly step: ChatToolStepView }) => {
  const t = useTranslate()
  const running = !step.isError && step.result === '' && step.durationMs === null
  const status = step.isError ? t('toolStatusFailed') : running ? t('toolStatusRunning') : t('toolStatusOk')
  return (
    <li className={styles.row} data-testid="tool-call">
      <div className={styles.head}>
        <span className={styles.name} data-testid="tool-call-name">
          {step.toolName}
        </span>
        <span
          className={clsx(styles.status, step.isError && styles.failed, running && styles.running)}
          data-testid="tool-call-status"
        >
          {status}
        </span>
        {step.durationMs === null ? null : (
          <span className={styles.duration}>{t('toolDuration', { ms: step.durationMs })}</span>
        )}
      </div>
      <div className={styles.field}>
        <span className={styles.label}>{t('toolArgs')}</span>
        <pre className={styles.code} data-testid="tool-call-args">
          {step.args}
        </pre>
      </div>
      {step.result === '' ? null : (
        <div className={styles.field}>
          <span className={styles.label}>{t('toolResult')}</span>
          <pre className={clsx(styles.code, step.isError && styles.errorCode)} data-testid="tool-call-result">
            {step.result}
          </pre>
        </div>
      )}
    </li>
  )
}

/** The tool calls of one reply, folded behind a summary; live calls open the section as they arrive. */
export const ToolActivity = ({ steps, live }: ToolActivityProps) => {
  const t = useTranslate()
  const [open, setOpen] = useState(live)

  // A run that starts calling tools reveals them without the reader having to open the section.
  useEffect(() => {
    if (live) {
      setOpen(true)
    }
  }, [live, steps.length])

  if (steps.length === 0) {
    return null
  }
  return (
    <div className={styles.wrap} data-testid="tool-activity">
      <Collapsible
        summary={<span className={styles.summary}>{t('toolActivitySummary', { count: steps.length })}</span>}
        open={open}
        onOpenChange={setOpen}
        testId="tool-activity-collapsible"
      >
        <ul className={styles.list}>
          {steps.map((step) => (
            <ToolRow key={step.callId} step={step} />
          ))}
        </ul>
      </Collapsible>
    </div>
  )
}