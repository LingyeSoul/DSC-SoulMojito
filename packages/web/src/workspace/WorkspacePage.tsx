import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import type {
  AgentProvider,
  ChatMessageView,
  ChatView,
  CharacterScriptView,
  CharacterView,
  PresetView,
  TavernBootstrap,
  TavernParams,
  WorldView,
} from '@dsc/contracts'
import {
  DEFAULT_PROFILE_NAME,
  DEFAULT_PROVIDER_SETTINGS,
  createProviderProfile,
  deleteProviderProfile,
  listProviderProfiles,
  loadActiveProviderId,
  saveActiveProviderId,
  saveProviderProfile,
  type ProviderProfile,
  type ProviderSettings,
} from '../spike/settings.js'
import { tavernRpc } from './rpcClient.js'
import { ScriptSandbox } from './ScriptSandbox.js'
import styles from './WorkspacePage.module.css'

type ChatStatus = 'idle' | 'running' | 'finished' | 'aborted' | 'error'
type AssetKind = 'character' | 'world' | 'preset'

interface ProviderForm {
  baseUrl: string
  model: string
  apiKey: string
  temperature: string
  maxTokens: string
}

const MAX_CONTEXT_TOKENS = 128000
const MAX_RESPONSE_TOKENS = 1024
const DEFAULT_PRESET_NAME = 'Default'

/** Keeps the DOM id and the Playwright test id of a unique element in lockstep. */
const testId = (id: string) => ({ id, 'data-testid': id })

const errorMessage = (cause: unknown): string =>
  cause instanceof Error ? cause.message : String(cause)

const toFormState = (settings: ProviderSettings): ProviderForm => ({
  baseUrl: settings.baseUrl,
  model: settings.model,
  apiKey: settings.apiKey,
  temperature: String(settings.temperature),
  maxTokens: String(settings.maxTokens),
})

const parseTemperature = (raw: string): number | null => {
  const value = Number.parseFloat(raw)
  return Number.isFinite(value) ? value : null
}

const parseMaxTokens = (raw: string): number | null => {
  const value = Number.parseInt(raw, 10)
  return Number.isFinite(value) ? value : null
}

/** Form values in, persisted settings out; `null` means the numbers are unusable. */
const toProviderSettings = (form: ProviderForm): ProviderSettings | null => {
  const temperature = parseTemperature(form.temperature)
  const maxTokens = parseMaxTokens(form.maxTokens)
  if (temperature === null || maxTokens === null) {
    return null
  }
  return {
    baseUrl: form.baseUrl.trim(),
    model: form.model.trim(),
    apiKey: form.apiKey,
    temperature,
    maxTokens,
  }
}

const toAgentProvider = (form: ProviderForm): AgentProvider | null => {
  const settings = toProviderSettings(form)
  if (settings === null) {
    return null
  }
  return {
    kind: 'openai-compatible',
    baseUrl: settings.baseUrl,
    apiKey: settings.apiKey,
    model: settings.model,
    temperature: settings.temperature,
    maxTokens: settings.maxTokens,
  }
}

/** Filename stem used as the imported world/preset name. */
const fileStem = (fileName: string): string => {
  const dot = fileName.lastIndexOf('.')
  return dot > 0 ? fileName.slice(0, dot) : fileName
}

const isJsonObject = (value: unknown): value is Readonly<Record<string, unknown>> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** `chat.list` returns chats sorted by filename; pick the largest timestamp id. */
const newestChat = (chats: readonly ChatView[]): ChatView | null => {
  let newest: ChatView | null = null
  for (const chat of chats) {
    if (newest === null || chat.chatId > newest.chatId) {
      newest = chat
    }
  }
  return newest
}

const isUserMessage = (message: ChatMessageView): boolean => message.isUser

/** Copies bytes into a plain ArrayBuffer so Blob accepts a worker transfer result. */
const toArrayBuffer = (bytes: Uint8Array): ArrayBuffer => {
  const copy = new Uint8Array(bytes.length)
  copy.set(bytes)
  return copy.buffer
}

/** Starts a browser download for `blob` and releases the object URL once the click is handled. */
const downloadFile = (fileName: string, blob: Blob): void => {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  anchor.style.display = 'none'
  document.body.append(anchor)
  anchor.click()
  anchor.remove()
  window.setTimeout(() => {
    URL.revokeObjectURL(url)
  }, 0)
}

