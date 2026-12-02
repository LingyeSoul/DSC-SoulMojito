import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react'
import type { CharacterScriptView } from '@dsc/contracts'
import { useTranslate } from '../../i18n/index.js'
import { useChatStore } from '../../services/chat/store.js'
import { logWarn } from '../../services/log.js'
import { tavernRpc } from '../../services/tavern/rpc.js'
import { isRecord } from '../../utils/records.js'
import type { FrontendDocument } from './frontendDocuments.js'
import { readFrontendStorage } from './frontendStorage.js'
import {
  HELPER_EVENT_MESSAGE,
  installTavernHelperBridge,
  type TavernHelperBridge,
  type TavernHelperButton,
} from './tavernHelperBridge.js'
import styles from './FrontendFrame.module.css'

/** Host/frame channels; the prelude tags its reports with the frame token. */
const HEIGHT_MESSAGE = 'soulmofrontend:height'
const VIEWPORT_MESSAGE = 'soulmofrontend:viewport'
const THEME_MESSAGE = 'soulmofrontend:theme'
const MEASURE_MESSAGE = 'soulmofrontend:measure'
const CSP_MESSAGE = 'soulmofrontend:csp'
const MIN_HEIGHT = 120
const MAX_HEIGHT = 1200
const INITIAL_HEIGHT = 320

/** The host canvas color a transparent card would otherwise paint white. */
const hostBackgroundColor = (): string => {
  try {
    const color = getComputedStyle(document.body).backgroundColor
    if (color !== '' && color !== 'transparent' && color !== 'rgba(0, 0, 0, 0)') {
      return color
    }
  } catch {
    // Reading the host theme fails only in tests with no layout; the white canvas is the fallback.
  }
  return '#ffffff'
}

interface FrontendFrameProps {
  readonly frontend: FrontendDocument
  /** Scopes this frame's helper traffic; unique per message document. */
  readonly token: string
  readonly messageId: number
  /** Card name; null renders the document without the helper bridge. */
  readonly character: string | null
  /** Enabled card scripts injected into this document; empty for a plain frontend. */
  readonly scripts: readonly CharacterScriptView[]
  /** Changes when the chat state a script can observe changes; triggers a snapshot refresh. */
  readonly refreshKey: string
}

/**
 * A settled assistant message that carries an HTML document, rendered in a
 * sandbox with no same-origin access. The worker assembles the document with
 * the TavernHelper prelude; this component installs the host half of the bridge,
 * applies height/theme/viewport reports, and keeps the source toggle.
 */
