import { createContext, useContext } from 'react'

/** Scrolls the open transcript to its end; markdown calls it when late content changes its height. */
export type ScrollToBottom = () => void

export const ScrollToBottomContext = createContext<ScrollToBottom>(() => undefined)

export const useScrollToBottom = (): ScrollToBottom => useContext(ScrollToBottomContext)
