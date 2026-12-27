/**
 * A responsive fit mode or an absolute PDF.js scale (1 = 100%). `auto` fits the width without
 * enlarging past 125%, so text stays readable in a narrow frame and normal sized in a wide one.
 */
export type PdfZoom = 'auto' | 'width' | 'page' | number

export const maxAutoPdfScale = 1.25

export interface PdfDimensions {
  width: number
  height: number
}

export function fittedPdfScale(
  mode: Exclude<PdfZoom, number>,
  viewport: PdfDimensions,
  page: PdfDimensions,
): number {
  const widthScale = viewport.width / page.width
  if (mode === 'auto') return Math.min(widthScale, maxAutoPdfScale)
  return mode === 'page' ? Math.min(widthScale, viewport.height / page.height) : widthScale
}
