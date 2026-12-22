import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { recordPlayerProfile, recordPlaylogDetails } from './telemetry'

// What the Sentry SDK receives (the SDK is faked, not our wrapper): the player profile and the playlog details of an
// import (gekichumai/dxrating-ios#245)
const { count, warn, addBreadcrumb } = vi.hoisted(() => ({ count: vi.fn(), warn: vi.fn(), addBreadcrumb: vi.fn() }))
vi.mock('@sentry/node', async (original) => {
  const actual = await original<typeof import('@sentry/node')>()
  return { ...actual, addBreadcrumb, metrics: { ...actual.metrics, count }, logger: { ...actual.logger, warn } }
})

afterEach(() => {
  vi.clearAllMocks()
})

describe('player profile and playlog detail telemetry', () => {
  it('counts each picture the profile page showed by outcome, and warns about the ones the index cannot resolve', () => {
    recordPlayerProfile('jp', 'api', {
      page: 'read',
      name: true,
      title: true,
      icon: 'no-candidate',
      plate: 'not-seen',
      index: 'SDEZ 1.70.00',
    })
    expect(count).toHaveBeenCalledWith('net_profile.page', 1, {
      attributes: { region: 'jp', route: 'api', page: 'read' },
    })
    expect(count).toHaveBeenCalledWith('net_profile.asset', 1, {
      attributes: { region: 'jp', route: 'api', kind: 'icon', outcome: 'no-candidate' },
    })
    expect(count.mock.calls.filter(([name]) => name === 'net_profile.asset')).toHaveLength(1)
    expect(warn).toHaveBeenCalledWith('maimai NET picture not in the asset index: run net-assets:backfill', {
      region: 'jp',
      kind: 'icon',
      outcome: 'no-candidate',
      index: 'SDEZ 1.70.00',
    })
    expect(addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'net-profile', data: expect.objectContaining({ icon: 'no-candidate' }) }),
    )

    vi.clearAllMocks()
    recordPlayerProfile('intl', 'server_import', {
      page: 'read',
      name: true,
      title: false,
      icon: 'cached',
      plate: 'not-seen',
      index: 'SDEZ 1.70.00',
    })
    expect(warn).not.toHaveBeenCalled()
  })

  it('counts playlog detail pages by result and why the fetching stopped', () => {
    recordPlaylogDetails('intl', 'api', {
      wanted: 10,
      requested: 6,
      attached: 3,
      unreadable: 1,
      noNotes: 1,
      stoppedBy: 'failure',
    })
    expect(count).toHaveBeenCalledWith('net_fetch.playlog_details', 1, {
      attributes: { region: 'intl', route: 'api', stopped_by: 'failure' },
    })
    const pages = count.mock.calls.filter(([name]) => name === 'net_fetch.playlog_detail_pages')
    expect(pages).toEqual([
      ['net_fetch.playlog_detail_pages', 3, { attributes: { region: 'intl', route: 'api', result: 'attached' } }],
      ['net_fetch.playlog_detail_pages', 1, { attributes: { region: 'intl', route: 'api', result: 'unreadable' } }],
      ['net_fetch.playlog_detail_pages', 1, { attributes: { region: 'intl', route: 'api', result: 'no_notes' } }],
      ['net_fetch.playlog_detail_pages', 5, { attributes: { region: 'intl', route: 'api', result: 'not_attached' } }],
    ])
    expect(addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({
        message: 'Fetched playlog details',
        data: expect.objectContaining({ wanted: 10, attached: 3, noNotes: 1, notAttached: 5, stoppedBy: 'failure' }),
      }),
    )
  })

  it('reads an outcome without a no-notes count as none', () => {
    recordPlaylogDetails('jp', 'api', { wanted: 2, requested: 2, attached: 2, unreadable: 0 })
    const pages = count.mock.calls.filter(([name]) => name === 'net_fetch.playlog_detail_pages')
    expect(pages).toEqual([
      ['net_fetch.playlog_detail_pages', 2, { attributes: { region: 'jp', route: 'api', result: 'attached' } }],
    ])
  })
})