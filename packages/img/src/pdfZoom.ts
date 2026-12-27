/** A responsive fit mode or an absolute PDF.js scale (1 = 100%). */
export type PdfZoom = 'width' | 'page' | number

/** Scroll opens at `auto`, which fits the width without enlarging text past 125%. */
export type PdfScaling = PdfZoom | 'auto'

export const maxAutoPdfScale = 1.25

export interface PdfDimensions {
  width: number
  height: number
}

export function fittedPdfScale(
  mode: Exclude<PdfScaling, number>,
  viewport: PdfDimensions,
  page: PdfDimensions,
): number {
  const widthScale = viewport.width / page.width
  if (mode === 'auto') return Math.min(widthScale, maxAutoPdfScale)
  return mode === 'page' ? Math.min(widthScale, viewport.height / page.height) : widthScale
}
