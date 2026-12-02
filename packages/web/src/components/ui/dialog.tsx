/* Adapted from shadcn/ui (MIT), Base UI flavour. */
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'

export const Dialog = DialogPrimitive.Root

export const DialogTrigger = DialogPrimitive.Trigger

export const DialogClose = DialogPrimitive.Close

export const DialogPortal = DialogPrimitive.Portal

export const DialogBackdrop = ({ className, ...props }: DialogPrimitive.Backdrop.Props) => (
  <DialogPrimitive.Backdrop data-slot="dialog-backdrop" className={className} {...props} />
)

export const DialogViewport = ({ className, ...props }: DialogPrimitive.Viewport.Props) => (
  <DialogPrimitive.Viewport data-slot="dialog-viewport" className={className} {...props} />
)

export const DialogPopup = ({ className, ...props }: DialogPrimitive.Popup.Props) => (
  <DialogPrimitive.Popup data-slot="dialog-popup" className={className} {...props} />
)

export const DialogTitle = ({ className, ...props }: DialogPrimitive.Title.Props) => (
  <DialogPrimitive.Title data-slot="dialog-title" className={className} {...props} />
)
