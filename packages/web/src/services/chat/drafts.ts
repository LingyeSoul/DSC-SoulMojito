import { create } from 'zustand'
import { logWarn } from '../log.js'

const DRAFT_KEY_PREFIX = 'soulmojito:draft:'
const NEW_CHAT_DRAFT_KEY = 'new'

/** Unsent text per chat, restored from local storage; null is the draft of a chat that does not exist yet. */
const readDrafts = (): Map<string | null, string> => {
  const drafts = new Map<string | null, string>()
  if (typeof localStorage === 'undefined') {
    return drafts
  }
  try {
    for (let index = 0; index < localStorage.length; index += 1) {
      const key = localStorage.key(index)
      if (key === null || !key.startsWith(DRAFT_KEY_PREFIX)) {
        continue
      }
      const raw = key.slice(DRAFT_KEY_PREFIX.length)
      let sessionId: string | null
      try {
        sessionId = raw === NEW_CHAT_DRAFT_KEY ? null : decodeURIComponent(raw)
      } catch {
        continue
      }
      const value = localStorage.getItem(key)
      if (value !== null && value !== '') {
        drafts.set(sessionId, value)
      }
    }
  } catch (error) {
    logWarn('drafts.read_failed', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
  return drafts
}

const persistDraft = (sessionId: string | null, text: string): void => {
  if (typeof localStorage === 'undefined') {
    return
  }
  try {
    const key = `${DRAFT_KEY_PREFIX}${sessionId === null ? NEW_CHAT_DRAFT_KEY : encodeURIComponent(sessionId)}`
    if (text === '') {
      localStorage.removeItem(key)
    } else {
      localStorage.setItem(key, text)
    }
  } catch (error) {
    logWarn('drafts.write_failed', {
      error: error instanceof Error ? error.message : String(error),
    })
  }
}

export const useDrafts = create<{ drafts: Map<string | null, string> }>(() => ({ drafts: readDrafts() }))

export const getDraft = (sessionId: string | null): string =>
  useDrafts.getState().drafts.get(sessionId) ?? ''

export const setDraftText = (sessionId: string | null, text: string): void => {
  useDrafts.setState((state) => {
    const drafts = new Map(state.drafts)
    if (text === '') {
      drafts.delete(sessionId)
    } else {
      drafts.set(sessionId, text)
    }
    return { drafts }
  })
  persistDraft(sessionId, text)
}

export const useDraft = (sessionId: string | null): string =>
  useDrafts((state) => state.drafts.get(sessionId) ?? '')

/** Puts text back into an empty box only: a message typed since the attempt is never overwritten. */
export const restoreDraftText = (sessionId: string | null, text: string): void => {
  let restored = false
  useDrafts.setState((state) => {
    if ((state.drafts.get(sessionId) ?? '') !== '') {
      return state
    }
    restored = true
    const drafts = new Map(state.drafts)
    drafts.set(sessionId, text)
    return { drafts }
  })
  if (restored) {
    persistDraft(sessionId, text)
  }
}

/** The group member the composer asked to answer, by chat; null means the runtime chooses. */
export const useSpeakers = create<{ speakers: Map<string | null, string> }>(() => ({
  speakers: new Map(),
}))

export const getSpeaker = (sessionId: string | null): string =>
  useSpeakers.getState().speakers.get(sessionId) ?? ''

export const setSpeaker = (sessionId: string | null, member: string): void => {
  useSpeakers.setState((state) => {
    const speakers = new Map(state.speakers)
    if (member === '') {
      speakers.delete(sessionId)
    } else {
      speakers.set(sessionId, member)
    }
    return { speakers }
  })
}

export const useSpeaker = (sessionId: string | null): string =>
  useSpeakers((state) => state.speakers.get(sessionId) ?? '')

/** A closed chat starts again on Auto; the draft text itself is kept. */
export const clearSpeaker = (sessionId: string | null): void => {
  useSpeakers.setState((state) => {
    if (!state.speakers.has(sessionId)) {
      return state
    }
    const speakers = new Map(state.speakers)
    speakers.delete(sessionId)
    return { speakers }
  })
}
