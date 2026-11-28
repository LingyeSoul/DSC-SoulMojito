/**
 * The six non-icon UI primitives the DSH panel bundle requests from
 * `@deepseek-ai/dsh-client-ui-primitives`.
 *
 * The panel is written against the host names, so this shell supplies
 * behaviour-compatible replacements instead of the host package. Props are
 * typed from the call sites in `packages/plugin/client-src`; anything the panel
 * never passes is deliberately absent — a new prop must be added here with a
 * real implementation, not ignored.
 *
 * Presentation only: inline styles read `--dsw-*` tokens, so `DSW_VARIABLE_MAP`
 * (see `./theme.ts`) is what actually themes these components. No stylesheet,
 * no font, no image is shipped or imported.
 */
import { createElement, useEffect, useId, useState } from 'react'
import type { CSSProperties, MouseEventHandler, ReactNode, SyntheticEvent } from 'react'

/** Shared props every primitive accepts from the panel. */
interface PanelPrimitiveProps {
  readonly className?: string
  /** DSH forwards `key`/`title`/aria attributes through the host primitive. */
  readonly title?: string
  readonly 'aria-label'?: string
}

/* -------------------------------------------------------------------------- */
/* Button                                                                      */
/* -------------------------------------------------------------------------- */

/** Button variants the panel requests (`h(Button, { variant })`). */
export type ButtonVariant = 'primary' | 'outline' | 'ghost'

/** Button sizes the panel requests (`h(Button, { size })`). */
export type ButtonSize = 'sm'

export interface ButtonProps extends PanelPrimitiveProps {
  readonly variant?: ButtonVariant
  /** Leading icon node rendered before the label. */
  readonly icon?: ReactNode
  readonly disabled?: boolean
  readonly type?: 'button' | 'submit' | 'reset'
  readonly onClick?: MouseEventHandler<HTMLButtonElement>
  readonly 'aria-haspopup'?: 'dialog' | 'menu' | 'listbox' | 'tree' | 'grid' | 'true'
  readonly children?: ReactNode
}

function buttonStyle(variant: ButtonVariant): CSSProperties {
  if (variant === 'primary') {
    return {
      background: 'var(--dsw-alias-brand-primary)',
      color: 'var(--dsw-alias-label-primary-foreground)',
      border: '1px solid transparent',
    }
  }
  if (variant === 'outline') {
    return {
      background: 'transparent',
      color: 'var(--dsw-alias-label-primary)',
      border: '1px solid var(--dsw-alias-border-l2)',
    }
  }
  return {
    background: 'transparent',
    color: 'var(--dsw-alias-label-secondary)',
    border: '1px solid transparent',
  }
}

/** Host-compatible button. `type` defaults to `button` so it never submits a form by accident. */
export function Button(props: ButtonProps): ReactNode {
  const variant = props.variant ?? 'ghost'
  const style: CSSProperties = {
    ...buttonStyle(variant),
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    height: '28px',
    padding: '0 10px',
    borderRadius: '6px',
    font: 'inherit',
    fontSize: '13px',
    lineHeight: '20px',
    cursor: props.disabled === true ? 'default' : 'pointer',
    opacity: props.disabled === true ? 0.5 : 1,
    whiteSpace: 'nowrap',
  }
  return (
    <button
      type={props.type ?? 'button'}
      className={props.className}
      title={props.title}
      aria-label={props['aria-label']}
      aria-haspopup={props['aria-haspopup']}
      disabled={props.disabled}
      onClick={props.onClick}
      style={style}
    >
      {props.icon === undefined ? null : <span style={{ display: 'inline-flex' }}>{props.icon}</span>}
      {props.children}
    </button>
  )
}

/* -------------------------------------------------------------------------- */
/* Modal                                                                       */
/* -------------------------------------------------------------------------- */

export interface ModalProps extends PanelPrimitiveProps {
  /** Whether the dialog is in the tree. */
  readonly open: boolean
  /** Escape and the close affordance call this. */
  readonly onClose: () => void
  readonly title?: string
  /** Accessible label for the close affordance. */
  readonly closeLabel?: string
  /**
   * The panel renders its own heading and close button inside the dialog, so
   * `headless: true` suppresses the built-in chrome (matching the host).
   */
  readonly headless?: boolean
  readonly children?: ReactNode
}

