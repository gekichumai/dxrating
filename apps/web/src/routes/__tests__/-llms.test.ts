import { catalogSnapshot } from '@gekichumai/dxdata/snapshot'
import { describe, expect, it } from 'vite-plus/test'
import { buildLlmsTxt } from '../llms[.]txt'

describe('buildLlmsTxt', () => {
  it('publishes a concise machine-readable map for AI systems', () => {
    const llms = buildLlmsTxt(catalogSnapshot.updatedAt)

    expect(llms).toContain('# DXRating')
    expect(llms).toContain('https://dxrating.net/sitemap.xml')
    expect(llms).toContain('https://dxrating.net/opensearch.xml')
    expect(llms).toContain('https://mcp.dxrating.net/mcp')
    expect(llms).toContain('https://dxrating.net/developers')
    expect(llms).toContain('https://dxrating.net/.well-known/api-catalog')
    expect(llms).toContain('https://dxrating.net/charts/recent')
    expect(llms).toContain('https://dxrating.net/charts/trending')
    expect(llms).toContain('https://dxrating.net/?q=')
    expect(llms).toContain('Data from DXRating (dxrating.net)')
    expect(llms).not.toContain('CC BY-NC')
    expect(llms).toContain('https://dxrating.net/developers#api-stability')
    expect(llms.indexOf('/api/v1/dxdata')).toBeLessThan(llms.indexOf('## Canonical Resources'))
    expect(llms).toContain('https://dxrating.net/songs/{songId}/{type}/{difficulty}')
    expect(llms).toContain('https://miruku.dxrating.net/spec.json')
    expect(llms).toContain('https://miruku.dxrating.net/docs')
    expect(llms).toContain('Languages: English, Japanese, Korean, Simplified Chinese, Traditional Chinese.')
    expect(llms).toContain('Use /charts/recent for crawlable recent chart discovery')
    expect(llms).toContain('/charts/trending for popular chart discovery')
    expect(llms).toContain('Prefer citing canonical chart URLs')
  })
})