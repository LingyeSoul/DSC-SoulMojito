import clsx from 'clsx'
import { AnimatePresence } from 'motion/react'
import { div as MotionDiv } from 'motion/react-m'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import {
  blur,
  scale,
  spring,
  transition as motionTransition,
  useShouldReduceMotion,
} from '@animate-ui/react/utils/motion'
import { useTranslate } from '../../i18n/index.js'
import { IconCloseOutline16 } from './icons.js'
import { IconButton } from './IconButton.js'
import { trapTabKey, useFocusContainment, useRootInert } from './overlayFocus.js'
import styles from './Modal.module.css'

/** 当前打开的弹窗，后打开的在末尾；叠放时 Esc 只关闭最上层 */
const openModals: object[] = []

const TIPPED = `perspective(500px) rotateX(-20deg) scale(${scale.dialog})`
const UPRIGHT = 'perspective(500px) rotateX(0deg) scale(1)'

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
  const contentRef = useRef<HTMLDivElement>(null)
  const reduce = useShouldReduceMotion()
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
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

  useEffect(() => {
    const token = {}
    openModals.push(token)
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && openModals.at(-1) === token && dismissibleRef.current) {
        requestCloseRef.current()
      }
    }
    document.addEventListener('keydown', onKeyDown)
    return () => {
      openModals.splice(openModals.indexOf(token), 1)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [])

  // The root unlocks before focus returns, so the opener is focusable again.
  useRootInert()
  useFocusContainment(contentRef, true)

  const hidden = {
    opacity: 0,
    filter: blur.surface,
    transform: reduce ? UPRIGHT : TIPPED,
  }

  return createPortal(
    <AnimatePresence onExitComplete={() => onCloseRef.current()}>
      {closing ? null : (
        <MotionDiv
          key="overlay"
          className={styles.overlay}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: motionTransition.dismiss }}
          transition={motionTransition.overlay}
          onMouseDown={(event) =>
            event.target === event.currentTarget && dismissibleRef.current && requestClose()
          }
        >
          <MotionDiv
            ref={contentRef}
            className={clsx(styles.content, className)}
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            tabIndex={-1}
            onKeyDown={(event) => {
              if (contentRef.current !== null) {
                trapTabKey(event, contentRef.current)
              }
            }}
            initial={hidden}
            animate={{
              opacity: 1,
              filter: 'blur(0px)',
              transform: UPRIGHT,
              transition: { ...spring.dialog, opacity: motionTransition.dialogFade },
            }}
            exit={{ ...hidden, transition: motionTransition.dismiss }}
          >
            <div className={clsx(styles.header, headerClassName)}>
              <div id={titleId} className={clsx(styles.title, titleClassName)}>
                {title}
              </div>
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
          </MotionDiv>
        </MotionDiv>
      )}
    </AnimatePresence>,
    document.body
  )
}
