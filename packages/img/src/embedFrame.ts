import type { PdfZoom } from './pdfZoom.ts'

export interface EmbedFrameOptions {
  /** Required with a bare share token. */
  workspace?: string
  /** First page to display, counting from one. */
  page?: number
  /** Fit mode or absolute scale, e.g. 1.5 for 150%. */
  zoom?: PdfZoom
  lang?: string
  title?: string
  /** CSS length or a number of pixels. Overrides responsive sizing. */
  height?: string | number
  /** Width / height when no height is given. Defaults to 3 / 4. */
  aspectRatio?: string | number
}

export function isPage(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0
}

/** Accept only tenant document shares. Invalid input errors must never include a bearer token. */
export function embedUrl(input: string, { workspace, page, zoom, lang }: EmbedFrameOptions): URL {
  if (typeof input !== 'string') throw new TypeError('Expected a document share URL or token')
  const link = /^https:\/\/([^/]+)\.tlcdn\.com\/d\/([^/?#]+)\/?([?#].*)?$/.exec(input)
  const slug = link?.[1] ?? workspace
  const token = link?.[2] ?? input
  if (
    typeof slug !== 'string' ||
    (workspace !== undefined && slug !== workspace) ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(slug) ||
    !/^[\w-]{43}$/.test(token)
  ) {
    throw new TypeError('Expected a document share URL or a share token with a Workspace slug')
  }
  const tenant = new URL(`https://${slug}.tlcdn.com`)
  const url = new URL(`/d/${token}/${link?.[3] ?? ''}`, tenant)
  if (lang !== undefined) url.searchParams.set('lang', lang)
  const fragment = new URLSearchParams(url.hash.slice(1))
  if (page !== undefined) {
    if (!isPage(page)) throw new RangeError('page must be a positive integer')
    fragment.set('page', String(page))
  }
  if (zoom !== undefined) {
    if (zoom === 'page' || zoom === 'width') fragment.set('zoom', zoom)
    else if (Number.isFinite(zoom) && zoom >= 0.1 && zoom <= 64) {
      fragment.set('zoom', String(Number((zoom * 100).toFixed(4))))
    } else throw new RangeError('zoom must be “page”, “width” or a scale from 0.1 through 64')
  }
  url.hash = fragment.toString()
  return url
}

export function styleEmbed(
  iframe: HTMLIFrameElement,
  { title, height, aspectRatio }: EmbedFrameOptions,
): void {
  iframe.title = title?.trim() || 'Document'
  const style = iframe.style
  style.display = 'block'
  style.border = '0'
  style.width = '100%'
  style.height = typeof height === 'number' ? `${height}px` : (height ?? 'auto')
  style.minHeight = height === undefined ? '400px' : ''
  style.maxHeight = height === undefined ? '80vh' : ''
  style.aspectRatio = height === undefined ? String(aspectRatio ?? '3 / 4') : ''
}
