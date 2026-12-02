/* Adapted from shadcn/ui (MIT), Base UI flavour. */
import { Tooltip as TooltipPrimitive } from '@base-ui/react/tooltip'
import { cn } from 'cn'

export const Tooltip = TooltipPrimitive.Root

export const TooltipTrigger = TooltipPrimitive.Trigger

export const TooltipContent = ({
  className,
  side = 'top',
  sideOffset = 4,
  ...props
}: TooltipPrimitive.Popup.Props & {
  readonly side?: TooltipPrimitive.Positioner.Props['side']
  readonly sideOffset?: TooltipPrimitive.Positioner.Props['sideOffset']
}) => (
  <TooltipPrimitive.Portal>
    <TooltipPrimitive.Positioner side={side} sideOffset={sideOffset} className="z-[2000]">
      <TooltipPrimitive.Popup
        className={cn('glass-scope', className)}
        {...props}
        role="tooltip"
      />
    </TooltipPrimitive.Positioner>
  </TooltipPrimitive.Portal>
)
