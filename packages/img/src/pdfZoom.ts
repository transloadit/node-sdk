/** A responsive fit mode or an absolute PDF.js scale (1 = 100%). */
export type PdfZoom = 'width' | 'page' | number

export interface PdfDimensions {
  width: number
  height: number
}

export function fittedPdfScale(
  mode: 'width' | 'page',
  viewport: PdfDimensions,
  page: PdfDimensions,
): number {
  const widthScale = viewport.width / page.width
  return mode === 'page' ? Math.min(widthScale, viewport.height / page.height) : widthScale
}
