import type { PdfDimensions, PdfZoom } from './pdfZoom.ts'

import { fittedPdfScale } from './pdfZoom.ts'

const maxCanvases = 4
const gap = 12

/** Divide the reader's budget into fixed shares so concurrent renders cannot oversubscribe it. */
export function pdfResolution(size: PdfDimensions, density: number, touch: boolean): number {
  const pixels = (touch ? 12_000_000 : 16_000_000) / maxCanvases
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
  zoom: PdfZoom
}

interface Offset {
  top: number
  left: number
}

/** Estimate unloaded pages from page one. Only the mounted window needs DOM or PDF.js objects. */
export function pdfStrip(
  count: number,
  viewport: PdfDimensions,
  zoom: PdfZoom,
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
  return { sheets, width, height: last.top + last.height, viewport, zoom }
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
  else if (bottom >= strip.height - 1) current = sheets.length - 1
  const start = Math.max(0, first - 1, last - maxCanvases + 1)
  const end = Math.min(sheets.length, start + maxCanvases, Math.max(last + 2, current + 3))
  return { current: current + 1, start, end }
}

/** Keep the same point on the sheet under the center of the viewport when the scale changes. */
export function pdfOffset(
  strip: PdfStrip,
  number: number,
  previous?: Offset & { strip: PdfStrip; number: number },
): Offset {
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
    return {
      top: sheet.top + ((previous.top - old.top) * sheet.height) / old.height,
      left: sheet.left + ((previous.left - old.left) * sheet.width) / old.width,
    }
  }
  const x = (previous.left + before.width / 2 - old.left) / old.width
  const y = (previous.top + before.height / 2 - old.top) / old.height
  return {
    top: sheet.top + y * sheet.height - strip.viewport.height / 2,
    left: sheet.left + x * sheet.width - strip.viewport.width / 2,
  }
}
