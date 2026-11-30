/* Adapted from the Solid Glass "reasoning" pattern: the model's thinking, folded away by default. */
import type { ReactNode } from 'react'
import { Collapsible } from '@base-ui/react/collapsible'
import { cn } from 'cn'
import { IconChevronDownOutline14, IconLoadingOutline16, IconThinkOutline16 } from '../base/icons.js'

export interface ReasoningProps {
  /** True while the model is still thinking: the summary shows the live label and a spinner. */
  readonly thinking: boolean
  readonly defaultOpen: boolean
  readonly label: string
  readonly thinkingLabel: string
  readonly children: ReactNode
  readonly testId: string | null
}

/** A thinking block, folded by default, that can open to the model's own words. */
export const Reasoning = ({
  thinking,
  defaultOpen,
  label,
  thinkingLabel,
  children,
  testId,
}: ReasoningProps) => (
  <Collapsible.Root
    defaultOpen={defaultOpen}
    className="group/reasoning rounded-lg bg-[var(--mo-accent-soft)] shadow-[var(--mo-glass-inset-line)] ring-1 ring-[var(--mo-accent-edge)]"
    data-testid={testId ?? undefined}
  >
    <Collapsible.Trigger className="flex w-full cursor-pointer appearance-none items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left font-[inherit] transition-colors outline-none hover:bg-[var(--mo-glass-hover)] focus-visible:ring-2 focus-visible:ring-[var(--mo-focus-ring)]">
      <span
        className={cn(
          'flex size-4 shrink-0 items-center justify-center text-[var(--mo-accent-ink)]',
          thinking && 'animate-pulse'
        )}
        aria-hidden="true"
      >
        {thinking ? <IconLoadingOutline16 /> : <IconThinkOutline16 />}
      </span>
      <span className="min-w-0 flex-1 truncate text-xs text-[var(--mo-accent-ink)]">
        {thinking ? thinkingLabel : label}
      </span>
      <span className="shrink-0 text-[var(--mo-ink-3)] transition-transform duration-200 group-data-[panel-open]/reasoning:rotate-180">
        <IconChevronDownOutline14 />
      </span>
    </Collapsible.Trigger>
    <Collapsible.Panel className="border-t border-[var(--mo-line)] px-2 pt-2 pb-2">
      <div className="border-l-2 border-[var(--mo-accent-edge)] pl-3 text-xs leading-5 whitespace-pre-wrap text-[var(--mo-ink-2)]">
        {children}
      </div>
    </Collapsible.Panel>
  </Collapsible.Root>
)