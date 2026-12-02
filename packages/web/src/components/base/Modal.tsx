import clsx from 'clsx'
import { useId, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { Dialog, DialogBackdrop, DialogPopup, DialogPortal, DialogTitle, DialogViewport } from '../ui/dialog.js'
import { IconCloseOutline16 } from './icons.js'
import { IconButton } from './IconButton.js'
import { useRootInert } from './overlayFocus.js'
import styles from './Modal.module.css'

/** 遮罩 + 居中卡片，Esc / 点遮罩关闭 */
export const Modal = ({
  title,
  children,
  footer,
  closable = false,
  dismissible = true,
  className,
  headerClassName,
  titleClassName,
  mainClassName,
  onClose,
}: {
  title: ReactNode
  children?: ReactNode
  footer?: ReactNode
  /** 标题栏右侧显示关闭按钮 */
  closable?: boolean
  /** Esc 和点遮罩是否关闭；启动免责声明等强制确认场景传 false */
  dismissible?: boolean
  className?: string
  /** Extra classes for the header row. */
  headerClassName?: string
  /** Extra classes for the title text. */
  titleClassName?: string
  /** 内容区的 class */
  mainClassName?: string
  onClose: () => void
}) => {
  const t = useTranslate()
  const titleId = useId()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  // Base UI only animates an open that starts after mount; mount closed for one layout pass.
  const [ready, setReady] = useState(false)
  useLayoutEffect(() => {
    setReady(true)
  }, [])
  const [closing, setClosing] = useState(false)
  const closingRef = useRef(false)
  closingRef.current = closing
  const dismissibleRef = useRef(dismissible)
  dismissibleRef.current = dismissible

  // Every close path plays the exit once; the parent unmounts after it has finished.
  const requestClose = (): void => {
    if (!closingRef.current) {
      setClosing(true)
    }
  }
  const requestCloseRef = useRef(requestClose)
  requestCloseRef.current = requestClose

  useRootInert()

  return (
    <Dialog
      open={ready && !closing}
      onOpenChange={(open) => {
        if (!open && dismissibleRef.current) {
          requestCloseRef.current()
        }
      }}
      onOpenChangeComplete={(open) => {
        if (!open) {
          onCloseRef.current()
        }
      }}
      disablePointerDismissal={!dismissible}
    >
      <DialogPortal>
        <DialogBackdrop className={styles.backdrop} />
        <DialogViewport className={styles.viewport}>
          <DialogPopup
            className={clsx(styles.content, className)}
            aria-labelledby={titleId}
          >
            <div className={clsx(styles.header, headerClassName)}>
              <DialogTitle
                id={titleId}
                className={clsx(styles.title, titleClassName)}
                render={<div />}
              >
                {title}
              </DialogTitle>
              {closable ? (
                <IconButton
                  className={styles.close}
                  tone="primary"
                  icon={<IconCloseOutline16 />}
                  aria-label={t('close')}
                  onClick={requestClose}
                />
              ) : null}
            </div>
            {children ? <div className={clsx(styles.main, mainClassName)}>{children}</div> : null}
            {footer ? <div className={styles.footer}>{footer}</div> : null}
          </DialogPopup>
        </DialogViewport>
      </DialogPortal>
    </Dialog>
  )
}
