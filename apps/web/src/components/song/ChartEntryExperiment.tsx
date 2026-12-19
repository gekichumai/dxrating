import { type PropsWithChildren, useEffect, useRef, useState } from 'react'
import { captureAnalyticsEvent } from '@/lib/analytics'
import { browserStorage } from '@/utils/persisted'

const KEY = 'chart-entry-experiment:v1'

/** Only enroll browsers that can keep their assignment between visits. */
function assignVariant(): 'entry' | 'control' | null {
  const storage = browserStorage('local')
  if (!storage) return null
  try {
    const stored = storage.getItem(KEY)
    if (stored === 'entry' || stored === 'control') return stored
    const variant = Math.random() < 0.5 ? 'control' : 'entry'
    storage.setItem(KEY, variant)
    return variant
  } catch {
    return null
  }
}

/** One exposure per eligible chart view, even when Strict Mode replays the mount effect. */
export function ChartEntryExperiment({ eligible, children }: PropsWithChildren<{ eligible: boolean }>) {
  const exposed = useRef(false)
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    if (!eligible || exposed.current) return
    exposed.current = true
    const variant = assignVariant()
    if (variant) captureAnalyticsEvent('chart_entry_exposed', { variant })
    setVisible(variant !== 'control')
  }, [eligible])
  return visible ? children : null
}