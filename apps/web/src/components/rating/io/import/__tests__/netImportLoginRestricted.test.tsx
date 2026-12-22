import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { VersionEnum } from '@gekichumai/dxdata'
import { getSongCatalog } from '@gekichumai/maimai-domain'
import { fetchEventSource } from '@microsoft/fetch-event-source'
import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vite-plus/test'
import { attachAnalyticsClient, resetAnalyticsForTests, type AnalyticsClient } from '@/lib/analytics'
import { LocalScoreRepository } from '@/models/scores/LocalScoreRepository'
import { importFromNETRecords } from '../importFromNETRecords'
import { netImportProgress } from '../netImportProgressStore'

vi.mock('@microsoft/fetch-event-source', () => ({ fetchEventSource: vi.fn() }))

const catalog = getSongCatalog(catalogSnapshot, VersionEnum.PRiSMPLUS)

// What the backend's SSE route sends when the international SEGA ID login says the ID is "subject to login
// restrictions" (apps/backend/src/lib/functions/client.ts, isIntlLoginRestriction)
const LOCKOUT_EVENT = {
  code: 'LOGIN_RESTRICTED',
  error: 'The entered SEGA ID is currently subject to login restrictions. Please log in again after a while.',
}

afterEach(() => {
  netImportProgress.update(null)
  resetAnalyticsForTests()
})

/** PostHog stand-in: the analytics module's real queue and properties, only the SDK faked */
const fakePostHog = () => {
  const capture = vi.fn()
  attachAnalyticsClient({
    capture,
    get_property: () => undefined,
    identify: vi.fn(),
    register: vi.fn(),
    reset: vi.fn(),
  } as unknown as AnalyticsClient)
  return capture
}

describe('a maimai NET import refused by SEGA’s login restriction', () => {
  it('tells the player to wait instead of checking the password, and reports login_restricted', async () => {
    const capture = fakePostHog()
    vi.mocked(fetchEventSource).mockImplementationOnce(async (_url, options) => {
      await options.onopen?.(new Response(null, { status: 200 }))
      options.onmessage?.({ id: '', event: 'error', data: JSON.stringify(LOCKOUT_EVENT) })
    })

    await importFromNETRecords(catalog, new LocalScoreRepository(null), 'merge', undefined, {
      region: 'intl',
      username: 'synthetic',
      password: 'synthetic',
    })

    const snapshot = netImportProgress.getSnapshot()
    expect(snapshot?.status).toBe('error')
    render(<>{snapshot?.message}</>)
    expect(screen.getByText('SEGA is temporarily restricting sign-in for this SEGA ID.')).toBeTruthy()
    expect(screen.getByText(/Wait a while before importing again/)).toBeTruthy()
    expect(document.body.textContent).not.toContain('Check your SEGA ID and password')
    expect(capture).toHaveBeenCalledWith(
      'rating_import_failed',
      expect.objectContaining({ source: 'maimai_net', error_code: 'login_restricted' }),
    )
  })
})