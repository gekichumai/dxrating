import type { ReactElement } from 'react'
import { act, render, screen } from '@testing-library/react'
import { hydrateRoot } from 'react-dom/client'
import { renderToString } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { LocaleProvider } from '@/i18n/LocaleProvider'
import { RenderEnvironmentProvider } from '../renderEnvironment'
import { formatRelativeTime, RelativeTime, useMinuteNow, useTime } from '../useTime'

function TimeProbe() {
  return <span>{useTime('2026-07-18T03:20:00.000Z', 'short')}</span>
}

describe('useTime', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('formats relative time with the active locale', () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse('2026-07-18T03:40:00.000Z'))

    render(
      <LocaleProvider initialLocale="zh-Hans">
        <RenderEnvironmentProvider renderedAt={Date.parse('2026-07-18T03:40:00.000Z')}>
          <TimeProbe />
        </RenderEnvironmentProvider>
      </LocaleProvider>,
    )

    expect(screen.getByText('20分钟前')).toBeTruthy()
  })

  it('abbreviates units in the short form', () => {
    vi.useFakeTimers()
    vi.setSystemTime(Date.parse('2026-07-18T03:40:00.000Z'))

    render(
      <LocaleProvider initialLocale="en">
        <RenderEnvironmentProvider renderedAt={Date.parse('2026-07-18T03:40:00.000Z')}>
          <TimeProbe />
        </RenderEnvironmentProvider>
      </LocaleProvider>,
    )

    expect(screen.getByText('20 min. ago')).toBeTruthy()
  })
})

describe('useMinuteNow', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('renders at the render time, so a days-old cached page still hydrates, then follows the clock', () => {
    const renderedAt = Date.parse('2026-07-15T03:40:00.000Z')
    const now = Date.parse('2026-07-18T03:40:00.000Z')
    vi.useFakeTimers()
    vi.setSystemTime(now)
    const NowProbe = () => <span>{useMinuteNow()}</span>
    const page = (
      <RenderEnvironmentProvider renderedAt={renderedAt}>
        <NowProbe />
      </RenderEnvironmentProvider>
    )

    expect(renderToString(page)).toBe(`<span>${renderedAt}</span>`)
    render(page)
    expect(screen.getByText(String(now))).toBeTruthy()
  })
})
/** Runs `run` with the process in `timeZone`, the way a Worker renders in UTC and a browser hydrates in its own zone */
function inTimeZone<T>(timeZone: string, run: () => T): T {
  const previous = process.env.TZ
  process.env.TZ = timeZone
  try {
    return run()
  } finally {
    process.env.TZ = previous
  }
}

describe('relative time across a midnight in the browser zone', () => {
  const BuildLine = ({ time }: { time: string }) => (
    <span>
      <RelativeTime time={time} length="short" />
    </span>
  )
  const page = (time: string, renderedAt: number, Line: typeof BuildLine = BuildLine) => (
    <LocaleProvider initialLocale="en">
      <RenderEnvironmentProvider renderedAt={renderedAt}>
        <Line time={time} />
      </RenderEnvironmentProvider>
    </LocaleProvider>
  )

  function hydrateIn(zone: string, html: string, element: ReactElement, at: number) {
    const errors: unknown[] = []
    inTimeZone(zone, () => {
      // The browser's clock stays at the render time, so only the zone differs from the server
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(at)
      const container = document.createElement('div')
      container.innerHTML = html
      document.body.append(container)
      act(() => {
        hydrateRoot(container, element, { onRecoverableError: (error) => errors.push(error) })
      })
      container.remove()
    })
    return errors
  }

  afterEach(() => {
    vi.useRealTimers()
  })

  // gekichumai/meta#99: v1.7.213 was built at 20:05 JST (11:05Z). At 00:01 JST (15:01Z) the Worker, in UTC, rendered
  // the header's build line as "3 hr. ago", and a browser in Tokyo, which counted calendar days, hydrated "yesterday":
  // React #418 on every page until the next deploy. The other rows are the same day boundary in other zones and units.
  it.each([
    { zone: 'Asia/Tokyo', builtAt: '2026-12-05T11:05:00.000Z', renderedAt: '2026-12-05T15:01:00.000Z' },
    { zone: 'Asia/Shanghai', builtAt: '2026-12-05T13:30:00.000Z', renderedAt: '2026-12-05T18:00:00.000Z' },
    { zone: 'America/Los_Angeles', builtAt: '2026-12-05T06:00:00.000Z', renderedAt: '2026-12-05T09:00:00.000Z' },
    { zone: 'Asia/Tokyo', builtAt: '2026-11-28T10:00:00.000Z', renderedAt: '2026-12-05T15:30:00.000Z' },
    { zone: 'Asia/Tokyo', builtAt: '2026-11-30T14:00:00.000Z', renderedAt: '2026-12-05T15:30:00.000Z' },
  ])(
    'hydrates the UTC render unchanged in $zone (built $builtAt, rendered $renderedAt)',
    ({ zone, builtAt, renderedAt }) => {
      const at = Date.parse(renderedAt)
      const html = inTimeZone('UTC', () => renderToString(page(builtAt, at)))

      expect(hydrateIn(zone, html, page(builtAt, at), at)).toEqual([])
    },
  )

  it('renders the absolute time of the long form in UTC until mount, then in the browser zone', () => {
    const at = Date.parse('2026-12-05T15:01:00.000Z')
    const builtAt = '2026-12-05T11:05:00.000Z'
    const LongLine = ({ time }: { time: string }) => <span>{useTime(time)}</span>
    const html = inTimeZone('UTC', () => renderToString(page(builtAt, at, LongLine)))

    expect(html).toContain('12/5/2026, 11:05:00 AM UTC (3 hours ago)')
    expect(hydrateIn('Asia/Tokyo', html, page(builtAt, at, LongLine), at)).toEqual([])
  })
})

describe('formatRelativeTime', () => {
  const now = Date.parse('2026-12-05T15:01:00.000Z')
  const ago = (ms: number) => formatRelativeTime(now - ms, now, 'en', 'short')

  it('picks the unit from the elapsed time alone', () => {
    expect(ago(0)).toBe('now')
    expect(ago(59_000)).toBe('59 sec. ago')
    expect(ago(60_000)).toBe('1 min. ago')
    expect(ago(59 * 60_000)).toBe('59 min. ago')
    expect(ago(3 * 3_600_000 + 56 * 60_000)).toBe('3 hr. ago')
    expect(ago(23 * 3_600_000 + 59 * 60_000)).toBe('23 hr. ago')
    expect(ago(24 * 3_600_000)).toBe('yesterday')
    expect(ago(6 * 86_400_000)).toBe('6 days ago')
    expect(ago(7 * 86_400_000)).toBe('last wk.')
    expect(ago(29 * 86_400_000)).toBe('4 wk. ago')
    expect(ago(31 * 86_400_000)).toBe('last mo.')
    expect(ago(400 * 86_400_000)).toBe('last yr.')
  })

  it('reads the same in every time zone', () => {
    const times = [3, 9, 20, 30, 170, 200, 900].map((hours) => now - hours * 3_600_000)
    const read = (zone: string) => inTimeZone(zone, () => times.map((time) => formatRelativeTime(time, now, 'ja')))

    expect(read('Asia/Tokyo')).toEqual(read('UTC'))
    expect(read('Pacific/Kiritimati')).toEqual(read('UTC'))
    expect(read('Pacific/Pago_Pago')).toEqual(read('UTC'))
  })
})