/** Host-compatible dialog: `role="dialog"`, `aria-modal`, Escape closes. */
export function Modal(props: ModalProps): ReactNode {
  const labelledBy = useId()
  const headless = props.headless === true
  useEffect(() => {
    if (!props.open) return undefined
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') props.onClose()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [props.open, props.onClose])
  if (!props.open) return null
  const surface: CSSProperties = {
    display: 'flex',
    flexDirection: 'column',
    minWidth: '320px',
    maxWidth: 'calc(100vw - 48px)',
    maxHeight: 'calc(100vh - 64px)',
    padding: headless ? '0' : '16px',
    gap: headless ? '0' : '12px',
    border: '1px solid var(--dsw-alias-border-l1)',
    borderRadius: '12px',
    background: 'var(--dsw-alias-bg-base)',
    color: 'var(--dsw-alias-label-primary)',
    boxShadow: 'var(--dsw-shadow-lv3)',
    overflow: 'hidden',
  }
  const stop = (event: SyntheticEvent): void => event.stopPropagation()
  return (
    <div
      className={props.className}
      role="presentation"
      onClick={props.onClose}
      style={{
        position: 'fixed',
        inset: '0',
        display: 'grid',
        placeItems: 'center',
        background: 'color-mix(in srgb, var(--dsw-alias-label-primary) 24%, transparent)',
        zIndex: 1000,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={headless || props.title === undefined ? undefined : labelledBy}
        aria-label={headless ? props.title : undefined}
        onClick={stop}
        style={surface}
      >
        {headless ? null : (
          <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
            <h2 id={labelledBy} style={{ margin: '0', fontSize: '16px', lineHeight: '24px' }}>
              {props.title}
            </h2>
            <button
              type="button"
              aria-label={props.closeLabel ?? 'Close'}
              onClick={props.onClose}
              style={{
                width: '28px',
                height: '28px',
                border: '0',
                borderRadius: '6px',
                background: 'transparent',
                color: 'var(--dsw-alias-label-secondary)',
                cursor: 'pointer',
              }}
            >
              ×
            </button>
          </header>
        )}
        {props.children}
      </div>
    </div>
  )
}

/* -------------------------------------------------------------------------- */
/* Input                                                                       */
/* -------------------------------------------------------------------------- */

export interface InputProps extends PanelPrimitiveProps {
  readonly value: string
  readonly onChange?: (event: { target: { value: string } }) => void
  readonly placeholder?: string
  /** Leading icon node. */
  readonly icon?: ReactNode
  readonly disabled?: boolean
  readonly type?: 'text' | 'password' | 'search'
}

/** Host-compatible single-line input; `onChange` receives the raw DOM event. */
export function Input(props: InputProps): ReactNode {
  return (
    <span
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        boxSizing: 'border-box',
        width: '100%',
        height: '30px',
        padding: '0 9px',
        border: '1px solid var(--dsw-alias-border-l2)',
        borderRadius: '7px',
        background: 'var(--dsw-alias-bg-base)',
        color: 'var(--dsw-alias-label-primary)',
      }}
    >
      {props.icon === undefined ? null : (
        <span style={{ display: 'inline-flex', color: 'var(--dsw-alias-label-tertiary)' }}>{props.icon}</span>
      )}
      <input
        type={props.type ?? 'text'}
        className={props.className}
        title={props.title}
        aria-label={props['aria-label']}
        value={props.value}
        placeholder={props.placeholder}
        disabled={props.disabled}
        onChange={props.onChange}
        style={{
          flex: '1',
          minWidth: '0',
          border: '0',
          outline: '0',
          background: 'transparent',
          color: 'inherit',
          font: 'inherit',
          fontSize: '12px',
        }}
      />
    </span>
  )
}

/* -------------------------------------------------------------------------- */
/* Pill                                                                        */
/* -------------------------------------------------------------------------- */

export interface PillProps extends PanelPrimitiveProps {
  /** Highlighted pill (the active-item marker). */
  readonly active?: boolean
  readonly children?: ReactNode
}

/** Host-compatible status pill. */
export function Pill(props: PillProps): ReactNode {
  const active = props.active === true
  return (
    <span
      className={props.className}
      title={props.title}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        height: '20px',
        padding: '0 8px',
        borderRadius: '999px',
        fontSize: '11px',
        lineHeight: '1',
        fontWeight: 600,
        color: active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-label-secondary)',
        background: active
          ? 'color-mix(in srgb, var(--dsw-alias-brand-primary) 10%, transparent)'
          : 'transparent',
        border: `1px solid ${active ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-border-l2)'}`,
      }}
    >
      {props.children}
    </span>
  )
}

/* -------------------------------------------------------------------------- */
/* Tooltip                                                                     */
/* -------------------------------------------------------------------------- */

