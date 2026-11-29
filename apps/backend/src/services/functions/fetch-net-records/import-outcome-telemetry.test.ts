import { afterEach, describe, expect, it, vi } from 'vitest'
import { recordPlaylogDetails } from './telemetry'

// What the Sentry SDK receives (the SDK is faked, not our wrapper): the playlog details of an import
// (gekichumai/dxrating-ios#245)
const { count, warn, addBreadcrumb } = vi.hoisted(() => ({ count: vi.fn(), warn: vi.fn(), addBreadcrumb: vi.fn() }))
vi.mock('@sentry/node', async (original) => {
  const actual = await original<typeof import('@sentry/node')>()
  return { ...actual, addBreadcrumb, metrics: { ...actual.metrics, count }, logger: { ...actual.logger, warn } }
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('playlog detail telemetry', () => {
  it('counts playlog detail pages by result and why the fetching stopped', () => {
    recordPlaylogDetails('intl', 'api', { wanted: 10, requested: 6, attached: 4, unreadable: 1, stoppedBy: 'failure' })
    expect(count).toHaveBeenCalledWith('net_fetch.playlog_details', 1, {
      attributes: { region: 'intl', route: 'api', stopped_by: 'failure' },
    })
    const pages = count.mock.calls.filter(([name]) => name === 'net_fetch.playlog_detail_pages')
    expect(pages).toEqual([
      ['net_fetch.playlog_detail_pages', 4, { attributes: { region: 'intl', route: 'api', result: 'attached' } }],
      ['net_fetch.playlog_detail_pages', 1, { attributes: { region: 'intl', route: 'api', result: 'unreadable' } }],
      ['net_fetch.playlog_detail_pages', 5, { attributes: { region: 'intl', route: 'api', result: 'not_attached' } }],
    ])
    expect(addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Fetched playlog details',
        data: expect.objectContaining({ wanted: 10, attached: 4, notAttached: 5, stoppedBy: 'failure' }),
      }),
    )
  })
})