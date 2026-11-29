import type { LucideIcon } from 'lucide-react'

/** The shell draws icons on a 16px grid at 1.5px; keep that weight as Lucide scales down. */
const STROKE_WIDTH = 1.5

/** A named icon export at one size: decorative, so the surrounding control owns the label. */
export const lucideIcon = (Glyph: LucideIcon, size: number) => {
  const Icon = () => (
    <Glyph
      size={size}
      strokeWidth={STROKE_WIDTH}
      nonScalingStroke
      aria-hidden="true"
      focusable="false"
    />
  )
  return Icon
}

/** Lucide is line-first; the few filled states keep their shape but drop the outline. */
export const filledLucideIcon = (Glyph: LucideIcon, size: number) => {
  const Icon = () => (
    <Glyph
      size={size}
      fill="currentColor"
      stroke="none"
      aria-hidden="true"
      focusable="false"
    />
  )
  return Icon
}