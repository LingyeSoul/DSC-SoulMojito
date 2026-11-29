import { memo, useMemo } from 'react'
import { toMdAst } from '../../services/markdown/parse.js'
import { useScrollToBottom } from '../chat/scrollContext.js'
import { MarkdownAstRenderer } from './MarkdownAstRenderer.js'
import { useThrottleMarkdownRender } from './useThrottleMarkdownRender.js'
import './markdown.css'
import './highlight.css'

/**
 * Renders markdown prose: throttled while streaming, parsed to an AST, then drawn.
 * `disableLink` turns links into plain text.
 */
export const Markdown = memo(function Markdown({
  content,
  loading,
  cacheKey,
  className,
  disableLink,
}: {
  content: string
  loading: boolean
  cacheKey: string
  className?: string
  disableLink: boolean
}) {
  const scrollToBottom = useScrollToBottom()
  const throttledMarkdown = useThrottleMarkdownRender(content, loading)
  const ast = useMemo(
    () => (throttledMarkdown ? toMdAst(throttledMarkdown, { disableLink }) : null),
    [throttledMarkdown, disableLink]
  )
  return ast ? (
    <MarkdownAstRenderer
      key={cacheKey}
      className={className}
      ast={ast}
      loading={loading}
      onUpdate={scrollToBottom}
    />
  ) : null
})
