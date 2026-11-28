import { useEffect, useRef, useState } from 'react'
import type { AgentProvider, CharacterScriptView, ChatView } from '@dsc/contracts'
import { tavernRpc } from './rpcClient.js'
import styles from './ScriptSandbox.module.css'

const HELPER_RESULT = 'dsh-soulmojito:helper-result'

interface ScriptSandboxProps {
  readonly character: string
  readonly card: Readonly<Record<string, unknown>>
  readonly chat: ChatView | null
  readonly script: CharacterScriptView
  readonly provider: AgentProvider | null
  readonly userName: string
  readonly onClose: () => void
}

interface HelperRequest {
  readonly id: string
  readonly op: string
  readonly payload: Readonly<Record<string, unknown>>
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const readHelperRequest = (value: unknown, token: string): HelperRequest | null => {
  if (!isRecord(value) || value['token'] !== token || typeof value['id'] !== 'string') {
    return null
  }
  if (typeof value['op'] !== 'string') {
    return null
  }
  const payload = isRecord(value['payload']) ? value['payload'] : {}
  return { id: value['id'], op: value['op'], payload }
}

const numberValue = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

const booleanValue = (value: unknown): boolean => value === true

const makeSnapshot = (
  character: string,
  card: Readonly<Record<string, unknown>>,
  chat: ChatView | null,
  userName: string,
  variables: Readonly<Record<string, Readonly<Record<string, unknown>>>>
): Readonly<Record<string, unknown>> => {
  const cardData = isRecord(card['data']) ? card['data'] : {}
  const extensions = isRecord(cardData['extensions']) ? cardData['extensions'] : {}
  const helper = isRecord(extensions['tavern_helper']) ? extensions['tavern_helper'] : null
  const scriptTrees = helper !== null && Array.isArray(helper['scripts']) ? helper['scripts'] : []
  const messages = (chat?.messages ?? []).map((message) => ({
    id: message.index,
    name: message.name,
    is_user: message.isUser,
    is_system: message.isSystem,
    send_date: message.sendDate,
    message: message.text,
    swipes: message.swipes,
    swipe_id: message.swipeId,
    data: {},
  }))
  return {
    characterName: character,
    userName,
    chatId: chat?.chatId ?? '',
    chatMetadata: {},
    messages,
    variables,
    characterData: cardData,
    scriptTrees,
    scriptTreesByType: { character: scriptTrees, preset: null, global: null },
    presets: { names: [], active: null, values: {} },
    personas: { names: [], ids: [], active: null, values: {} },
    characters: { names: [character], ids: [0] },
    regexScripts: { global: [], character: [], preset: [] },
    sessionRegexScripts: { global: [], character: [], preset: [] },
    scriptVariables: {},
    worlds: { names: [], active: [], char: { primary: null, additional: [] }, chat: null },
    personaDescription: '',
    avatar: '',
    characterId: 0,
  }
}

export const ScriptSandbox = (props: ScriptSandboxProps) => {
  const { character, card, chat, script, provider, userName, onClose } = props
  const [html, setHtml] = useState('')
  const [error, setError] = useState('')
  const [frameHeight, setFrameHeight] = useState(420)
  const [hidden, setHidden] = useState(false)
  const frameRef = useRef<HTMLIFrameElement | null>(null)
  const tokenRef = useRef(crypto.randomUUID())
  const variablesRef = useRef<Record<string, Record<string, unknown>>>({
    global: {},
    chat: {},
    message: {},
    character: {},
  })
  const scriptVariablesRef = useRef<Record<string, unknown>>({})
  const activeGenerationsRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    let cancelled = false
    setHtml('')
    setError('')
    void tavernRpc
      .characterScriptDocument(character, script.id, tokenRef.current)
      .then((result) => {
        if (!cancelled) {
          setHtml(result.html)
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(cause instanceof Error ? cause.message : String(cause))
        }
      })
    return () => {
      cancelled = true
    }
  }, [character, script.id])

  useEffect(() => {
    const handleMessage = (event: MessageEvent<unknown>): void => {
      const frame = frameRef.current
      if (frame === null || event.source !== frame.contentWindow) {
        return
      }
      const request = readHelperRequest(event.data, tokenRef.current)
      if (request === null) {
        return
      }
      const reply = (value: unknown): void => {
        frame.contentWindow?.postMessage(
          { type: HELPER_RESULT, token: tokenRef.current, id: request.id, ok: true, value },
          '*'
        )
      }
      const fail = (message: string): void => {
        frame.contentWindow?.postMessage(
          { type: HELPER_RESULT, token: tokenRef.current, id: request.id, ok: false, message },
          '*'
        )
      }
      switch (request.op) {
        case 'snapshot':
          reply(makeSnapshot(character, card, chat, userName, variablesRef.current))
          break
        case 'variables.replace': {
          const scope = typeof request.payload['scope'] === 'string' ? request.payload['scope'] : 'chat'
          const variables = isRecord(request.payload['variables']) ? request.payload['variables'] : {}
          if (scope === 'global' || scope === 'chat' || scope === 'message' || scope === 'character') {
            variablesRef.current = { ...variablesRef.current, [scope]: variables }
          }
          reply({ variables })
          break
        }
        case 'script.variables.replace': {
          const variables = isRecord(request.payload['variables']) ? request.payload['variables'] : {}
          scriptVariablesRef.current = variables
          reply({ variables })
          break
        }
        case 'character.get': {
          const cardData = isRecord(card['data']) ? card['data'] : {}
          reply({ character: cardData })
          break
        }
        case 'messages.get': {
          const snapshot = makeSnapshot(character, card, chat, userName, variablesRef.current)
          reply({ messages: snapshot['messages'] })
          break
        }
        case 'template.render': {
          const code = typeof request.payload['code'] === 'string' ? request.payload['code'] : ''
          const context = isRecord(request.payload['context']) ? request.payload['context'] : {}
          void tavernRpc
            .renderTemplate(code, context, character, chat?.chatId ?? '')
            .then((result) => {
              reply({ text: result.text })
            })
            .catch((cause: unknown) => {
              fail(cause instanceof Error ? cause.message : String(cause))
            })
          break
        }
        case 'generate': {
          if (provider === null) {
            fail('Configure an OpenAI-compatible provider before running a script that calls generate()')
            break
          }
          const config = isRecord(request.payload['config']) ? request.payload['config'] : {}
          const rawId = config['generation_id']
          const generationId =
            typeof rawId === 'string' && rawId !== '' ? rawId : crypto.randomUUID()
          activeGenerationsRef.current.add(generationId)
          void tavernRpc
            .scriptGenerate(generationId, provider, config, character, chat?.chatId ?? '')
            .then((result) => {
              reply(result.text)
            })
            .catch((cause: unknown) => {
              fail(cause instanceof Error ? cause.message : String(cause))
            })
            .finally(() => {
              activeGenerationsRef.current.delete(generationId)
            })
          break
        }
        case 'generate.stop': {
          const generationId =
            typeof request.payload['generationId'] === 'string' ? request.payload['generationId'] : ''
          if (generationId === '') {
            reply({ stopped: false })
            break
          }
          void tavernRpc
            .scriptAbort(generationId)
            .then(reply)
            .catch((cause: unknown) => {
              fail(cause instanceof Error ? cause.message : String(cause))
            })
          break
        }
        case 'generate.stop-all': {
          const ids = [...activeGenerationsRef.current]
          void Promise.all(ids.map((id) => tavernRpc.scriptAbort(id)))
            .then((results) => {
              reply({ stopped: results.filter((result) => result.stopped).length })
            })
            .catch((cause: unknown) => {
              fail(cause instanceof Error ? cause.message : String(cause))
            })
          break
        }
        case 'slash': {
          const command = typeof request.payload['command'] === 'string' ? request.payload['command'] : ''
          void tavernRpc
            .scriptSlash(command, character, chat?.chatId ?? '')
            .then(reply)
            .catch((cause: unknown) => {
              fail(cause instanceof Error ? cause.message : String(cause))
            })
          break
        }
        case 'frame.prefs': {
          const nextHeight = numberValue(request.payload['height'])
          if (nextHeight !== null) {
            setFrameHeight(Math.max(120, Math.min(720, Math.round(nextHeight))))
          }
          setHidden(booleanValue(request.payload['hidden']))
          reply({})
          break
        }
        default:
          fail(`Unsupported TavernHelper host operation in this browser build: ${request.op}`)
          break
      }
    }
    window.addEventListener('message', handleMessage)
    return () => {
      window.removeEventListener('message', handleMessage)
    }
  }, [card, character, chat, provider, userName])

  return (
    <div className={styles.overlay} role="dialog" aria-modal="true" aria-label={`卡脚本：${script.name}`}>
      <section className={styles.panel}>
        <header className={styles.header}>
          <div>
            <h2 className={styles.title}>{script.name}</h2>
            <p className={styles.meta}>
              {script.info === '' ? 'JSR 沙箱（仅 allow-scripts）' : script.info}
            </p>
          </div>
          <button type="button" className={styles.close} onClick={onClose} aria-label="关闭卡脚本">
            关闭
          </button>
        </header>
        {error !== '' && <p className={styles.error}>{error}</p>}
        {html !== '' && (
          <iframe
            ref={frameRef}
            className={styles.frame}
            sandbox="allow-scripts"
            srcDoc={html}
            title={`卡脚本 ${script.name}`}
            style={{ height: `${frameHeight}px`, display: hidden ? 'none' : 'block' }}
          />
        )}
      </section>
    </div>
  )
}