/* Adapted from the Solid Glass "reasoning" pattern: the model's thinking, folded away by default. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Collapsible } from '@base-ui/react/collapsible'
import { cn } from 'cn'
import { IconChevronDownOutline14, IconLoadingOutline16, IconThinkOutline16 } from '../base/icons.js'

/** How much of the newest thinking the folded row shows before it stops being a glance. */
const PREVIEW_TAIL = 60

/** The newest thinking as one line: the tail, because the model's latest words are the interesting ones. */
const excerptOf = (text: string): string => {
  const flat = text.replace(/\s+/g, ' ').trim()
  return flat.length <= PREVIEW_TAIL ? flat : `…${flat.slice(-PREVIEW_TAIL)}`
}

export interface ReasoningProps {
  /** True while the model is still thinking: the summary shows the live label and a spinner. */
  readonly thinking: boolean
  readonly defaultOpen: boolean
  readonly label: string
  readonly thinkingLabel: string
  /** The thinking so far; the folded row shows the newest slice of it. */
  readonly previewText: string
  readonly children: ReactNode
  readonly testId: string | null
}

/** A thinking block, folded by default, that can open to the model's own words. */
export const Reasoning = ({
  thinking,
  defaultOpen,
  label,
  thinkingLabel,
  previewText,
  children,
  testId,
}: ReasoningProps) => {
  const [open, setOpen] = useState(defaultOpen)
  // An auto-opened block follows the model: once the thinking is done it folds again.
  const autoManaged = useRef(defaultOpen)

  useEffect(() => {
    if (thinking || !autoManaged.current) {
      return
    }
    autoManaged.current = false
    setOpen(false)
  }, [thinking])

  // The excerpt is a progress glance: only while the model is thinking and the block is folded.
  const excerpt = thinking && !open ? excerptOf(previewText) : ''

  return (
    <Collapsible.Root
      open={open}
      onOpenChange={(next) => {
        autoManaged.current = false
        setOpen(next)
      }}
      className="group/reasoning rounded-lg bg-[var(--mo-glass-control-bg)] shadow-[var(--mo-glass-control-shadow)]"
      data-testid={testId ?? undefined}
    >
      <Collapsible.Trigger className="flex w-full cursor-pointer appearance-none items-center gap-2 rounded-lg border-0 bg-transparent px-2 py-1.5 text-left font-[inherit] transition-colors outline-none hover:bg-[var(--mo-glass-hover)] focus-visible:ring-2 focus-visible:ring-[var(--mo-focus-ring)]">
        <span
          className={cn(
            'flex size-4 shrink-0 items-center justify-center text-[var(--mo-accent-ink)]',
            thinking && 'animate-spin motion-reduce:animate-none'
          )}
          aria-hidden="true"
        >
          {thinking ? <IconLoadingOutline16 /> : <IconThinkOutline16 />}
        </span>
        <span
          className={cn(
            'min-w-0 truncate text-xs text-[var(--mo-ink)]',
            excerpt === '' ? 'flex-1' : 'shrink-0'
          )}
        >
          {thinking ? thinkingLabel : label}
        </span>
        {excerpt === '' ? null : (
          <span
            className="min-w-0 flex-1 truncate text-xs text-[var(--mo-ink-3)]"
            data-testid="reasoning-preview"
          >
            {excerpt}
          </span>
        )}
        <span
          className={cn(
            'shrink-0 text-[var(--mo-ink-3)] transition-transform duration-200 motion-reduce:transition-none',
            open && 'rotate-180'
          )}
        >
          <IconChevronDownOutline14 />
        </span>
      </Collapsible.Trigger>
      <Collapsible.Panel className="border-t border-[var(--mo-line)] px-2 pt-2 pb-2">
        <div className="border-l-2 border-[var(--mo-line)] pl-3 text-xs leading-5 whitespace-pre-wrap text-[var(--mo-ink-2)]">
          {children}
        </div>
      </Collapsible.Panel>
    </Collapsible.Root>
  )
}