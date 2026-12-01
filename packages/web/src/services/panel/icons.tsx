/**
 * Icon primitives for the DSH panel contract.
 *
 * A DSH panel resolves product icons from
 * `@deepseek-ai/dsh-client-ui-primitives`; those names are part of the bundle
 * contract, not an implementation detail. The shell ships Lucide equivalents
 * on the same names so a bundle can mount without the DSH host package. Shapes
 * stay on the shell's 16px / 1.5px grid; callers may override `size`.
 */
import type { LucideIcon } from 'lucide-react'
import Check from 'lucide-react/icons/check'
import ChevronDown from 'lucide-react/icons/chevron-down'
import ChevronLeft from 'lucide-react/icons/chevron-left'
import ChevronRight from 'lucide-react/icons/chevron-right'
import Code from 'lucide-react/icons/code'
import Database from 'lucide-react/icons/database'
import Download from 'lucide-react/icons/download'
import FileText from 'lucide-react/icons/file-text'
import List from 'lucide-react/icons/list'
import NotebookPen from 'lucide-react/icons/notebook-pen'
import Pencil from 'lucide-react/icons/pencil'
import Plug from 'lucide-react/icons/plug'
import Plus from 'lucide-react/icons/plus'
import RefreshCw from 'lucide-react/icons/refresh-cw'
import Search from 'lucide-react/icons/search'
import Send from 'lucide-react/icons/send'
import Sparkles from 'lucide-react/icons/sparkles'
import Square from 'lucide-react/icons/square'
import Trash2 from 'lucide-react/icons/trash-2'
import User from 'lucide-react/icons/user'
import WandSparkles from 'lucide-react/icons/wand-sparkles'
import X from 'lucide-react/icons/x'
import type { ComponentType, SVGProps } from 'react'

/** Props a panel bundle may pass to any host icon. */
export interface PanelIconProps extends Omit<SVGProps<SVGSVGElement>, 'ref'> {
  readonly size?: number
}

const icon = (
  Glyph: LucideIcon,
  defaultSize: number,
  filled: boolean
): ComponentType<PanelIconProps> => {
  const Icon = ({ size = defaultSize, strokeWidth, ...rest }: PanelIconProps) => (
    <Glyph
      size={size}
      strokeWidth={filled ? 0 : (strokeWidth ?? 1.5)}
      fill={filled ? 'currentColor' : 'none'}
      nonScalingStroke
      aria-hidden="true"
      focusable="false"
      {...rest}
    />
  )
  Icon.displayName = `Panel${Glyph.displayName ?? 'Icon'}`
  return Icon
}

/* The 23 host icons the upstream DSH SoulMojito client destructures at startup. */
export const IconAgentPresetOutline16 = icon(WandSparkles, 16, false)
export const IconBrowseOutline16 = icon(FileText, 16, false)
export const IconCheckOutline16 = icon(Check, 16, false)
export const IconChevronDownOutline14 = icon(ChevronDown, 14, false)
export const IconChevronLeftOutline14 = icon(ChevronLeft, 14, false)
export const IconChevronRightOutline14 = icon(ChevronRight, 14, false)
export const IconCloseOutline16 = icon(X, 16, false)
export const IconCodeOutline16 = icon(Code, 16, false)
export const IconCordisPluginOutline14 = icon(Plug, 14, false)
export const IconDataOutline16 = icon(Database, 16, false)
export const IconDownloadOutline16 = icon(Download, 16, false)
export const IconEditOutline16 = icon(Pencil, 16, false)
export const IconListPenOutline16 = icon(NotebookPen, 16, false)
export const IconPersonalizationOutline16 = icon(User, 16, false)
export const IconPlusOutline16 = icon(Plus, 16, false)
export const IconQueueOutline14 = icon(List, 14, false)
export const IconRefreshOutline16 = icon(RefreshCw, 16, false)
export const IconSearchOutline16 = icon(Search, 16, false)
export const IconSendOutline16 = icon(Send, 16, false)
export const IconSparkle16 = icon(Sparkles, 16, false)
export const IconStopFill16 = icon(Square, 16, true)
export const IconTrashOutline16 = icon(Trash2, 16, false)
export const IconUserOutline16 = icon(User, 16, false)

/** Every host icon name, in one namespace for the ModuleLoader primitives table. */
export const PANEL_ICONS = {
  IconAgentPresetOutline16,
  IconBrowseOutline16,
  IconCheckOutline16,
  IconChevronDownOutline14,
  IconChevronLeftOutline14,
  IconChevronRightOutline14,
  IconCloseOutline16,
  IconCodeOutline16,
  IconCordisPluginOutline14,
  IconDataOutline16,
  IconDownloadOutline16,
  IconEditOutline16,
  IconListPenOutline16,
  IconPersonalizationOutline16,
  IconPlusOutline16,
  IconQueueOutline14,
  IconRefreshOutline16,
  IconSearchOutline16,
  IconSendOutline16,
  IconSparkle16,
  IconStopFill16,
  IconTrashOutline16,
  IconUserOutline16,
} as const
