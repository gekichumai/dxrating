import sharp from 'sharp'
import { describe, expect, it } from 'vite-plus/test'
import {
  CHART_EXCERPT_CORE_HEIGHT,
  CHART_EXCERPT_WIDE_HEIGHT,
  CHART_EXCERPT_WIDTH,
  createChartImageCache,
  renderChartExcerptPng,
  renderChartExcerptSvg,
} from './render'
import type { ChartPuzzleExcerpt } from './types'

const SYNTHETIC_EXCERPT: ChartPuzzleExcerpt = {
  resolution: 384,
  bars: [0, 384, 768, 1152, 1536],
  notes: [
    { t: 0, e: 0, k: 'tap', p: { on: 'button', key: 0 } },
    { t: 0, e: 0, k: 'tap', p: { on: 'button', key: 4 } },
    { t: 96, e: 288, k: 'hold', p: { on: 'button', key: 2 } },
    { t: 192, e: 192, k: 'star', p: { on: 'button', key: 1 }, x: true },
    { t: 288, e: 288, k: 'touch_tap', p: { on: 'touch', area: 'C', index: 0 } },
    { t: 336, e: 336, k: 'touch_tap', p: { on: 'touch', area: 'D', index: 0 } },
    { t: 384, e: 384, k: 'tap', p: { on: 'button', key: 7 }, b: true },
    { t: 576, e: 576, k: 'star', p: { on: 'button', key: 5 } },
    { t: 768, e: 960, k: 'touch_hold', p: { on: 'touch', area: 'A', index: 3 } },
    { t: 1152, e: 1152, k: 'tap', p: { on: 'button', key: 6 }, b: true, x: true },
  ],
  slides: [
    {
      l: [{ t: 192, w: 48, e: 480, s: 'straight', sk: 1, ek: 5 }],
    },
    {
      b: true,
      l: [{ t: 576, w: 48, e: 864, s: 'ring_right', sk: 5, ek: 2 }],
    },
    {
      l: [{ t: 960, w: 48, e: 1344, s: 'fan', sk: 0, ek: 4 }],
    },
  ],
}

/** Reads PNG chunk type codes (IHDR, PLTE, IDAT, tEXt, iTXt, eXIf, IEND...) */
function pngChunkTypes(buf: Buffer): string[] {
  const chunks: string[] = []
  let offset = 8 // skip 8-byte PNG signature
  while (offset + 12 <= buf.length) {
    const length = buf.readUInt32BE(offset)
    chunks.push(buf.subarray(offset + 4, offset + 8).toString('ascii'))
    offset += 12 + length
  }
  return chunks
}

