/* Adapted from the Solid Glass "tool-steps" pattern. */
import type { ReactNode } from 'react'
import { Collapsible } from '@base-ui/react/collapsible'
import { cn } from 'cn'
import { IconCheckedOutline14, IconChevronDownOutline14, IconLoadingOutline16, IconWarningOutline16 } from '../base/icons.js'

export type StepStatus = 'running' | 'done' | 'error'

/** One tool call, stated as what it did rather than as a tool name and its arguments. */
export interface Step {
  readonly id: string
  readonly label: string
  readonly status: StepStatus
  readonly detail?: string
  readonly output?: string
  readonly error?: string
  readonly patch?: string
}

/** The words the list uses around a step; the caller supplies them so the primitive stays language-neutral. */
export interface StepText {
  readonly details: string
  readonly output: string
  readonly error: string
  readonly patch: string
  readonly running: string
  readonly done: string
  readonly failed: string
}

export interface StepItemProps {
  readonly step: Step
  readonly labels: StepText
  readonly testId: string | null
}

export interface StepListProps {
  readonly steps: readonly Step[]
  readonly labels: StepText
  readonly testId: string | null
}

/** The status words are the caller's; an error uses its own label instead of the generic status. */
const STATUS_LABEL_KEY: Readonly<Record<StepStatus, keyof StepText>> = {
  running: 'running',
  done: 'done',
  error: 'failed',
}

const statusIconOf = (status: StepStatus) => {
  if (status === 'running') {
    return (
      <span className="animate-spin text-[var(--mo-accent-ink)] motion-reduce:animate-none">
        <IconLoadingOutline16 />
      </span>
    )
  }
  if (status === 'error') {
    return (
      <span className="text-[var(--mo-danger)]">
        <IconWarningOutline16 />
      </span>
    )
  }
  return (
    <span className="text-[var(--mo-accent-ink)]">
      <IconCheckedOutline14 />
    </span>
  )
}

interface StepHeadProps {
  readonly step: Step
  readonly labels: StepText
  readonly expandable: boolean
}

const StepHead = ({ step, labels, expandable }: StepHeadProps) => (
  <>
    <span
      className={cn(
        'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded',
        step.status === 'error' ? 'bg-[var(--mo-danger-soft)]' : 'bg-[var(--mo-accent-soft)]'
      )}
      aria-hidden="true"
    >
      {statusIconOf(step.status)}
    </span>
    <span className="min-w-0 flex-1">
      <span
        className="block truncate text-xs leading-5 text-[var(--mo-ink)]"
        data-testid="tool-call-name"
      >
        {step.label}
      </span>
      {step.detail === undefined ? null : (
        <span
          className="block truncate text-[11px] leading-4 text-[var(--mo-ink-2)]"
          data-testid="tool-call-args"
        >
          {step.detail}
        </span>
      )}
    </span>
    <span
      className={cn(
        'ml-auto shrink-0 text-[11px] leading-5',
        step.status === 'error' && 'text-[var(--mo-danger)]',
        step.status === 'running' && 'text-[var(--mo-accent-ink)]',
        step.status === 'done' && 'text-[var(--mo-accent-ink)]'
      )}
      data-testid="tool-call-status"
    >
      {labels[STATUS_LABEL_KEY[step.status]]}
    </span>
    {expandable ? (
      <span className="shrink-0 text-[var(--mo-ink-3)] transition-transform duration-200 group-data-[panel-open]/step:rotate-180 motion-reduce:transition-none">
        <IconChevronDownOutline14 />
      </span>
    ) : null}
  </>
)

const Section = ({ label, children }: { readonly label: string; readonly children: ReactNode }) => (
  <div className="flex flex-col gap-1">
    <span className="text-[10px] font-semibold tracking-wide text-[var(--mo-ink-3)] uppercase">
      {label}
    </span>
    {children}
  </div>
)

const Patch = ({ text }: { readonly text: string }) => (
  <pre className="max-h-52 overflow-auto rounded-md bg-[var(--mo-glass-well-bg)] shadow-[var(--mo-glass-well-shadow)] p-2 font-mono text-[11px] leading-4 whitespace-pre-wrap">
    {text.split('\n').map((line, index) => (
      <span
        key={index}
        className={cn(
          'block',
          line.startsWith('+') && 'text-[var(--mo-accent-ink)]',
          line.startsWith('-') && 'text-[var(--mo-danger)]',
          line.startsWith('@@') && 'text-[var(--mo-ink-3)]'
        )}
      >
        {line}
      </span>
    ))}
  </pre>
)

/** One call on its own: a quiet row that unfolds to the call and its result. */
export const StepItem = ({ step, labels, testId }: StepItemProps) => {
  const expandable =
    step.detail !== undefined ||
    step.output !== undefined ||
    step.error !== undefined ||
    step.patch !== undefined
  if (!expandable) {
    return (
      <div
        className="flex items-start gap-2.5 rounded-lg bg-[var(--mo-glass-control-bg)] px-2 py-1.5 shadow-[var(--mo-glass-control-shadow)]"
        data-testid={testId ?? 'tool-call'}
      >
        <StepHead step={step} labels={labels} expandable={false} />
      </div>
    )
  }
  return (
    <Collapsible.Root
      className="group/step overflow-hidden rounded-lg bg-[var(--mo-glass-control-bg)] shadow-[var(--mo-glass-control-shadow)]"
      data-testid={testId ?? 'tool-call'}
    >
      <Collapsible.Trigger className="flex w-full cursor-pointer appearance-none items-start gap-2.5 border-0 bg-transparent px-2 py-1.5 text-left font-[inherit] transition-colors outline-none hover:bg-[var(--mo-glass-hover)] focus-visible:ring-2 focus-visible:ring-[var(--mo-focus-ring)]">
        <StepHead step={step} labels={labels} expandable />
      </Collapsible.Trigger>
      <Collapsible.Panel className="flex flex-col gap-2 border-t border-[var(--mo-line)] px-2 pt-2 pb-2 pl-8">
        {step.detail === undefined ? null : (
          <Section label={labels.details}>
            <pre className="max-h-40 overflow-auto rounded-md bg-[var(--mo-glass-well-bg)] shadow-[var(--mo-glass-well-shadow)] p-2 font-mono text-[11px] leading-4 whitespace-pre-wrap">
              {step.detail}
            </pre>
          </Section>
        )}
        {step.output === undefined ? null : (
          <Section label={labels.output}>
            <pre className="max-h-52 overflow-auto rounded-md bg-[var(--mo-glass-well-bg)] shadow-[var(--mo-glass-well-shadow)] p-2 font-mono text-[11px] leading-4 whitespace-pre-wrap">
              {step.output}
            </pre>
          </Section>
        )}
        {step.error === undefined ? null : (
          <Section label={labels.error}>
            <pre className="max-h-52 overflow-auto rounded-md bg-[var(--mo-danger-soft)] p-2 font-mono text-[11px] leading-4 whitespace-pre-wrap text-[var(--mo-danger)]">
              {step.error}
            </pre>
          </Section>
        )}
        {step.patch === undefined ? null : (
          <Section label={labels.patch}>
            <Patch text={step.patch} />
          </Section>
        )}
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}

/** A run of calls on its own, in the order the caller passes them. */
export const StepList = ({ steps, labels, testId }: StepListProps) => (
  <div className="flex flex-col gap-1.5" data-testid={testId ?? undefined}>
    {steps.map((step) => (
      <StepItem key={step.id} step={step} labels={labels} testId={null} />
    ))}
  </div>
)