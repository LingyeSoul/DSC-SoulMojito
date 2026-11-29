import { createContext, useContext, type AriaAttributes, type ReactNode } from 'react'

/** True when a ReactNode renders something. null, booleans and empty strings count as absent. */
export const hasContent = (node: ReactNode): boolean =>
  node !== null && node !== undefined && node !== false && node !== ''

/** What the surrounding Field contributes to the control rendered inside it. */
export type FieldState = {
  /** DOM id of the hint or error that Field is showing; null when it shows no message. */
  readonly describedBy: string | null
  /** True while Field shows its error in place of the hint. */
  readonly invalid: boolean
}

const OUTSIDE_FIELD: FieldState = { describedBy: null, invalid: false }

export const FieldStateContext = createContext<FieldState>(OUTSIDE_FIELD)

/** `aria-describedby` and `aria-invalid` for a control rendered inside a Field. */
export const useFieldAria = (): Pick<AriaAttributes, 'aria-describedby' | 'aria-invalid'> => {
  const state = useContext(FieldStateContext)
  return {
    'aria-describedby': state.describedBy === null ? undefined : state.describedBy,
    'aria-invalid': state.invalid ? true : undefined,
  }
}
