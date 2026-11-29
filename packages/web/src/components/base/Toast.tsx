import clsx from 'clsx'
import { AnimatePresence } from 'motion/react'
import { div as MotionDiv } from 'motion/react-m'
import {
  blur,
  scale,
  spring,
  transition as motionTransition,
  useShouldReduceMotion,
} from '@animate-ui/react/utils/motion'
import { useTranslate } from '../../i18n/index.js'
import { IconToastError16 } from './icons.js'
import { useToast } from './toastState.js'
import styles from './Toast.module.css'

export const Toast = () => {
  const t = useTranslate()
  const { id, message } = useToast()
  const reduce = useShouldReduceMotion()
  const error = typeof message === 'object' && message !== null && message.type === 'error'
  const from = reduce
    ? { opacity: 0 }
    : {
        opacity: 0,
        filter: blur.surface,
        transform: `translateY(10px) scale(${scale.toast})`,
      }
  const settled = reduce
    ? { opacity: 1 }
    : { opacity: 1, filter: 'blur(0px)', transform: 'translateY(0px) scale(1)' }
  const leaving = reduce
    ? { opacity: 0 }
    : {
        opacity: 0,
        filter: blur.surface,
        transform: `translateY(8px) scale(${scale.toast})`,
        transition: motionTransition.dismiss,
      }

  return (
    <AnimatePresence>
      {message === null ? null : (
        <MotionDiv
          key={id}
          className={clsx(styles.toast, error && styles.error)}
          role="status"
          data-testid="toast"
          data-type={error ? 'error' : 'info'}
          initial={from}
          animate={settled}
          exit={leaving}
          transition={spring.toast}
        >
          {typeof message === 'string' ? (
            message
          ) : (
            <>
              {error ? (
                <span className={styles.icon}>
                  <IconToastError16 />
                </span>
              ) : null}
              <span className={styles.content}>
                {t(message.key, message.params)}
                {message.link ? (
                  <a
                    className={styles.link}
                    href={message.link.href}
                    target="_blank"
                    rel="noreferrer"
                  >
                    {t(message.link.key)}
                  </a>
                ) : null}
              </span>
            </>
          )}
        </MotionDiv>
      )}
    </AnimatePresence>
  )
}