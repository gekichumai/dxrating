import { coverUrl } from '@gekichumai/dxdata'
import { drawRoundedImage, loadCanvasImage, roundedRectPath, type ShareImageSpec } from '@/utils/shareImage/shareImage'
import { drawShareFooter, loadShareLogo, SHARE_FOOTER_HEIGHT, type ShareLink } from '@/utils/shareImage/shareFooter'
import { SHEET_TYPE_BADGE_LABELS } from '@/components/song/sheetDisplay'
import type { ToplistRow } from './toplistData'

/** The share image shows at most a top 50, like the B50 */
export const SHARE_IMAGE_LIMIT = 50

const COLUMNS = 5
const CELL_WIDTH = 200
const CELL_HEIGHT = 72
const GAP = 8
const PADDING = 24
const HEADER = 76

const COMBO_LABELS: Record<string, string> = { fc: 'FC', fcp: 'FC+', ap: 'AP', app: 'AP+' }

const DIFFICULTY_LABELS: Record<string, string> = {
  basic: 'BAS',
  advanced: 'ADV',
  expert: 'EXP',
  master: 'MAS',
  remaster: 'Re:MAS',
}

/** Second card line: type, difficulty and level identify the chart (a song can have two charts at one level) */
export function toplistCardDetail(row: Pick<ToplistRow, 'sheet' | 'best'>): string {
  const comboLabel = row.best.comboFlag ? COMBO_LABELS[row.best.comboFlag] : undefined
  const difficulty = DIFFICULTY_LABELS[row.sheet.difficulty] ?? row.sheet.difficulty.toUpperCase()
  return [SHEET_TYPE_BADGE_LABELS[row.sheet.type], difficulty, row.sheet.internalLevelValue.toFixed(1), comboLabel]
    .filter(Boolean)
    .join(' ')
}

export function drawToplistShareImage(
  rows: readonly ToplistRow[],
  {
    title,
    subtitle,
    link,
    footerCaption,
  }: {
    title: string
    subtitle?: string
    /** Where a scan of the footer QR goes, and the short URL printed beside it */
    link: ShareLink
    footerCaption: string
  },
): ShareImageSpec {
  const shown = rows.slice(0, SHARE_IMAGE_LIMIT)
  const lineCount = Math.max(1, Math.ceil(shown.length / COLUMNS))
  const width = PADDING * 2 + COLUMNS * CELL_WIDTH + (COLUMNS - 1) * GAP
  const contentBottom = PADDING + HEADER + lineCount * CELL_HEIGHT + (lineCount - 1) * GAP
  const height = contentBottom + SHARE_FOOTER_HEIGHT + PADDING

  return {
    width,
    height,
    draw: async (context) => {
      const logoPromise = loadShareLogo()
      const covers = await Promise.all(shown.map((row) => loadCanvasImage(coverUrl(row.sheet.songId))))

      const background = context.createLinearGradient(0, 0, width, height)
      background.addColorStop(0, '#1e1b4b')
      background.addColorStop(1, '#0f172a')
      context.fillStyle = background
      context.fillRect(0, 0, width, height)

      context.fillStyle = '#ffffff'
      context.font = 'bold 28px Torus, system-ui, sans-serif'
      context.textBaseline = 'top'
      context.fillText(title, PADDING, PADDING)
      context.font = '14px Torus, system-ui, sans-serif'
      context.fillStyle = 'rgba(255, 255, 255, 0.7)'
      context.fillText([subtitle, `${rows.length}`].filter(Boolean).join(' · '), PADDING, PADDING + 38)

      shown.forEach((row, index) => {
        const x = PADDING + (index % COLUMNS) * (CELL_WIDTH + GAP)
        const y = PADDING + HEADER + Math.floor(index / COLUMNS) * (CELL_HEIGHT + GAP)
        // Translucent card on the gradient
        roundedRectPath(context, x, y, CELL_WIDTH, CELL_HEIGHT, 10)
        context.fillStyle = 'rgba(255, 255, 255, 0.08)'
        context.fill()
        context.strokeStyle = 'rgba(255, 255, 255, 0.14)'
        context.lineWidth = 1
        context.stroke()

        drawRoundedImage(context, covers[index] ?? null, x + 8, y + 8, 56, 8)

        const textX = x + 72
        const textWidth = CELL_WIDTH - 80
        context.fillStyle = '#ffffff'
        context.font = 'bold 13px Torus, system-ui, sans-serif'
        context.fillText(fitText(context, row.sheet.title, textWidth), textX, y + 10)
        context.font = '12px Torus, system-ui, sans-serif'
        context.fillStyle = 'rgba(255, 255, 255, 0.7)'
        context.fillText(toplistCardDetail(row), textX, y + 30)
        context.fillStyle = '#ffffff'
        context.font = 'bold 13px Torus, system-ui, sans-serif'
        context.fillText(`${row.best.achievementRate.toFixed(4)}%`, textX, y + 48)
      })

      drawShareFooter(
        context,
        { top: contentBottom, width, inset: PADDING },
        { link, caption: footerCaption, logo: await logoPromise, font: 'Torus, system-ui, sans-serif' },
      )
    },
  }
}

function fitText(context: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (context.measureText(text).width <= maxWidth) return text
  let end = text.length
  while (end > 0 && context.measureText(`${text.slice(0, end)}…`).width > maxWidth) end--
  return `${text.slice(0, end)}…`
}