/** Tooltip placement the panel requests (`h(Tooltip, { side })`). */
export type TooltipSide = 'top' | 'right' | 'bottom' | 'left'

export interface TooltipProps {
  readonly label: string
  readonly side?: TooltipSide
  /** The trigger; the wrapper owns hover/focus state. */
  readonly children?: ReactNode
}

/** Host-compatible tooltip: the panel wraps the trigger, never positions it. */
export function Tooltip(props: TooltipProps): ReactNode {
  const [visible, setVisible] = useState(false)
  const id = useId()
  return (
    <span
      style={{ position: 'relative', display: 'inline-flex' }}
      onMouseEnter={() => setVisible(true)}
      onMouseLeave={() => setVisible(false)}
      onFocus={() => setVisible(true)}
      onBlur={() => setVisible(false)}
    >
      <span aria-describedby={visible ? id : undefined}>{props.children}</span>
      {visible ? (
        <span
          role="tooltip"
          id={id}
          style={{
            position: 'absolute',
            ...tooltipOffset(props.side ?? 'top'),
            zIndex: 1100,
            maxWidth: '220px',
            padding: '4px 8px',
            borderRadius: '6px',
            whiteSpace: 'nowrap',
            fontSize: '12px',
            lineHeight: '18px',
            background: 'var(--dsw-alias-label-primary)',
            color: 'var(--dsw-alias-label-primary-inverted)',
            pointerEvents: 'none',
          }}
        >
          {props.label}
        </span>
      ) : null}
    </span>
  )
}

/** Placement offsets for one tooltip side. */
function tooltipOffset(side: TooltipSide): CSSProperties {
  if (side === 'right') return { left: '100%', top: '50%', transform: 'translate(6px, -50%)' }
  if (side === 'left') return { right: '100%', top: '50%', transform: 'translate(-6px, -50%)' }
  if (side === 'bottom') return { top: '100%', left: '50%', transform: 'translate(-50%, 6px)' }
  return { bottom: '100%', left: '50%', transform: 'translate(-50%, -6px)' }
}

/* -------------------------------------------------------------------------- */
/* MarkdownText                                                                */
/* -------------------------------------------------------------------------- */

export interface MarkdownTextProps extends PanelPrimitiveProps {
  /** Markdown source. The panel passes raw asset / greeting text here. */
  readonly text: string
}

/**
 * Block layout for the subset of Markdown the panel shows (asset previews,
 * greetings, preset prompts): headings, paragraphs, lists, block quotes, code,
 * and inline emphasis.
 *
 * The host renders full Markdown with a real parser. The shell cannot: no
 * Markdown dependency is allowed in this package, and `dangerouslySetInnerHTML`
 * would turn asset text into an injection surface. So this renderer is
 * deliberately the safe subset — plain text is escaped by React's text nodes,
 * and anything unrecognised stays literal. It never drops content.
 */