export const WorkspacePage = () => {
  const [characters, setCharacters] = useState<readonly CharacterView[]>([])
  const [worlds, setWorlds] = useState<readonly WorldView[]>([])
  const [presets, setPresets] = useState<readonly PresetView[]>([])
  const [character, setCharacter] = useState('')
  const [world, setWorld] = useState('')
  const [preset, setPreset] = useState(DEFAULT_PRESET_NAME)
  const [chats, setChats] = useState<readonly ChatView[]>([])
  const [activeChat, setActiveChat] = useState<ChatView | null>(null)
  const [messages, setMessages] = useState<readonly ChatMessageView[]>([])
  const [optimisticUser, setOptimisticUser] = useState<string | null>(null)
  const [streamingText, setStreamingText] = useState<string | null>(null)
  const [status, setStatus] = useState<ChatStatus>('idle')
  const [error, setError] = useState('')
  const [input, setInput] = useState('')
  const [userName, setUserName] = useState('')
  const [form, setForm] = useState<ProviderForm>(() => toFormState(DEFAULT_PROVIDER_SETTINGS))
  const [providerNotice, setProviderNotice] = useState('')
  const [profiles, setProfiles] = useState<readonly ProviderProfile[]>([])
  const [profileId, setProfileId] = useState('')
  const [profileName, setProfileName] = useState(DEFAULT_PROFILE_NAME)
  const [assetKind, setAssetKind] = useState<AssetKind>('character')
  const [assetEditor, setAssetEditor] = useState('')
  const [cardJson, setCardJson] = useState<Readonly<Record<string, unknown>>>({})
  const [scripts, setScripts] = useState<readonly CharacterScriptView[]>([])
  const [scriptId, setScriptId] = useState('')
  const [scriptOpen, setScriptOpen] = useState(false)
  const [compactNotice, setCompactNotice] = useState('')
  const [backupNotice, setBackupNotice] = useState('')
  const activeRunRef = useRef<{ readonly runId: string } | null>(null)
  const characterRequestRef = useRef(0)
  const assetRequestRef = useRef(0)
  const scriptRequestRef = useRef(0)
  const logRef = useRef<HTMLDivElement | null>(null)

  const fillFromProfile = (profile: ProviderProfile) => {
    setProfileId(profile.id)
    setProfileName(profile.name)
    setForm(toFormState(profile))
  }

  const openChat = (chat: ChatView) => {
    if (status === 'running') {
      return
    }
    setActiveChat(chat)
    setMessages(chat.messages)
    setOptimisticUser(null)
    setStreamingText(null)
    setStatus('idle')
    setError('')
    setCompactNotice('')
  }

  /** Loads JSR card scripts for the character; latest request wins. */
  const loadScripts = async (name: string): Promise<void> => {
    scriptRequestRef.current += 1
    const requestId = scriptRequestRef.current
    if (name === '') {
      setScripts([])
      setScriptId('')
      setScriptOpen(false)
      return
    }
    try {
      const result = await tavernRpc.characterScripts(name)
      if (scriptRequestRef.current !== requestId) {
        return
      }
      setScripts(result.scripts)
      const first = result.scripts.find((entry) => entry.enabled) ?? result.scripts[0]
      setScriptId(first?.id ?? '')
      if (result.scripts.length === 0) {
        setScriptOpen(false)
      }
    } catch (cause) {
      if (scriptRequestRef.current === requestId) {
        setScripts([])
        setScriptId('')
        setScriptOpen(false)
        setError(errorMessage(cause))
      }
    }
  }

  /** Loads the selected asset as pretty-printed JSON; the latest request wins. */
  const loadAsset = async (kind: AssetKind, name: string): Promise<void> => {
    assetRequestRef.current += 1
    const requestId = assetRequestRef.current
    setAssetKind(kind)
    if (name === '') {
      setAssetEditor('')
      return
    }
    try {
      let json: Readonly<Record<string, unknown>>
      if (kind === 'character') {
        json = (await tavernRpc.characterRaw(name)).json
      } else if (kind === 'world') {
        json = (await tavernRpc.exportWorld(name)).json
      } else {
        json = (await tavernRpc.exportPreset(name)).json
      }
      if (assetRequestRef.current === requestId) {
        setAssetEditor(JSON.stringify(json, null, 2))
        if (kind === 'character') {
          setCardJson(json)
          void loadScripts(name)
        }
      }
    } catch (cause) {
      if (assetRequestRef.current === requestId) {
        setError(errorMessage(cause))
      }
    }
  }

  const selectCharacter = async (name: string): Promise<void> => {
    characterRequestRef.current += 1
    const requestId = characterRequestRef.current
    setCharacter(name)
    setChats([])
    setActiveChat(null)
    setMessages([])
    setOptimisticUser(null)
    setStreamingText(null)
    setStatus('idle')
    setError('')
    setCompactNotice('')
    if (name === '') {
      setCardJson({})
      scriptRequestRef.current += 1
      setScripts([])
      setScriptId('')
      setScriptOpen(false)
      setAssetEditor('')
      setAssetKind('character')
      return
    }
    void loadAsset('character', name)
    try {
      const list = await tavernRpc.listChats(name)
      if (characterRequestRef.current !== requestId) {
        return
      }
      setChats(list)
      const newest = newestChat(list)
      if (newest !== null) {
        setActiveChat(newest)
        setMessages(newest.messages)
      }
    } catch (cause) {
      if (characterRequestRef.current === requestId) {
        setError(errorMessage(cause))
      }
    }
  }

  const applyBootstrap = async (
    next: TavernBootstrap,
    preferredCharacter: string | null
  ): Promise<void> => {
    setCharacters(next.characters)
    setWorlds(next.worlds)
    setPresets(next.presets)
    setUserName(next.userName)
    setPreset(next.activePreset === '' ? DEFAULT_PRESET_NAME : next.activePreset)
    setWorld(next.activeWorld)
    const fallback = next.characters[0]?.name ?? ''
    const preferred =
      preferredCharacter !== null &&
      next.characters.some((entry) => entry.name === preferredCharacter)
        ? preferredCharacter
        : next.activeCharacter
    const resolved = next.characters.some((entry) => entry.name === preferred) ? preferred : fallback
    await selectCharacter(resolved)
  }

  useEffect(() => {
    const unsubscribe = tavernRpc.subscribeChatEvents((event) => {
      const run = activeRunRef.current
      if (run === null || event.runId !== run.runId) {
        return
      }
      switch (event.type) {
        case 'tavern.chat.delta':
          setStreamingText((previous) => (previous === null ? event.delta : previous + event.delta))
          break
        case 'tavern.chat.finished':
          activeRunRef.current = null
          setMessages(event.chat.messages)
          setActiveChat((previous) =>
            previous !== null && previous.chatId === event.chat.chatId ? event.chat : previous
          )
          setChats((previous) =>
            previous.map((chat) => (chat.chatId === event.chat.chatId ? event.chat : chat))
          )
          setOptimisticUser(null)
          setStreamingText(null)
          setStatus('finished')
          setError('')
          break
        case 'tavern.chat.aborted':
          activeRunRef.current = null
          setStreamingText(null)
          setStatus('aborted')
          setError(event.reason)
          break
        case 'tavern.chat.failed':
          activeRunRef.current = null
          setStreamingText(null)
          setStatus('error')
          setError(event.message)
          break
      }
    })
    return unsubscribe
  }, [])

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const list = await listProviderProfiles()
        const activeId = await loadActiveProviderId()
        if (cancelled) {
          return
        }
        setProfiles(list)
        const profile = list.find((entry) => entry.id === activeId) ?? list[0]
        if (profile !== undefined) {
          fillFromProfile(profile)
        }
      } catch {
        if (!cancelled) {
          setError('读取本地 Provider 配置失败。')
        }
      }
    })()
    void tavernRpc
      .bootstrap()
      .then(async (next) => {
        if (cancelled) {
          return
        }
        await applyBootstrap(next, null)
      })
      .catch((cause: unknown) => {
        if (!cancelled) {
          setError(errorMessage(cause))
        }
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const node = logRef.current
    if (node !== null) {
      node.scrollTop = node.scrollHeight
    }
  }, [messages, optimisticUser, streamingText])

  const updateFormField = (field: keyof ProviderForm, value: string) => {
    setForm((previous) => ({ ...previous, [field]: value }))
  }

  const handleProfileChange = (event: ChangeEvent<HTMLSelectElement>) => {
    const nextId = event.target.value
    const profile = profiles.find((entry) => entry.id === nextId)
    if (profile === undefined) {
      return
    }
    fillFromProfile(profile)
    setProviderNotice('')
    void saveActiveProviderId(profile.id).catch(() => {
      setError('保存 Provider 档案选择失败。')
    })
  }

  const handleNewProfile = () => {
    const used = new Set(profiles.map((entry) => entry.name))
    let name = '新档案'
    let index = 2
    while (used.has(name)) {
      name = `新档案 ${String(index)}`
      index += 1
    }
    void createProviderProfile({ name, ...DEFAULT_PROVIDER_SETTINGS })
      .then((profile) => {
        setProfiles((previous) => [...previous, profile])
        fillFromProfile(profile)
        setProviderNotice('已创建新的 Provider 档案。')
        void saveActiveProviderId(profile.id).catch(() => {
          setError('保存 Provider 档案选择失败。')
        })
      })
      .catch(() => {
        setProviderNotice('')
        setError('创建 Provider 档案失败：IndexedDB 不可用。')
      })
  }

  const handleDeleteProfile = () => {
    if (profileId === '' || profiles.length <= 1) {
      return
    }
    void deleteProviderProfile(profileId)
      .then(async () => {
        const list = await listProviderProfiles()
        const activeId = await loadActiveProviderId()
        setProfiles(list)
        const fallback = list.find((entry) => entry.id === activeId) ?? list[0]
        if (fallback !== undefined) {
          fillFromProfile(fallback)
        }
        setProviderNotice('已删除 Provider 档案。')
      })
      .catch(() => {
        setProviderNotice('')
        setError('删除 Provider 档案失败：IndexedDB 不可用。')
      })
  }

  const handleSaveProvider = () => {
    const settings = toProviderSettings(form)
    if (settings === null) {
      setProviderNotice('')
      setError('温度与最大 Token 必须是数字。')
      return
    }
    if (profileId === '') {
      setProviderNotice('')
      setError('没有可保存的 Provider 档案。')
      return
    }
    const name = profileName.trim() === '' ? '未命名档案' : profileName.trim()
    void saveProviderProfile({ id: profileId, name, ...settings })
      .then(() => {
        setProfiles((previous) =>
          previous.map((entry) =>
            entry.id === profileId ? { id: profileId, name, ...settings } : entry
          )
        )
        setProfileName(name)
        setProviderNotice('Provider 配置已保存到本地。')
        return saveActiveProviderId(profileId)
      })
      .catch(() => {
        setProviderNotice('')
        setError('保存 Provider 配置失败：IndexedDB 不可用。')
      })
  }

  const handleCharacterChange = (event: ChangeEvent<HTMLSelectElement>) => {
    void selectCharacter(event.target.value)
  }

  const handleCharacterImport = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null
    event.currentTarget.value = ''
    if (file === null) {
      return
    }
    setError('')
    void (async () => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer())
        const imported = await tavernRpc.importCharacter(bytes)
        const next = await tavernRpc.bootstrap()
        await applyBootstrap(next, imported.name)
      } catch (cause) {
        setError(errorMessage(cause))
      }
    })()
  }

  const handleWorldImport = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null
    event.currentTarget.value = ''
    if (file === null) {
      return
    }
    setError('')
    void (async () => {
      let parsed: unknown
      try {
        parsed = JSON.parse(await file.text())
      } catch {
        setError(`无法解析 ${file.name} 的 JSON。`)
        return
      }
      if (!isJsonObject(parsed)) {
        setError('世界书 JSON 顶层必须是一个对象。')
        return
      }
      try {
        const imported = await tavernRpc.importWorld(fileStem(file.name), parsed)
        const next = await tavernRpc.bootstrap()
        setCharacters(next.characters)
        setWorlds(next.worlds)
        setPresets(next.presets)
        setWorld(imported.name)
        void loadAsset('world', imported.name)
      } catch (cause) {
        setError(errorMessage(cause))
      }
    })()
  }

  const handlePresetImport = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0] ?? null
    event.currentTarget.value = ''
    if (file === null) {
      return
    }
    setError('')
    void (async () => {
      let parsed: unknown
      try {
        parsed = JSON.parse(await file.text())
      } catch {
        setError(`无法解析 ${file.name} 的 JSON。`)
        return
      }
      if (!isJsonObject(parsed)) {
        setError('预设 JSON 顶层必须是一个对象。')
        return
      }
      try {
        const imported = await tavernRpc.importPreset(fileStem(file.name), parsed)
        const next = await tavernRpc.bootstrap()
        setCharacters(next.characters)
        setWorlds(next.worlds)
        setPresets(next.presets)
        setPreset(imported.name)
        void loadAsset('preset', imported.name)
      } catch (cause) {
        setError(errorMessage(cause))
      }
    })()
  }

  const handleExportCharacter = () => {
    if (character === '') {
      return
    }
    setError('')
    void tavernRpc
      .exportCharacter(character)
      .then((result) => {
        const buffer = new ArrayBuffer(result.bytes.byteLength)
        new Uint8Array(buffer).set(result.bytes)
        downloadFile(
          result.fileName,
          // Copy into an `ArrayBuffer`-backed view: `BlobPart` does not accept the
          // protocol's `ArrayBufferLike`-backed `Uint8Array` directly.
          new Blob([buffer], { type: 'application/octet-stream' })
        )
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause))
      })
  }

  const handleExportWorld = () => {
    if (world === '') {
      return
    }
    setError('')
    void tavernRpc
      .exportWorld(world)
      .then((result) => {
        downloadFile(
          result.fileName,
          new Blob([JSON.stringify(result.json, null, 2)], { type: 'application/json' })
        )
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause))
      })
  }

  const handleExportPreset = () => {
    if (preset === '') {
      return
    }
    setError('')
    void tavernRpc
      .exportPreset(preset)
      .then((result) => {
        downloadFile(
          result.fileName,
          new Blob([JSON.stringify(result.json, null, 2)], { type: 'application/json' })
        )
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause))
      })
  }

  const handleSaveAsset = () => {
    let parsed: unknown
    try {
      parsed = JSON.parse(assetEditor)
    } catch {
      setError('资产 JSON 解析失败。')
      return
    }
    if (!isJsonObject(parsed)) {
      setError('资产 JSON 顶层必须是一个对象。')
      return
    }
    setError('')
    void (async () => {
      if (assetKind === 'character') {
        if (character === '') {
          return
        }
        const bytes = new TextEncoder().encode(JSON.stringify(parsed))
        await tavernRpc.importCharacter(bytes)
        const next = await tavernRpc.bootstrap()
        await applyBootstrap(next, character)
        return
      }
      if (assetKind === 'world') {
        if (world === '') {
          return
        }
        const name = fileStem(world)
        await tavernRpc.importWorld(name, parsed)
        const next = await tavernRpc.bootstrap()
        setCharacters(next.characters)
        setWorlds(next.worlds)
        setPresets(next.presets)
        setWorld(name)
        void loadAsset('world', name)
        return
      }
      if (preset === '') {
        return
      }
      const name = fileStem(preset)
      await tavernRpc.importPreset(name, parsed)
      const next = await tavernRpc.bootstrap()
      setCharacters(next.characters)
      setWorlds(next.worlds)
      setPresets(next.presets)
      setPreset(name)
      void loadAsset('preset', name)
    })().catch((cause: unknown) => {
      setError(errorMessage(cause))
    })
  }

  const handleExportBackup = () => {
    setError('')
    setBackupNotice('')
    void tavernRpc
      .exportBackup()
      .then((result) => {
        downloadFile(result.fileName, new Blob([toArrayBuffer(result.bytes)], { type: 'application/zip' }))
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause))
      })
  }

  const handleImportBackup = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (file === undefined) {
      return
    }
    setError('')
    setBackupNotice('')
    void file
      .arrayBuffer()
      .then(async (buffer) => {
        const result = await tavernRpc.importBackup(new Uint8Array(buffer))
        const next = await tavernRpc.bootstrap()
        await applyBootstrap(next, null)
        setBackupNotice(`已导入 ${result.imported} 个文件，并重新载入资产。`)
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause))
      })
  }

  const handleCreateChat = () => {
    if (character === '' || status === 'running') {
      return
    }
    const chatId = `chat-${String(Date.now())}.jsonl`
    setError('')
    void tavernRpc
      .createChat({
        character,
        chatId,
        greetingIndex: 0,
        preset: preset === '' ? DEFAULT_PRESET_NAME : preset,
        world,
      })
      .then((chat) => {
        setChats((previous) => [...previous, chat])
        setActiveChat(chat)
        setMessages(chat.messages)
        setOptimisticUser(null)
        setStreamingText(null)
        setStatus('idle')
        setCompactNotice('')
      })
      .catch((cause: unknown) => {
        setStatus('error')
        setError(errorMessage(cause))
      })
  }

  const resolveProvider = (): AgentProvider | null => {
    const provider = toAgentProvider(form)
    if (provider === null) {
      setStatus('error')
      setError('温度与最大 Token 必须是数字。')
      return null
    }
    if (provider.kind === 'openai-compatible' && (provider.baseUrl === '' || provider.model === '')) {
      setStatus('error')
      setError('OpenAI 兼容模式需要填写 Base URL 与模型名称。')
      return null
    }
    return provider
  }

  const handleSend = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (status === 'running') {
      return
    }
    if (activeChat === null) {
      setError('请先新建或选择一个聊天。')
      return
    }
    const text = input.trim()
    if (text === '') {
      return
    }
    const provider = resolveProvider()
    if (provider === null) {
      return
    }
    const runId = crypto.randomUUID()
    const chat = activeChat
    activeRunRef.current = { runId }
    setOptimisticUser(text)
    setInput('')
    setError('')
    setStatus('running')
    setStreamingText('')
    void tavernRpc
      .sendChat({
        runId,
        character,
        chatId: chat.chatId,
        text,
        provider,
        maxContextTokens: MAX_CONTEXT_TOKENS,
        maxResponseTokens: MAX_RESPONSE_TOKENS,
      })
      .catch((cause: unknown) => {
        if (activeRunRef.current !== null && activeRunRef.current.runId !== runId) {
          return
        }
        activeRunRef.current = null
        setOptimisticUser(null)
        setStreamingText(null)
        setStatus('error')
        setError(errorMessage(cause))
      })
  }

  /** Shared driver: regenerate/continue/impersonate differ only by the RPC method. */
  const startAssistantAction = (action: 'regenerate' | 'continue' | 'impersonate') => {
    if (status === 'running' || activeChat === null || character === '') {
      return
    }
    const provider = resolveProvider()
    if (provider === null) {
      return
    }
    const runId = crypto.randomUUID()
    const params: TavernParams<'chat.regenerate'> = {
      runId,
      character,
      chatId: activeChat.chatId,
      provider,
      maxContextTokens: MAX_CONTEXT_TOKENS,
      maxResponseTokens: MAX_RESPONSE_TOKENS,
    }
    const start: (value: TavernParams<'chat.regenerate'>) => Promise<null> =
      action === 'regenerate'
        ? tavernRpc.regenerateChat
        : action === 'continue'
          ? tavernRpc.continueChat
          : tavernRpc.impersonateChat
    activeRunRef.current = { runId }
    setOptimisticUser(null)
    setStreamingText('')
    setError('')
    setStatus('running')
    void start(params).catch((cause: unknown) => {
      if (activeRunRef.current !== null && activeRunRef.current.runId !== runId) {
        return
      }
      activeRunRef.current = null
      setStreamingText(null)
      setStatus('error')
      setError(errorMessage(cause))
    })
  }

  const handleSwipe = (message: ChatMessageView, direction: -1 | 1) => {
    if (status === 'running' || activeChat === null) {
      return
    }
    const targetIndex = message.swipeId + direction
    if (targetIndex < 0 || targetIndex >= message.swipes.length) {
      return
    }
    setError('')
    void tavernRpc
      .swipeChat({
        character,
        chatId: activeChat.chatId,
        messageIndex: message.index,
        swipeIndex: targetIndex,
      })
      .then((chat) => {
        setMessages(chat.messages)
        setActiveChat(chat)
        setChats((previous) =>
          previous.map((entry) => (entry.chatId === chat.chatId ? chat : entry))
        )
      })
      .catch((cause: unknown) => {
        setStatus('error')
        setError(errorMessage(cause))
      })
  }

  const handleCompact = () => {
    if (status === 'running' || activeChat === null || character === '') {
      return
    }
    const provider = resolveProvider()
    if (provider === null) {
      return
    }
    setError('')
    setCompactNotice('')
    void tavernRpc
      .compactChat({
        character,
        chatId: activeChat.chatId,
        provider,
        keepRecent: 20,
        maxTokens: 512,
      })
      .then((result) => {
        setMessages(result.chat.messages)
        setActiveChat(result.chat)
        setChats((previous) =>
          previous.map((entry) => (entry.chatId === result.chat.chatId ? result.chat : entry))
        )
        setOptimisticUser(null)
        setStreamingText(null)
        setCompactNotice(`已压缩 ${String(result.dropped)} 条`)
      })
      .catch((cause: unknown) => {
        setError(errorMessage(cause))
      })
  }

  const handleAbort = () => {
    const run = activeRunRef.current
    if (run === null) {
      return
    }
    void tavernRpc.abortChat(run.runId).catch((cause: unknown) => {
      setStatus('error')
      setError(errorMessage(cause))
    })
  }

  const streaming = streamingText !== null
  const runnableScripts = scripts.filter((entry) => entry.enabled)
  const selectedScript = scripts.find((entry) => entry.id === scriptId) ?? null
  let lastAssistantIndex = -1
  for (let index = 0; index < messages.length; index += 1) {
    if (!isUserMessage(messages[index])) {
      lastAssistantIndex = index
    }
  }

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Tavern 工作台</h1>
        <p className={styles.subtitle}>
          导入角色卡、世界书与预设，选择聊天并发送纯文本消息；流式正文来自浏览器 Worker。
        </p>
      </header>

      <div className={styles.layout}>
        <aside className={styles.sidebar}>
          <section className={styles.card}>
            <h2 className={styles.cardTitle}>Provider</h2>
            <div className={styles.field}>
              <label htmlFor="provider-profile">Provider 档案</label>
              <div className={styles.fieldRow}>
                <select
                  {...testId('provider-profile')}
                  value={profileId}
                  onChange={handleProfileChange}
                >
                  {profiles.length === 0 && <option value="">（无档案）</option>}
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {profile.name}
                    </option>
                  ))}
                </select>
                <button
                  {...testId('new-provider')}
                  type="button"
                  className={styles.smallButton}
                  onClick={handleNewProfile}
                >
                  新建
                </button>
                <button
                  {...testId('delete-provider')}
                  type="button"
                  className={styles.smallButton}
                  disabled={profiles.length <= 1 || profileId === ''}
                  onClick={handleDeleteProfile}
                >
                  删除
                </button>
              </div>
            </div>
            <div className={styles.field}>
              <label htmlFor="provider-name">档案名称</label>
              <input
                {...testId('provider-name')}
                type="text"
                autoComplete="off"
                value={profileName}
                onChange={(event) => {
                  setProfileName(event.target.value)
                }}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="provider-base-url">Base URL</label>
              <input
                {...testId('provider-base-url')}
                type="text"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                value={form.baseUrl}
                onChange={(event) => {
                  updateFormField('baseUrl', event.target.value)
                }}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="provider-model">模型</label>
              <input
                {...testId('provider-model')}
                type="text"
                autoComplete="off"
                spellCheck={false}
                value={form.model}
                onChange={(event) => {
                  updateFormField('model', event.target.value)
                }}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="provider-key">API Key</label>
              <input
                {...testId('provider-key')}
                type="password"
                autoComplete="off"
                value={form.apiKey}
                onChange={(event) => {
                  updateFormField('apiKey', event.target.value)
                }}
              />
            </div>
            <div className={styles.grid2}>
              <div className={styles.field}>
                <label htmlFor="provider-temperature">温度</label>
                <input
                  {...testId('provider-temperature')}
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={form.temperature}
                  onChange={(event) => {
                    updateFormField('temperature', event.target.value)
                  }}
                />
              </div>
              <div className={styles.field}>
                <label htmlFor="provider-max-tokens">最大 Token</label>
                <input
                  {...testId('provider-max-tokens')}
                  type="text"
                  inputMode="numeric"
                  autoComplete="off"
                  value={form.maxTokens}
                  onChange={(event) => {
                    updateFormField('maxTokens', event.target.value)
                  }}
                />
              </div>
            </div>
            <div className={styles.actions}>
              <button
                {...testId('save-provider')}
                type="button"
                className={styles.primary}
                onClick={handleSaveProvider}
              >
                保存配置
              </button>
            </div>
            {providerNotice !== '' && (
              <p className={styles.notice} aria-live="polite">
                {providerNotice}
              </p>
            )}
          </section>

          <section className={styles.card}>
            <h2 className={styles.cardTitle}>素材</h2>

            <div className={styles.field}>
              <label htmlFor="character-file">角色卡文件</label>
              <input
                {...testId('character-file')}
                type="file"
                accept=".json,.png,application/json,image/png"
                onChange={handleCharacterImport}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="character-select">角色</label>
              <div className={styles.fieldRow}>
                <select
                  {...testId('character-select')}
                  value={character}
                  onChange={handleCharacterChange}
                  disabled={status === 'running'}
                >
                  {characters.length === 0 && <option value="">（无角色卡）</option>}
                  {characters.map((entry) => (
                    <option key={entry.name} value={entry.name}>
                      {entry.name}
                    </option>
                  ))}
                </select>
                <button
                  {...testId('export-character')}
                  type="button"
                  className={styles.smallButton}
                  disabled={character === ''}
                  onClick={handleExportCharacter}
                >
                  导出
                </button>
              </div>
            </div>

            {runnableScripts.length > 0 && (
              <div className={styles.field}>
                <label htmlFor="script-select">卡脚本</label>
                <div className={styles.fieldRow}>
                  <select
                    {...testId('script-select')}
                    value={scriptId}
                    onChange={(event) => {
                      setScriptId(event.target.value)
                    }}
                  >
                    {runnableScripts.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name}
                      </option>
                    ))}
                  </select>
                  <button
                    {...testId('run-script')}
                    type="button"
                    className={styles.smallButton}
                    disabled={selectedScript === null || !selectedScript.enabled}
                    onClick={() => {
                      setScriptOpen(true)
                    }}
                  >
                    运行
                  </button>
                </div>
              </div>
            )}

            <div className={styles.field}>
              <label htmlFor="world-file">世界书文件</label>
              <input
                {...testId('world-file')}
                type="file"
                accept=".json,application/json"
                onChange={handleWorldImport}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="world-select">世界书</label>
              <div className={styles.fieldRow}>
                <select
                  {...testId('world-select')}
                  value={world}
                  onChange={(event) => {
                    const value = event.target.value
                    setWorld(value)
                    void loadAsset('world', value)
                  }}
                >
                  <option value="">（不使用世界书）</option>
                  {worlds.map((entry) => (
                    <option key={entry.name} value={entry.name}>
                      {entry.name}
                    </option>
                  ))}
                </select>
                <button
                  {...testId('export-world')}
                  type="button"
                  className={styles.smallButton}
                  disabled={world === ''}
                  onClick={handleExportWorld}
                >
                  导出
                </button>
              </div>
            </div>

            <div className={styles.field}>
              <label htmlFor="preset-file">预设文件</label>
              <input
                {...testId('preset-file')}
                type="file"
                accept=".json,application/json"
                onChange={handlePresetImport}
              />
            </div>
            <div className={styles.field}>
              <label htmlFor="preset-select">预设</label>
              <div className={styles.fieldRow}>
                <select
                  {...testId('preset-select')}
                  value={preset}
                  onChange={(event) => {
                    const value = event.target.value
                    setPreset(value)
                    void loadAsset('preset', value)
                  }}
                >
                  {presets.length === 0 && (
                    <option value={DEFAULT_PRESET_NAME}>{DEFAULT_PRESET_NAME}</option>
                  )}
                  {presets.map((entry) => (
                    <option key={entry.name} value={entry.name}>
                      {entry.name}
                    </option>
                  ))}
                </select>
                <button
                  {...testId('export-preset')}
                  type="button"
                  className={styles.smallButton}
                  disabled={preset === ''}
                  onClick={handleExportPreset}
                >
                  导出
                </button>
              </div>
            </div>

            <div className={styles.field}>
              <label htmlFor="asset-editor">资产 JSON（{assetKind}）</label>
              <textarea
                {...testId('asset-editor')}
                className={styles.assetEditor}
                rows={10}
                spellCheck={false}
                value={assetEditor}
                onChange={(event) => {
                  setAssetEditor(event.target.value)
                }}
              />
            </div>
            <div className={styles.actions}>
              <button
                {...testId('save-asset')}
                type="button"
                className={styles.primary}
                disabled={
                  (assetKind === 'character' && character === '') ||
                  (assetKind === 'world' && world === '') ||
                  (assetKind === 'preset' && preset === '')
                }
                onClick={handleSaveAsset}
              >
                保存资产
              </button>
            </div>
            <div className={styles.actions}>
              <button
                {...testId('export-backup')}
                type="button"
                className={styles.smallButton}
                onClick={handleExportBackup}
              >
                导出整库 ZIP
              </button>
              <label className={styles.smallButton} htmlFor="import-backup">
                导入整库 ZIP
                <input
                  {...testId('import-backup')}
                  id="import-backup"
                  type="file"
                  accept=".zip,application/zip"
                  className={styles.hiddenInput}
                  onChange={handleImportBackup}
                />
              </label>
            </div>
            {backupNotice !== '' && (
              <p className={styles.notice} aria-live="polite">
                {backupNotice}
              </p>
            )}
          </section>

          <section className={styles.card}>
            <div className={styles.rowBetween}>
              <h2 className={styles.cardTitle}>聊天</h2>
              <button
                {...testId('create-chat')}
                type="button"
                className={styles.smallButton}
                disabled={character === '' || status === 'running'}
                onClick={handleCreateChat}
              >
                新建聊天
              </button>
            </div>
            <ul {...testId('chat-list')} className={styles.chatList}>
              {chats.length === 0 && <li className={styles.notice}>该角色还没有聊天记录。</li>}
              {chats.map((chat) => (
                <li key={chat.chatId}>
                  <button
                    type="button"
                    data-chat-id={chat.chatId}
                    className={
                      activeChat !== null && activeChat.chatId === chat.chatId
                        ? styles.chatActive
                        : styles.chatButton
                    }
                    disabled={status === 'running'}
                    onClick={() => {
                      openChat(chat)
                    }}
                  >
                    <span className={styles.chatId}>{chat.chatId}</span>
                    <span className={styles.chatCount}>{chat.messages.length} 条</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        </aside>

        <section className={styles.chatPanel}>
          <div className={styles.rowBetween}>
            <div className={styles.chatHeading}>
              <h2 className={styles.cardTitle}>对话</h2>
              <span className={styles.caption}>
                {activeChat === null ? '未选择聊天' : activeChat.chatId}
              </span>
            </div>
            <span
              {...testId('chat-status')}
              data-status={status}
              className={styles.status}
              role="status"
              aria-live="polite"
            >
              {status}
            </span>
          </div>

          <p {...testId('workspace-error')} className={styles.error} role="alert">
            {error}
          </p>

          {compactNotice !== '' && (
            <p
              {...testId('compact-result')}
              className={styles.notice}
              role="status"
              aria-live="polite"
            >
              {compactNotice}
            </p>
          )}

          <div ref={logRef} className={styles.log}>
            <ul className={styles.messages}>
              {messages.map((message, messageIndex) => {
                const role = isUserMessage(message) ? 'user' : 'assistant'
                const isLastAssistant = role === 'assistant' && messageIndex === lastAssistantIndex
                return (
                  <li
                    key={`${String(message.index)}-${message.sendDate}`}
                    data-testid="message"
                    data-role={role}
                    data-swipes={role === 'assistant' ? message.swipes.length : undefined}
                    data-swipe-index={role === 'assistant' ? message.swipeId : undefined}
                    className={`${styles.message} ${role === 'user' ? styles.messageUser : styles.messageAssistant}`}
                  >
                    <span className={styles.messageName}>
                      {message.name === '' ? role : message.name}
                    </span>
                    <p className={styles.messageText}>{message.text}</p>
                    {role === 'assistant' && (isLastAssistant || message.swipes.length > 1) && (
                      <div className={styles.messageActions}>
                        {isLastAssistant && (
                          <button
                            type="button"
                            className={styles.messageButton}
                            data-testid="regenerate-message"
                            disabled={status === 'running'}
                            onClick={() => {
                              startAssistantAction('regenerate')
                            }}
                          >
                            重新生成
                          </button>
                        )}
                        {message.swipes.length > 1 && (
                          <>
                            <button
                              type="button"
                              className={styles.messageButton}
                              data-testid="swipe-prev"
                              disabled={status === 'running' || message.swipeId <= 0}
                              onClick={() => {
                                handleSwipe(message, -1)
                              }}
                            >
                              ‹
                            </button>
                            <span className={styles.swipeIndex}>
                              {message.swipeId + 1}/{message.swipes.length}
                            </span>
                            <button
                              type="button"
                              className={styles.messageButton}
                              data-testid="swipe-next"
                              disabled={
                                status === 'running' ||
                                message.swipeId >= message.swipes.length - 1
                              }
                              onClick={() => {
                                handleSwipe(message, 1)
                              }}
                            >
                              ›
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </li>
                )
              })}
              {optimisticUser !== null && (
                <li
                  data-testid="message"
                  data-role="user"
                  className={`${styles.message} ${styles.messageUser}`}
                >
                  <span className={styles.messageName}>{userName === '' ? 'user' : userName}</span>
                  <p className={styles.messageText}>{optimisticUser}</p>
                </li>
              )}
            </ul>
            {streaming && (
              <div
                data-role="assistant"
                className={`${styles.message} ${styles.messageAssistant} ${styles.streaming}`}
              >
                <span className={styles.messageName}>assistant</span>
                <p {...testId('streaming-text')} className={styles.messageText}>
                  {streamingText}
                </p>
              </div>
            )}
            {messages.length === 0 && optimisticUser === null && !streaming && (
              <p className={styles.notice}>
                {activeChat === null ? '先导入角色卡并新建聊天。' : '还没有消息。'}
              </p>
            )}
          </div>

          <form className={styles.composer} onSubmit={handleSend}>
            <textarea
              {...testId('chat-input')}
              rows={3}
              placeholder="输入消息…"
              value={input}
              onChange={(event) => {
                setInput(event.target.value)
              }}
            />
            <div className={styles.actions}>
              <button
                {...testId('send-message')}
                type="submit"
                className={styles.primary}
                disabled={status === 'running' || activeChat === null}
              >
                发送
              </button>
              <button
                {...testId('abort-chat')}
                type="button"
                disabled={status !== 'running'}
                onClick={handleAbort}
              >
                中止
              </button>
              <button
                {...testId('continue-message')}
                type="button"
                disabled={activeChat === null || status === 'running'}
                onClick={() => {
                  startAssistantAction('continue')
                }}
              >
                续写
              </button>
              <button
                {...testId('impersonate')}
                type="button"
                disabled={activeChat === null || status === 'running'}
                onClick={() => {
                  startAssistantAction('impersonate')
                }}
              >
                扮演
              </button>
              <button
                {...testId('compact-chat')}
                type="button"
                disabled={activeChat === null || status === 'running'}
                onClick={handleCompact}
              >
                压缩
              </button>
            </div>
          </form>
        </section>
      </div>
      {scriptOpen && selectedScript !== null && character !== '' && (
        <ScriptSandbox
          character={character}
          card={cardJson}
          chat={activeChat}
          script={selectedScript}
          provider={toAgentProvider(form)}
          userName={userName}
          onClose={() => {
            setScriptOpen(false)
          }}
        />
      )}
    </main>
  )
}
