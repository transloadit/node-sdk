import type { PdfZoom } from './pdfZoom.ts'

export function linkedPdfScale(scale: number): number {
  return Math.min(64, Math.max(0.01, scale))
}

/** PDF links count pages from one and express numeric zoom as a percentage. */
export function readPdfFragment(hash: string): { page?: number; zoom?: PdfZoom } {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  const page = params.get('page') ?? ''
  const zoom = params.get('zoom') ?? ''
  const number = Number(page)
  const scale = Number(zoom) / 100
  return {
    page: /^\d+$/.test(page) && Number.isSafeInteger(number) && number > 0 ? number : undefined,
    zoom:
      zoom === 'auto' || zoom === 'page' || zoom === 'width'
        ? zoom
        : /^\d+(?:\.\d+)?$/.test(zoom) && linkedPdfScale(scale) === scale
          ? scale
          : undefined,
  }
}

export function pdfFragment(hash: string, page: number, zoom: PdfZoom): string {
  if (hash && !hash.includes('=')) return hash
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  params.set('page', String(page))
  params.set(
    'zoom',
    typeof zoom === 'number' ? String(Number((linkedPdfScale(zoom) * 100).toFixed(4))) : zoom,
  )
  return `#${params}`
}
