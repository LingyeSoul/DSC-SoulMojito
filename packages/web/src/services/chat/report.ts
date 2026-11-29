import type { TranslationKey } from '../../i18n/index.js'
import { translate } from '../../i18n/index.js'
import { showToast } from '../../components/base/toastState.js'

/** The message of an error thrown by the page or reported by the runtime. */
export const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error)

/** Shows a failed action as an error toast naming the action and the cause. */
export const reportError = (action: TranslationKey, error: unknown): void => {
  showToast({
    key: 'errorWithMessage',
    params: { action: translate(action), message: errorMessage(error) },
    type: 'error',
  })
}

/** Reports data that could not be read; the toast names loading as the failed action. */
export const reportLoadError = (error: unknown): void => reportError('actionLoadWorkspace', error)
