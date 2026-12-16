import { DEFAULT_LOCALE, type SupportedLocale, localizePath } from '@/setup/locale'
import { practiceSchema, type PracticeTarget } from './model'

const PREFIX = 'practice=v1/'

// A fragment travels with the link without putting the list in HTTP requests. Only publish chart IDs and objectives.
// /me/recommend stays on the web even for visitors whose installed iOS app handles /rating links.
export function practiceLink(
  origin: string,
  goals: readonly PracticeTarget[],
  locale: SupportedLocale = DEFAULT_LOCALE,
): string {
  const base = /^https?:\/\//i.test(origin) ? origin : 'https://dxrating.net'
  const url = new URL(localizePath('/me/recommend', locale), base)
  url.hash = PREFIX + goals.map(({ sheetId, target }) => sheetId + '~' + target).join(',')
  return url.href
}

export function readPracticeLink(fragment: string): PracticeTarget[] | null {
  const hash = fragment.replace(/^#/, '')
  if (!hash.startsWith('practice=')) return null
  if (!hash.startsWith(PREFIX) || hash.length > 160) return []
  const rows = hash
    .slice(PREFIX.length)
    .split(',')
    .map((pair) => {
      const [sheetId, rate, ...rest] = pair.split('~')
      if (rest.length || !rate) return null
      // The schema validates both numeric rank boundaries and the small set of plate conditions.
      const target = String(Number(rate)) === rate ? Number(rate) : rate
      return { sheetId, target, baseline: null }
    })
  const parsed = practiceSchema.safeParse(rows)
  return parsed.success ? parsed.data.map(({ sheetId, target }) => ({ sheetId, target })) : []
}