import type { FC } from 'react'
import { apiClient } from '@/lib/orpc'
import { m } from '@/paraglide/messages'
import type { Locale } from '@/paraglide/runtime'
import { type UpstreamOAuthCallbackMessages, UpstreamOAuthCallbackView } from './UpstreamOAuthCallbackView'

const MESSAGES: UpstreamOAuthCallbackMessages = {
  title: (locale) => m.ratingCalculator_io_import_divingFish_oauthTitle({}, { locale }),
  connecting: (locale) => m.ratingCalculator_io_import_divingFish_callback_connecting({}, { locale }),
  successTitle: (locale) => m.ratingCalculator_io_import_divingFish_callback_successTitle({}, { locale }),
  redirecting: (locale) => m.ratingCalculator_io_import_divingFish_callback_redirecting({}, { locale }),
  successToast: (locale) => m.ratingCalculator_io_import_divingFish_callback_success({}, { locale }),
  back: (locale) => m.ratingCalculator_io_import_divingFish_callback_back({}, { locale }),
  errorMessage(code: string, locale: Locale) {
    switch (code) {
      case 'access_denied':
        return m.ratingCalculator_io_import_divingFish_callback_errors_accessDenied({}, { locale })
      case 'missing_params':
        return m.ratingCalculator_io_import_divingFish_callback_errors_missingParams({}, { locale })
      case 'session_mismatch':
        return m.ratingCalculator_io_import_divingFish_callback_errors_sessionMismatch({}, { locale })
      case 'not_signed_in':
        return m.ratingCalculator_io_import_divingFish_callback_errors_notSignedIn({}, { locale })
      case 'invalid_state':
        return m.ratingCalculator_io_import_divingFish_callback_errors_invalidState({}, { locale })
      case 'exchange_failed':
        return m.ratingCalculator_io_import_divingFish_callback_errors_exchangeFailed({}, { locale })
      default:
        return m.ratingCalculator_io_import_divingFish_callback_errors_unknown({ error: code }, { locale })
    }
  },
}

const completeDivingFish = (input: { code: string; state: string }) => apiClient.divingFish.complete(input)

export const DivingFishOauthCallback: FC = () => (
  <UpstreamOAuthCallbackView
    titleId="diving-fish-callback-title"
    toastId="diving-fish-connected"
    complete={completeDivingFish}
    messages={MESSAGES}
  />
)