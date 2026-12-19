import type { PlateKind } from '@gekichumai/maimai-domain'
import type { PlainMessage } from '@/i18n/message'
import { m } from '@/paraglide/messages'

export const PLATE_CONDITION_SHORT = {
  kiwami: m.plates_conditionShort_kiwami,
  sho: m.plates_conditionShort_sho,
  shin: m.plates_conditionShort_shin,
  maimai: m.plates_conditionShort_maimai,
  hasha: m.plates_conditionShort_hasha,
} satisfies Record<PlateKind, PlainMessage>