import { isAccentColor, useSettings } from '../services/settings.js'

/** Ink used on an accent fill: whichever of white or the dark ink contrasts more. */
const INK_ON_LIGHT = '#ffffff'
const INK_ON_DARK = '#101613'

const channel = (value: number): number => {
  const normalized = value / 255
  return normalized <= 0.03928 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4
}

const luminance = (color: string): number => {
  const red = Number.parseInt(color.slice(1, 3), 16)
  const green = Number.parseInt(color.slice(3, 5), 16)
  const blue = Number.parseInt(color.slice(5, 7), 16)
  return 0.2126 * channel(red) + 0.7152 * channel(green) + 0.0722 * channel(blue)
}

const contrast = (foreground: number, background: number): number => {
  const lighter = Math.max(foreground, background)
  const darker = Math.min(foreground, background)
  return (lighter + 0.05) / (darker + 0.05)
}

/**
 * Paints one accent into the token layer. The derived hover, tint and edge values are
 * mixed in CSS from this raw value, so a new accent needs no other assignment.
 */
export const applyAccent = (color: string, root: HTMLElement): void => {
  if (!isAccentColor(color)) {
    throw new Error(`Invalid accent color "${color}": expected a #rrggbb value`)
  }
  const ink =
    contrast(luminance(color), luminance(INK_ON_LIGHT)) >=
    contrast(luminance(color), luminance(INK_ON_DARK))
      ? INK_ON_LIGHT
      : INK_ON_DARK
  root.style.setProperty('--mo-accent-raw', color)
  root.style.setProperty('--mo-on-accent', ink)
}

/** Applies the saved accent before first paint and follows later changes. */
export const setupAccent = (): void => {
  applyAccent(useSettings.getState().accentColor, document.documentElement)
  useSettings.subscribe((state, previous) => {
    if (state.accentColor !== previous.accentColor) {
      applyAccent(state.accentColor, document.documentElement)
    }
  })
}