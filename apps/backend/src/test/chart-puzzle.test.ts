import { describe, expect, it } from 'vite-plus/test'
import { app } from '../app'

describe('chart-puzzle HTTP routes (default flag OFF)', () => {
  it('returns 404 with Cache-Control: no-store for today and guess when CHART_PUZZLE_ENABLED is off', async () => {
    const todayRes = await app.request('/api/v1/chart-puzzle/today')
    expect(todayRes.status).toBe(404)
    expect(todayRes.headers.get('cache-control')).toBe('no-store')

    const guessRes = await app.request('/api/v1/chart-puzzle/guess', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ number: 1, songId: 'dsng_synth00001', attempt: 1 }),
    })
    expect(guessRes.status).toBe(404)
    expect(guessRes.headers.get('cache-control')).toBe('no-store')
  })

  it('returns 404 with no-store and credential-free CORS (*) for the image route when disabled', async () => {
    const res = await app.request('/api/v1/chart-puzzle/image/1/core/dark', {
      headers: { Origin: 'https://dxrating.net' },
    })
    expect(res.status).toBe(404)
    expect(res.headers.get('cache-control')).toBe('no-store')
    expect(res.headers.get('access-control-allow-origin')).toBe('*')
    expect(res.headers.get('access-control-allow-credentials')).toBeNull()
  })
})