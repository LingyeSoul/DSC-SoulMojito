import { useEffect, useRef, useState } from 'react'
import { useTranslate } from '../../i18n/index.js'
import { copyText } from '../../utils/clipboard.js'
import { IconButton } from '../base/IconButton.js'
import { IconCheck16, IconCopy16 } from '../base/icons-extra.js'

interface CopyActionProps {
  readonly text: string
  readonly ariaLabel?: string
}

/** Compact icon button that copies text and flashes a check mark briefly. */
export const CopyAction = ({ text, ariaLabel }: CopyActionProps) => {
  const t = useTranslate()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<number | null>(null)

  useEffect(
    () => () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
    },
    []
  )

  const copy = async (): Promise<void> => {
    if (await copyText(text)) {
      setCopied(true)
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current)
      }
      timerRef.current = window.setTimeout(() => setCopied(false), 1500)
    }
  }

  return (
    <IconButton
      size="xs"
      tone="tertiary"
      icon={copied ? <IconCheck16 /> : <IconCopy16 />}
      tooltip={copied ? t('panelCopied') : (ariaLabel ?? t('panelCopy'))}
      onClick={() => void copy()}
    />
  )
}