export const FrontendFrame = ({
  frontend,
  token,
  messageId,
  character,
  scripts,
  refreshKey,
}: FrontendFrameProps) => {
  const t = useTranslate()
  const externalResources = useChatStore(
    (state) => state.settings?.frontendExternalResources ?? false
  )
  const containerRef = useRef<HTMLDivElement>(null)
  const frameRef = useRef<HTMLIFrameElement>(null)
  const bridgeRef = useRef<TavernHelperBridge | null>(null)
  const dragRef = useRef<{ pointerId: number; startY: number; startHeight: number } | null>(
    null
  )
  const [srcDoc, setSrcDoc] = useState<string | null>(null)
  const [buildError, setBuildError] = useState<string | null>(null)
  const [showSource, setShowSource] = useState(false)
  const [height, setHeight] = useState(INITIAL_HEIGHT)
  const [manualHeight, setManualHeight] = useState<number | null>(null)
  const [dragging, setDragging] = useState(false)
  const [fullscreen, setFullscreen] = useState(false)
  const [hidden, setHidden] = useState(false)
  const [blockedResource, setBlockedResource] = useState<string | null>(null)
  const [buttonsByScript, setButtonsByScript] = useState<
    Readonly<Record<string, readonly TavernHelperButton[]>>
  >({})
  const buttons = useMemo(() => Object.values(buttonsByScript).flat(), [buttonsByScript])
  const storageSeed = useMemo(() => readFrontendStorage(character ?? ''), [character])

  // The worker owns the prelude source; the shell only receives the srcdoc.
  useEffect(() => {
    let cancelled = false
    setSrcDoc(null)
    setBuildError(null)
    setButtonsByScript({})
    void tavernRpc
      .call('frontend.document', {
        token,
        messageId,
        documents: [frontend],
        scripts: scripts.map((script) => ({
          id: script.id,
          name: script.name,
          info: script.info,
          content: script.content,
        })),
        scriptHostIndex: scripts.length > 0 ? 0 : -1,
        storageSeed,
        externalResources,
        hostBackground: hostBackgroundColor(),
      })
      .then(
        (result) => {
          if (!cancelled) {
            setSrcDoc(result.documents[0] ?? null)
          }
        },
        (cause: unknown) => {
          if (!cancelled) {
            setBuildError(cause instanceof Error ? cause.message : String(cause))
          }
        }
      )
    return () => {
      cancelled = true
    }
  }, [frontend, token, messageId, scripts, storageSeed, externalResources])

  useEffect(() => {
    setHeight(INITIAL_HEIGHT)
    setManualHeight(null)
    setDragging(false)
    setHidden(false)
    setBlockedResource(null)
  }, [srcDoc])

  // Layout effect: the helper listener must exist before the srcdoc scripts post.
  useLayoutEffect(() => {
    const frame = frameRef.current
    if (frame === null || srcDoc === null || showSource || character === null || character === '') {
      return
    }
    const bridge = installTavernHelperBridge({
      frame,
      token,
      character,
      scriptId: '',
      scriptName: '',
      mode: 'message',
      onFramePrefs: (prefs) => {
        setHidden(prefs.hidden)
        if (prefs.height !== null) {
          setManualHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(prefs.height))))
        }
      },
      onScriptButtons: (scriptId, list) =>
        setButtonsByScript((current) => ({ ...current, [scriptId]: list })),
    })
    bridgeRef.current = bridge
    return () => {
      bridge.dispose()
      if (bridgeRef.current === bridge) {
        bridgeRef.current = null
      }
    }
  }, [srcDoc, showSource, token, character])

  useEffect(() => {
    const onMessage = (event: MessageEvent<unknown>): void => {
      if (event.source !== frameRef.current?.contentWindow) {
        return
      }
      const data = event.data
      if (!isRecord(data) || data['token'] !== token) {
        return
      }
      if (data['type'] === CSP_MESSAGE) {
        const blocked = data['blocked']
        if (externalResources || typeof blocked !== 'string' || blocked === '') {
          return
        }
        try {
          setBlockedResource(new URL(blocked).host)
        } catch {
          setBlockedResource(blocked)
        }
        return
      }
      if (data['type'] !== HEIGHT_MESSAGE) {
        return
      }
      const reported = data['height']
      if (typeof reported !== 'number' || !Number.isFinite(reported)) {
        return
      }
      setHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(reported))))
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [token, externalResources])

  const postToFrame = useCallback((message: Readonly<Record<string, unknown>>): void => {
    try {
      frameRef.current?.contentWindow?.postMessage(message, '*')
    } catch (cause) {
      logWarn('frontend.post_failed', {
        type: typeof message['type'] === 'string' ? message['type'] : '',
        message: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }, [])

  const postEnvironment = useCallback((): void => {
    postToFrame({ type: VIEWPORT_MESSAGE, height: frameRef.current?.clientHeight ?? window.innerHeight })
    postToFrame({ type: THEME_MESSAGE, background: hostBackgroundColor() })
    // The bridge refreshes once when it installs, but a srcdoc frame can finish
    // parsing before that post is delivered. A new floor also reloads the older
    // frames without scripts; without this refresh they keep an empty snapshot
    // and every status bar reads "open the character chat first".
    const measure = (): void => postToFrame({ type: MEASURE_MESSAGE, token })
    measure()
    const bridge = bridgeRef.current
    void (bridge?.ready ?? Promise.resolve())
      .then(() => bridgeRef.current?.refresh())
      .then(() => {
        // The card's own module scripts replay after the snapshot; measure again
        // once they have mounted their layout.
        measure()
        setTimeout(measure, 300)
        setTimeout(measure, 1200)
      })
  }, [postToFrame, token])

  useEffect(() => {
    if (refreshKey === '') {
      return
    }
    const measure = (): void => postToFrame({ type: MEASURE_MESSAGE, token })
    const bridge = bridgeRef.current
    void (bridge?.ready ?? Promise.resolve())
      .then(() => bridgeRef.current?.refresh())
      .then(() => {
        measure()
        setTimeout(measure, 300)
      })
  }, [refreshKey, postToFrame, token])

  useEffect(() => {
    const postTheme = (): void => {
      postToFrame({ type: THEME_MESSAGE, background: hostBackgroundColor() })
    }
    const observer = new MutationObserver(postTheme)
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme'],
    })
    const media = matchMedia('(prefers-color-scheme: dark)')
    media.addEventListener('change', postTheme)
    return () => {
      observer.disconnect()
      media.removeEventListener('change', postTheme)
    }
  }, [postToFrame])

  const dispatchButton = (button: TavernHelperButton): void => {
    postToFrame({ type: HELPER_EVENT_MESSAGE, token, event: button.event, args: [] })
  }

  useEffect(() => {
    const onChange = (): void => {
      setFullscreen(document.fullscreenElement === containerRef.current)
    }
    document.addEventListener('fullscreenchange', onChange)
    return () => document.removeEventListener('fullscreenchange', onChange)
  }, [])

  const toggleFullscreen = async (): Promise<void> => {
    const container = containerRef.current
    if (container === null) {
      return
    }
    try {
      if (document.fullscreenElement === container) {
        await document.exitFullscreen()
      } else {
        await container.requestFullscreen()
      }
    } catch (cause) {
      logWarn('frontend.fullscreen_failed', {
        message: cause instanceof Error ? cause.message : String(cause),
      })
    }
  }

  const resizeTo = useCallback((next: number): void => {
    setManualHeight(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, Math.round(next))))
  }, [])

  const beginResize = (event: ReactPointerEvent<HTMLDivElement>): void => {
    if (event.button !== 0) {
      return
    }
    dragRef.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: manualHeight ?? height,
    }
    setDragging(true)
    event.preventDefault()
  }

  useEffect(() => {
    if (!dragging) {
      return
    }
    const onMove = (event: PointerEvent): void => {
      const drag = dragRef.current
      if (drag === null || drag.pointerId !== event.pointerId) {
        return
      }
      resizeTo(drag.startHeight + event.clientY - drag.startY)
    }
    const onEnd = (event: PointerEvent): void => {
      if (dragRef.current?.pointerId !== event.pointerId) {
        return
      }
      dragRef.current = null
      setDragging(false)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onEnd)
    window.addEventListener('pointercancel', onEnd)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onEnd)
      window.removeEventListener('pointercancel', onEnd)
    }
  }, [dragging, resizeTo])

  const resizeKey = (event: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      resizeTo((manualHeight ?? height) + (event.key === 'ArrowDown' ? 16 : -16))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setManualHeight(null)
    } else if (event.key === 'End') {
      event.preventDefault()
      resizeTo(MAX_HEIGHT)
    }
  }

  return (
    <div ref={containerRef} className={styles.frame} data-testid="frontend-document">
      <div className={styles.bar}>
        <span className={styles.title}>{t('frontendFrameTitle')}</span>
        <div className={styles.barActions}>
          <button
            type="button"
            className={styles.toggle}
            aria-pressed={fullscreen}
            data-testid="frontend-fullscreen"
            onClick={() => void toggleFullscreen()}
          >
            {fullscreen ? t('frontendExitFullscreen') : t('frontendFullscreen')}
          </button>
          <button
            type="button"
            className={styles.toggle}
            aria-pressed={showSource}
            data-testid="frontend-source-toggle"
            onClick={() => setShowSource(!showSource)}
          >
            {t('frontendSource')}
          </button>
        </div>
      </div>
      {blockedResource === null || externalResources ? null : (
        <p className={styles.notice} data-testid="frontend-csp-blocked">
          {t('frontendBlockedResource', { resource: blockedResource })}
        </p>
      )}
      {showSource ? (
        <pre className={styles.source} data-testid="frontend-source">
          {frontend.html}
        </pre>
      ) : buildError !== null ? (
        <p className={styles.error} data-testid="frontend-error">
          {buildError}
        </p>
      ) : srcDoc === null ? (
        <div className={styles.loading} data-testid="frontend-loading" style={{ height: INITIAL_HEIGHT }} />
      ) : (
        <>
          <div
            className={styles.viewport}
            style={{
              height: manualHeight ?? height,
              display: hidden ? 'none' : undefined,
            }}
          >
            <iframe
              ref={frameRef}
              className={styles.canvas}
              title={t('frontendFrameTitle')}
              sandbox="allow-scripts allow-modals allow-forms"
              referrerPolicy="no-referrer"
              srcDoc={srcDoc}
              style={{ height: '100%' }}
              data-testid="frontend-frame"
              onLoad={postEnvironment}
            />
            {dragging ? (
              <div className={styles.resizeShield} data-testid="frontend-resize-shield" />
            ) : null}
          </div>
          <div
            className={styles.resize}
            role="separator"
            aria-orientation="horizontal"
            aria-label={t('frontendResize')}
            aria-valuemin={MIN_HEIGHT}
            aria-valuemax={MAX_HEIGHT}
            aria-valuenow={Math.round(manualHeight ?? height)}
            tabIndex={0}
            data-testid="frontend-resize"
            style={{ display: hidden ? 'none' : undefined }}
            onPointerDown={beginResize}
            onDoubleClick={() => setManualHeight(null)}
            onKeyDown={resizeKey}
          />
          {buttons.length === 0 ? null : (
            <div className={styles.buttons} data-testid="frontend-buttons">
              {buttons.map((button) => (
                <button
                  key={button.event}
                  type="button"
                  className={styles.button}
                  onClick={() => dispatchButton(button)}
                >
                  {button.name}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {fullscreen ? (
        <button
          type="button"
          className={styles.fullscreenExit}
          data-testid="frontend-fullscreen-exit"
          onClick={() => void toggleFullscreen()}
        >
          {t('frontendExitFullscreen')}
        </button>
      ) : null}
    </div>
  )
}
