/**
 * The 29 `--dsw-*` custom properties the DSH panel CSS reads, mapped onto the
 * chat-demo theme tokens the shell actually defines.
 *
 * Source of truth for the left-hand column: every distinct `--dsw-*` name in
 * `DSH-SoulMojito/packages/plugin/client-src` (the panel's inline stylesheet,
 * `95-ui-styles.js`, plus the frontend frame probe in `10-frontend-frame.js`).
 * That set is exactly 29 names. The right-hand column is restricted to token
 * names defined by `packages/web/src/app/theme.css`; the map never introduces
 * a palette value of its own ("map variables, do not copy a palette").
 *
 * 16 of the 29 are already theme-aware chat-demo tokens and map to themselves.
 * The remaining 13 do not exist in chat-demo, so each is aliased to the closest
 * existing token. Those aliases are the only places where semantics were
 * chosen rather than looked up; the reasoning is on each entry.
 *
 * Consumers apply the map as CSS, e.g.:
 *
 * ```css
 * body {
 *   --dsw-alias-state-business-primary: var(--dsw-alias-brand-primary);
 * }
 * ```
 */

/** Every `--dsw-*` custom property the DSH panel bundle reads. */
export const DSH_PANEL_VARIABLES = [
  '--dsw-alias-bg-base',
  '--dsw-alias-bg-layer-1',
  '--dsw-alias-bg-module-platform',
  '--dsw-alias-bg-raised',
  '--dsw-alias-bg-sunken',
  '--dsw-alias-border-hi',
  '--dsw-alias-border-inverted',
  '--dsw-alias-border-l1',
  '--dsw-alias-border-l2',
  '--dsw-alias-border-l3',
  '--dsw-alias-brand-primary',
  '--dsw-alias-interactive-bg-hover',
  '--dsw-alias-interactive-bg-hover-danger',
  '--dsw-alias-label-caption',
  '--dsw-alias-label-dimmed',
  '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary',
  '--dsw-alias-state-business-primary',
  '--dsw-alias-state-danger',
  '--dsw-alias-state-error-primary',
  '--dsw-alias-state-success-primary',
  '--dsw-alias-state-warn-label',
  '--dsw-alias-state-warning-primary',
  '--dsw-alias-status-danger',
  '--dsw-alias-status-success',
  '--dsw-alias-status-warning',
  '--dsw-shadow-lv3',
  '--dsw-specific-menu',
] as const

/** One panel-side custom property name. */
export type DshPanelVariable = (typeof DSH_PANEL_VARIABLES)[number]

/**
 * Panel custom property → chat-demo theme token. Identity entries are tokens
 * chat-demo already defines (`theme.css`); all other values are existing
 * chat-demo tokens used as the semantic stand-in.
 */
export const DSW_VARIABLE_MAP = {
  '--dsw-alias-bg-base': '--dsw-alias-bg-base',
  // DSH layer-1 is base in light and one step above layer-2 in dark; chat-demo
  // has no layer-1, so layer-2 is the nearest theme-aware adjacent surface.
  '--dsw-alias-bg-layer-1': '--dsw-alias-bg-layer-2',
  // "Module platform" is a grey module surface. chat-demo's `specific-selector`
  // is the same roles (bluish-75 light / bluish-750 dark).
  '--dsw-alias-bg-module-platform': '--dsw-specific-selector',
  // A raised surface; chat-demo only models layers, so take the card layer.
  '--dsw-alias-bg-raised': '--dsw-alias-bg-layer-2',
  // A sunken log/code surface; chat-demo's sidebar fill is the sunken token
  // (bluish-50 light / bluish-900 dark).
  '--dsw-alias-bg-sunken': '--dsw-specific-sidebar-fill',
  // No dedicated "high" border in chat-demo; l3 is the strongest border step.
  '--dsw-alias-border-hi': '--dsw-alias-border-l3',
  '--dsw-alias-border-inverted': '--dsw-alias-border-inverted',
  '--dsw-alias-border-l1': '--dsw-alias-border-l1',
  '--dsw-alias-border-l2': '--dsw-alias-border-l2',
  '--dsw-alias-border-l3': '--dsw-alias-border-l3',
  '--dsw-alias-brand-primary': '--dsw-alias-brand-primary',
  '--dsw-alias-interactive-bg-hover': '--dsw-alias-interactive-bg-hover',
  '--dsw-alias-interactive-bg-hover-danger': '--dsw-alias-interactive-bg-hover-danger',
  '--dsw-alias-label-caption': '--dsw-alias-label-caption',
  '--dsw-alias-label-dimmed': '--dsw-alias-label-dimmed',
  '--dsw-alias-label-primary': '--dsw-alias-label-primary',
  '--dsw-alias-label-secondary': '--dsw-alias-label-secondary',
  '--dsw-alias-label-tertiary': '--dsw-alias-label-tertiary',
  // DSH's accent is `--dsw-static-deepseek-500`; chat-demo's accent is
  // `--dsw-alias-brand-primary` (blue-500 light / blue-450 dark).
  '--dsw-alias-state-business-primary': '--dsw-alias-brand-primary',
  // Legacy alias of state-error-primary, still read by the workbench editors.
  '--dsw-alias-state-danger': '--dsw-alias-state-error-primary',
  '--dsw-alias-state-error-primary': '--dsw-alias-state-error-primary',
  // Chat-demo exposes the green ramp but no success alias.
  '--dsw-alias-state-success-primary': '--dsw-static-green-500',
  // DSH warning labels use amber-600; chat-demo has that static step.
  '--dsw-alias-state-warn-label': '--dsw-static-amber-600',
  // Legacy alias of the warning accent.
  '--dsw-alias-state-warning-primary': '--dsw-static-amber-500',
  // Older status-* names used by the mod/game views; map to the theme-aware
  // error token and the static warning/success hues respectively.
  '--dsw-alias-status-danger': '--dsw-alias-state-error-primary',
  '--dsw-alias-status-success': '--dsw-static-green-500',
  '--dsw-alias-status-warning': '--dsw-static-amber-500',
  '--dsw-shadow-lv3': '--dsw-shadow-lv3',
  '--dsw-specific-menu': '--dsw-specific-menu',
} as const satisfies Record<DshPanelVariable, string>

/** The resolved map type (literal target names included). */
export type DswVariableMap = typeof DSW_VARIABLE_MAP

/** A chat-demo token the map may target. */
export type ChatDemoThemeVariable = DswVariableMap[DshPanelVariable]
