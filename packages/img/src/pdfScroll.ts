import type { PdfDimensions, PdfScaling } from './pdfZoom.ts'

import { fittedPdfScale } from './pdfZoom.ts'

const maxCanvases = 4
const gap = 12
const maxTrackHeight = 16_000_000

/** Divide the reader's budget into fixed shares so concurrent renders cannot oversubscribe it. */
export function pdfResolution(
  size: PdfDimensions,
  density: number,
  touch: boolean,
  scrolling: boolean,
): number {
  const pixels = (touch && scrolling ? 12_000_000 : 16_000_000) / maxCanvases
  return Math.min(
    density,
    Math.sqrt(pixels / (size.width * size.height)),
    (touch ? 4096 : 8192) / Math.max(size.width, size.height),
  )
}

interface Sheet extends PdfDimensions {
  number: number
  top: number
  left: number
}

export interface PdfStrip extends PdfDimensions {
  sheets: Sheet[]
  viewport: PdfDimensions
  zoom: PdfScaling
  trackHeight: number
  scrollScale: number
}

interface Offset {
  top: number
  left: number
}

export interface PdfPosition extends Offset {
  strip: PdfStrip
  number: number
  /** Native scrolling follows the most visible page. Explicit jumps pin the requested page. */
  native?: boolean
}

/** Estimate unloaded pages from page one. Only the mounted window needs DOM or PDF.js objects. */
export function pdfStrip(
  count: number,
  viewport: PdfDimensions,
  zoom: PdfScaling,
  first: PdfDimensions,
  measured: ReadonlyMap<number, PdfDimensions>,
): PdfStrip {
  let width = viewport.width
  let top = 0
  const sheets = Array.from({ length: count }, (_, index) => {
    const number = index + 1
    const original = measured.get(number) ?? first
    const scale = typeof zoom === 'number' ? zoom : fittedPdfScale(zoom, viewport, original)
    const sheetWidth = original.width * scale
    const height = original.height * scale
    // Even at minimum zoom, at most four sheets can intersect the viewport at once.
    const spacing = Math.max(gap, viewport.height / (maxCanvases - 1) - height)
    const sheet = { number, width: sheetWidth, height, top, left: 0 }
    width = Math.max(width, sheetWidth)
    top += height + spacing
    return sheet
  })
  for (const sheet of sheets) sheet.left = (width - sheet.width) / 2
  const last = sheets[count - 1]
  const height = last.top + last.height
  // Browsers clamp very tall CSS boxes. Compress only the scrollbar, never the pages.
  const trackHeight = Math.min(height, maxTrackHeight)
  const scrollScale =
    height > trackHeight ? (height - viewport.height) / (trackHeight - viewport.height) : 1
  return { sheets, width, height, viewport, zoom, trackHeight, scrollScale }
}

/** Find the first intersecting page without walking the entire document on each scroll. */
function firstVisible(sheets: Sheet[], top: number): number {
  let low = 0
  let high = sheets.length - 1
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (sheets[mid].top + sheets[mid].height <= top) low = mid + 1
    else high = mid
  }
  return low
}

/** Favor visible paper over the buffer, including on tall phones showing several slides. */
export function pdfWindow(
  strip: PdfStrip,
  { top, left }: Offset,
): {
  current: number
  start: number
  end: number
} {
  const { sheets, viewport } = strip
  const bottom = top + viewport.height
  const first = firstVisible(sheets, top)
  let current = first
  let last = first
  let largest = 0
  for (let index = first; index < sheets.length && sheets[index].top < bottom; index++) {
    const sheet = sheets[index]
    const height = Math.min(sheet.top + sheet.height, bottom) - Math.max(sheet.top, top)
    const width =
      Math.min(sheet.left + sheet.width, left + viewport.width) - Math.max(sheet.left, left)
    const area = height * Math.max(0, width)
    if (area > largest) {
      current = index
      largest = area
    }
    last = index
  }
  // Home and End must reach the first and last pages even if they are short.
  if (top <= 0) current = 0
  else if (bottom >= strip.height - strip.scrollScale) current = sheets.length - 1
  const start = Math.max(0, first - 1, last - maxCanvases + 1)
  const end = Math.min(sheets.length, start + maxCanvases, Math.max(last + 2, current + 3))
  return { current: current + 1, start, end }
}

function visibleCenter(offset: number, extent: number, length: number): number {
  const start = Math.max(0, offset)
  const end = Math.min(length, offset + extent)
  return end > start ? (start + end) / (2 * length) : 0.5
}

/** Anchor zoom to the visible portion of the current sheet, even when several slides fit. */
export function pdfOffset(strip: PdfStrip, number: number, previous?: PdfPosition): Offset {
  const sheet = strip.sheets[number - 1]
  if (!previous || previous.number !== number) {
    return {
      top: sheet.top,
      left: sheet.left - Math.max(0, strip.viewport.width - sheet.width) / 2,
    }
  }
  const old = previous.strip.sheets[number - 1]
  const before = previous.strip.viewport
  // Measuring a landscape page after a jump should leave its top aligned with the viewport.
  if (
    previous.strip.zoom === strip.zoom &&
    before.width === strip.viewport.width &&
    before.height === strip.viewport.height
  ) {
    // At the document end the browser can clamp the scroll position above a short last page.
    const bottom =
      number === strip.sheets.length &&
      previous.top + before.height >= previous.strip.height - previous.strip.scrollScale
    const offset = previous.top - old.top
    const relative =
      offset > 0 ? (offset / old.height) * sheet.height : previous.native ? offset : 0
    return {
      top:
        bottom && previous.native
          ? Math.max(0, strip.height - before.height)
          : sheet.top + relative,
      left: sheet.left + previous.left - old.left,
    }
  }
  const x = visibleCenter(previous.left - old.left, before.width, old.width)
  const y = visibleCenter(previous.top - old.top, before.height, old.height)
  return {
    top: sheet.top + y * sheet.height - strip.viewport.height / 2,
    left: sheet.left + x * sheet.width - strip.viewport.width / 2,
  }
}
