import { PLATE_CONDITION_SHORT } from '@/components/plates/plateConditionShort'
import type { SupportedLocale } from '@/setup/locale'
import type { PracticeObjective } from './model'

export function targetLabel(target: PracticeObjective, locale: SupportedLocale) {
  return typeof target === 'number' ? `${target}%` : PLATE_CONDITION_SHORT[target]({}, { locale })
}