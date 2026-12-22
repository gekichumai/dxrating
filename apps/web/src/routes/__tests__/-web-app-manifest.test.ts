import { existsSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vite-plus/test'
import { Route, buildWebAppManifest } from '../manifest[.]webmanifest'

const publicFile = (src: string) => path.join(import.meta.dirname, '../../../public', src)

describe('buildWebAppManifest', () => {
  it('is valid JSON with the fields an installable web app needs', () => {
    const manifest = JSON.parse(buildWebAppManifest())

    expect(manifest).toMatchObject({
      id: '/',
      name: 'DXRating',
      short_name: 'DXRating',
      start_url: '/rating?utm_source=pwa',
      scope: '/',
      display: 'standalone',
    })
    expect(manifest.theme_color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(manifest.background_color).toMatch(/^#[0-9a-f]{6}$/i)
  })

  it('lists any-purpose and maskable icons at 192 and 512 pixels', () => {
    const { icons } = JSON.parse(buildWebAppManifest()) as {
      icons: { src: string; sizes: string; type: string; purpose: string }[]
    }

    for (const purpose of ['any', 'maskable']) {
      expect(icons.filter((icon) => icon.purpose === purpose).map((icon) => icon.sizes)).toEqual(['192x192', '512x512'])
    }
    for (const icon of icons) expect(icon.type).toBe('image/png')
  })

  it('serves the maskable icons from this site', () => {
    const { icons } = JSON.parse(buildWebAppManifest()) as { icons: { src: string; purpose: string }[] }

    for (const icon of icons.filter(({ purpose }) => purpose === 'maskable')) {
      expect(icon.src).toMatch(/^\//)
      expect(existsSync(publicFile(icon.src))).toBe(true)
    }
  })

  it('answers with the manifest media type', async () => {
    const handlers = Route.options.server?.handlers as { GET: () => Promise<Response> }
    const response = await handlers.GET()

    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Type')).toBe('application/manifest+json; charset=utf-8')
    expect(JSON.parse(await response.text()).name).toBe('DXRating')
  })
})