describe('chart-puzzle renderer', () => {
  it('emits font-free SVG with vector digits, chords, center touch dot, slides, holds, breaks, EX rings, and no text tags', () => {
    const svg = renderChartExcerptSvg(SYNTHETIC_EXCERPT, 'wide', 'dark')
    expect(svg).not.toContain('<text')
    expect(svg).toContain(`width="${CHART_EXCERPT_WIDTH}"`)
    expect(svg).toContain(`height="${CHART_EXCERPT_WIDE_HEIGHT}"`)
    // Vector digit path for button 1
    expect(svg).toContain('M-5-7L0-11V11')
    // Hold pill rect
    expect(svg).toContain('rx="13"')
    // Break hexagon path
    expect(svg).toContain('M-15 0L-7.5-13H7.5L15 0L7.5 13H-7.5Z')
    // Chord connector bar (simultaneous taps at t=0)
    expect(svg).toContain('stroke="#cfc7e655"')
    // C-area touch diamond carries an inner dot of radius 4.5
    expect(svg).toContain('r="4.5"')
    // EX halo ring of radius 20
    expect(svg).toContain('r="20"')
    // Slide wait dashed path
    expect(svg).toContain('stroke-dasharray="3 9"')
  })

  it('does not render a ghost hold tail in system 2 when a hold ends exactly on the bar 2 boundary', () => {
    const boundaryExcerpt: ChartPuzzleExcerpt = {
      resolution: 384,
      bars: [0, 384, 768, 1152, 1536],
      notes: [
        // Ends exactly at bars[2] (768) -> belongs only to system 1 (cp0), NOT system 2 (cp1)
        { t: 576, e: 768, k: 'hold', p: { on: 'button', key: 2 } },
        // Tap right on bars[2] -> belongs to system 2 (cp1)
        { t: 768, e: 768, k: 'tap', p: { on: 'button', key: 5 } },
      ],
      slides: [],
    }
    const svg = renderChartExcerptSvg(boundaryExcerpt, 'wide', 'light')
    const system2Part = svg.split('clip-path="url(#cp1)"')[1] ?? ''
    expect(system2Part).not.toContain('rx="13"')
    expect(system2Part).toContain('r="13"')
  })

  it('clips both ring_right and ring_left wrapping slides to exact staff height so wrapped copies never overlap in time', () => {
    const wrapExcerpt: ChartPuzzleExcerpt = {
      resolution: 384,
      bars: [0, 384, 768, 1152, 1536],
      notes: [
        // Carry-in hold at t=0 + real tap at t=0 must NOT emit a chord bar
        { t: 0, e: 96, k: 'hold', p: { on: 'button', key: 3 }, ci: true },
        { t: 0, e: 0, k: 'tap', p: { on: 'button', key: 0 } },
      ],
      slides: [
        // Wraps across bottom edge (lane 6 -> lane 3, right/clockwise) entirely inside row 1
        { l: [{ t: 96, w: 0, e: 336, s: 'ring_right', sk: 5, ek: 2 }] },
        // Wraps across top edge (lane 2 -> lane 7, left/counter-clockwise) entirely inside row 1
        { l: [{ t: 384, w: 0, e: 672, s: 'ring_left', sk: 1, ek: 6 }] },
      ],
    }
    const svg = renderChartExcerptSvg(wrapExcerpt, 'core', 'light')
    // Exact staff-area clip [x=76, y=60, width=1092, height=480] separates ring wraps while outer clip keeps ±28px/±24px note margin
    expect(svg).toContain('<clipPath id="cp0r"><rect x="76" y="60" width="1092" height="480"/></clipPath>')
    expect(svg).toContain('<clipPath id="cp0"><rect x="52" y="32" width="1140" height="536"/></clipPath>')
    // Both wrapping rings are wrapped in the staff-height clip group and emit outgoing + incoming paths separated by 480px
    const ringGroups = svg.match(/<g clip-path="url\(#cp0r\)">.*?<\/g>/g) ?? []
    expect(ringGroups).toHaveLength(2)
    expect(ringGroups[0]).toContain('L')
    expect((ringGroups[0]!.match(/<path /g) ?? []).length).toBe(2)
    expect((ringGroups[1]!.match(/<path /g) ?? []).length).toBe(2)
    // Carry-in hold does not form a chord connector with the beat-0 tap
    expect(svg).not.toContain('stroke="#4a426255"')
  })

  it('rasterizes core (1200x600) and wide (1200x1160) PNGs in light and dark with zero metadata chunks', async () => {
    const coreLight = await renderChartExcerptPng(SYNTHETIC_EXCERPT, 'core', 'light')
    const coreDark = await renderChartExcerptPng(SYNTHETIC_EXCERPT, 'core', 'dark')
    const wideDark = await renderChartExcerptPng(SYNTHETIC_EXCERPT, 'wide', 'dark')

    // PNG magic signature
    expect(coreLight.png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')

    const coreMeta = await sharp(coreLight.png).metadata()
    expect(coreMeta.width).toBe(CHART_EXCERPT_WIDTH)
    expect(coreMeta.height).toBe(CHART_EXCERPT_CORE_HEIGHT)

    const wideMeta = await sharp(wideDark.png).metadata()
    expect(wideMeta.width).toBe(CHART_EXCERPT_WIDTH)
    expect(wideMeta.height).toBe(CHART_EXCERPT_WIDE_HEIGHT)

    expect(coreLight.etag).not.toBe(coreDark.etag)
    expect(coreLight.png.equals(coreDark.png)).toBe(false)

    // No EXIF / text metadata chunks that could leak answer info
    for (const img of [coreLight, coreDark, wideDark]) {
      const types = pngChunkTypes(img.png)
      expect(types).not.toContain('tEXt')
      expect(types).not.toContain('iTXt')
      expect(types).not.toContain('zTXt')
      expect(types).not.toContain('eXIf')
    }
  })

  it('evicts least-recently-used entries, deduplicates concurrent renders, and cleans up after rejections', async () => {
    const cache = createChartImageCache(2)
    let renderCalls = 0
    const render = async () => {
      renderCalls++
      return renderChartExcerptPng(SYNTHETIC_EXCERPT, 'core', 'light')
    }

    const [a, b] = await Promise.all([cache.getOrRender('k1', render), cache.getOrRender('k1', render)])
    expect(renderCalls).toBe(1)
    expect(a.etag).toBe(b.etag)

    // Populate k2, then hit k1 to refresh its recency above k2; inserting k3 must evict k2 (not k1)
    await cache.getOrRender('k2', render)
    await cache.getOrRender('k1', render)
    await cache.getOrRender('k3', render)
    expect(cache.size()).toBe(2)
    expect(renderCalls).toBe(3)

    // k1 is still cached (no new render), while k2 was evicted (triggers a render)
    await cache.getOrRender('k1', render)
    expect(renderCalls).toBe(3)
    await cache.getOrRender('k2', render)
    expect(renderCalls).toBe(4)

    // Rejections propagate to all concurrent waiters, do not populate cache, and allow subsequent retry
    cache.clear()
    let attempts = 0
    const flaky = async () => {
      attempts++
      if (attempts === 1) throw new Error('boom')
      return renderChartExcerptPng(SYNTHETIC_EXCERPT, 'core', 'dark')
    }
    const results = await Promise.allSettled([cache.getOrRender('f1', flaky), cache.getOrRender('f1', flaky)])
    expect(results.every((r) => r.status === 'rejected')).toBe(true)
    expect(attempts).toBe(1)
    expect(cache.size()).toBe(0)

    const recovered = await cache.getOrRender('f1', flaky)
    expect(attempts).toBe(2)
    expect(cache.size()).toBe(1)
    expect(recovered.png.length).toBeGreaterThan(0)
  })
})