export function MarkdownText(props: MarkdownTextProps): ReactNode {
  const lines = props.text.replace(/\r\n?/g, '\n').split('\n')
  const blocks: ReactNode[] = []
  let paragraph: string[] = []

  const flushParagraph = (): void => {
    if (paragraph.length === 0) return
    blocks.push(<p key={blocks.length} style={{ margin: '0 0 8px' }}>{inline(paragraph.join(' '), `p${blocks.length}`)}</p>)
    paragraph = []
  }

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? ''
    const trimmed = line.trim()
    if (trimmed === '') {
      flushParagraph()
      continue
    }
    if (trimmed.startsWith('```')) {
      flushParagraph()
      const fence: string[] = []
      index += 1
      while (index < lines.length && !(lines[index] ?? '').trim().startsWith('```')) {
        fence.push(lines[index] ?? '')
        index += 1
      }
      blocks.push(
        <pre
          key={blocks.length}
          style={{
            margin: '0 0 8px',
            padding: '8px 10px',
            borderRadius: '6px',
            background: 'var(--dsw-alias-markdown-code-block)',
            overflow: 'auto',
            fontSize: '12px',
            lineHeight: '18px',
          }}
        >
          <code>{fence.join('\n')}</code>
        </pre>,
      )
      continue
    }
    const heading = /^(#{1,6})\s+(.*)$/.exec(trimmed)
    if (heading !== null) {
      flushParagraph()
      const level = (heading[1] ?? '#').length
      const size = level <= 2 ? '16px' : level === 3 ? '15px' : '14px'
      const tag = (`h${level}`) as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
      blocks.push(
        createElement(
          tag,
          { key: blocks.length, style: { margin: '0 0 6px', fontSize: size, fontWeight: 600, lineHeight: '22px' } },
          inline(heading[2] ?? '', `h${blocks.length}`),
        ),
      )
      continue
    }
    const bullet = /^[-*+]\s+(.*)$/.exec(trimmed)
    const ordered = /^\d+[.)]\s+(.*)$/.exec(trimmed)
    if (bullet !== null || ordered !== null) {
      flushParagraph()
      const listPattern = bullet === null ? /^\d+[.)]\s+(.*)$/ : /^[-*+]\s+(.*)$/
      const items: string[] = []
      while (index < lines.length) {
        const next = listPattern.exec((lines[index] ?? '').trim())
        if (next === null) break
        items.push(next[1] ?? '')
        index += 1
      }
      index -= 1
      const marker = bullet === null ? 'ol' : 'ul'
      const children = items.map((item, itemIndex) => (
        <li key={itemIndex}>{inline(item, `li${blocks.length}-${itemIndex}`)}</li>
      ))
      blocks.push(
        marker === 'ol' ? (
          <ol key={blocks.length} style={{ margin: '0 0 8px', paddingLeft: '20px' }}>{children}</ol>
        ) : (
          <ul key={blocks.length} style={{ margin: '0 0 8px', paddingLeft: '20px' }}>{children}</ul>
        ),
      )
      continue
    }
    if (trimmed.startsWith('>')) {
      flushParagraph()
      blocks.push(
        <blockquote
          key={blocks.length}
          style={{
            margin: '0 0 8px',
            padding: '0 10px',
            borderLeft: '2px solid var(--dsw-alias-border-l2)',
            color: 'var(--dsw-alias-label-secondary)',
          }}
        >
          {inline(trimmed.replace(/^>\s?/, ''), `bq${blocks.length}`)}
        </blockquote>,
      )
      continue
    }
    paragraph.push(trimmed)
  }
  flushParagraph()

  return (
    <div
      className={props.className}
      title={props.title}
      style={{
        color: 'var(--dsw-alias-label-primary)',
        fontSize: '14px',
        lineHeight: '22px',
        wordBreak: 'break-word',
      }}
    >
      {blocks}
    </div>
  )
}

/** Inline spans: links, `**strong**`, `*em*`, `_em_`, `` `code` ``, `~~strike~~`. */
function inline(source: string, keyPrefix: string): ReactNode[] {
  const pattern = /(\[[^\]]+\]\([^)\s]+\)|\*\*[^*]+\*\*|`[^`]+`|~~[^~]+~~|\*[^*]+\*|_[^_]+_)/g
  const nodes: ReactNode[] = []
  let cursor = 0
  let match: RegExpExecArray | null = pattern.exec(source)
  while (match !== null) {
    if (match.index > cursor) nodes.push(source.slice(cursor, match.index))
    const token = match[0]
    const key = `${keyPrefix}-${match.index}`
    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(token)
    if (link !== null) {
      const label = link[1] ?? ''
      const target = safeHref(link[2] ?? '')
      nodes.push(
        target === undefined ? (
          label
        ) : (
          <a
            key={key}
            href={target}
            rel="noreferrer noopener"
            target={/^https?:/i.test(target) ? '_blank' : undefined}
            style={{ color: 'var(--dsw-alias-brand-primary)' }}
          >
            {label}
          </a>
        ),
      )
    } else if (token.startsWith('**')) {
      nodes.push(<strong key={key}>{token.slice(2, -2)}</strong>)
    } else if (token.startsWith('`')) {
      nodes.push(
        <code
          key={key}
          style={{
            padding: '0 4px',
            borderRadius: '4px',
            background: 'var(--dsw-alias-markdown-inline-code)',
            fontSize: '0.92em',
          }}
        >
          {token.slice(1, -1)}
        </code>,
      )
    } else if (token.startsWith('~~')) {
      nodes.push(<del key={key}>{token.slice(2, -2)}</del>)
    } else {
      nodes.push(<em key={key}>{token.slice(1, -1)}</em>)
    }
    cursor = match.index + token.length
    match = pattern.exec(source)
  }
  if (cursor < source.length) nodes.push(source.slice(cursor))
  return nodes
}

/**
 * Only link targets that cannot execute script. Anything else is rendered as
 * its label text, so a hostile asset never becomes an anchor.
 */
function safeHref(href: string): string | undefined {
  const trimmed = href.trim()
  if (/^(?:https?:|mailto:)/i.test(trimmed)) return trimmed
  if (/^(?:\/|#|\?)/.test(trimmed)) return trimmed
  return undefined
}
