'use client'

import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import type { ReactNode, RefObject } from 'react'

import type { DocumentPreviewReason } from './document.ts'
import type { PdfViewerProps } from './pdfReader.tsx'
import type { PdfPosition } from './pdfScroll.ts'
import type { PdfDimensions, PdfScaling } from './pdfZoom.ts'

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { getDocument, PDFWorker, TextLayer } from '#pdfjs'

import { openPdfNetwork } from './pdfNetwork.ts'
import { pdfOffset, pdfResolution, pdfStrip, pdfWindow } from './pdfScroll.ts'
import { pdfUrl } from './pdfUrl.ts'
import { fittedPdfScale } from './pdfZoom.ts'
import { DocumentPreviewError } from './readPreviewContent.ts'

interface PageProps {
  pdf: PDFDocumentProxy
  number: number
  drawable: boolean
  width: number
  height: number
  zoom: PdfScaling
  drawing: () => () => void
  loaded: (page: number, scale: number, original: PdfDimensions) => void
  failed: (reason: DocumentPreviewReason) => void
  pageLabel?: (number: number) => string
  pageError?: string
}

function releaseCanvas(canvas: HTMLCanvasElement): void {
  // Detaching a canvas alone can leave its backing store allocated in WebKit.
  canvas.width = 0
  canvas.height = 0
}

function PdfPage({
  pdf,
  number,
  drawable,
  width,
  height,
  zoom,
  loaded,
  drawing,
  failed,
  pageLabel,
  pageError = 'Could not display this page.',
  current = true,
  estimate,
  measured,
  scrollRoot,
}: PageProps & {
  current?: boolean
  estimate?: PdfDimensions
  measured?: (number: number, original: PdfDimensions) => void
  scrollRoot?: ScrollProps['viewport']
}): ReactNode {
  const host = useRef<HTMLDivElement>(null)
  const label = pageLabel?.(number) ?? `PDF page ${number}`
  const [paint, setPaint] = useState<{ number: number; scale: number; original: PdfDimensions }>()
  useLayoutEffect(() => {
    // A buffered page can become current without drawing again.
    if (current && paint?.number === number && host.current?.firstChild)
      loaded(number, paint.scale, paint.original)
  }, [current, paint, number, loaded])
  const [near, setNear] = useState(false)
  useEffect(() => {
    const root = scrollRoot?.current
    const element = host.current
    if (!root || !element) return
    // At high zoom even the next sheet can be several viewports away.
    const observer = new IntersectionObserver(([entry]) => setNear(entry.isIntersecting), {
      root,
      rootMargin: `${Math.ceil(height)}px 0px`,
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [scrollRoot, height])
  const scrolling = scrollRoot !== undefined
  const shouldDraw = drawable && (current || near)
  const [pixelRatio, setPixelRatio] = useState(() => window.devicePixelRatio || 1)
  useEffect(() => {
    const density = window.matchMedia(`(resolution: ${pixelRatio}dppx)`)
    const update = (): void => setPixelRatio(window.devicePixelRatio || 1)
    density.addEventListener('change', update)
    window.addEventListener('resize', update)
    update()
    return () => {
      density.removeEventListener('change', update)
      window.removeEventListener('resize', update)
    }
  }, [pixelRatio])
  // Resizing a fixed-scale canvas would discard its selectable text layer.
  const fitWidth = typeof zoom === 'number' ? 0 : width
  const fitHeight = zoom === 'page' ? height : 0
  useEffect(() => {
    const target = host.current
    if (!target || !shouldDraw || (zoom === 'page' && fitHeight <= 0)) return
    let active = true
    let raster: RenderTask | undefined
    let text: TextLayer | undefined
    let page: PDFPageProxy | undefined
    let canvas: HTMLCanvasElement | undefined
    const finished = drawing()
    let complete = false
    let original = estimate
    async function draw(target: HTMLDivElement): Promise<void> {
      page = await pdf.getPage(number)
      if (!active) {
        page.cleanup()
        return
      }
      const natural = page.getViewport({ scale: 1 })
      const dimensions = { width: natural.width, height: natural.height }
      original = dimensions
      measured?.(number, dimensions)
      const scale =
        typeof zoom === 'number'
          ? zoom
          : fittedPdfScale(zoom, { width: fitWidth, height: fitHeight }, natural)
      const viewport = page.getViewport({ scale })
      const resolution = pdfResolution(
        viewport,
        pixelRatio,
        // Mobile WebKit can expose a touch pointer while reporting zero touch points.
        navigator.maxTouchPoints > 0 || window.matchMedia('(any-pointer: coarse)').matches,
        scrolling,
      )
      const sheet = document.createElement('div')
      sheet.className = 'tl-pdf-sheet'
      sheet.style.position = 'relative'
      sheet.style.width = `${viewport.width}px`
      sheet.style.height = `${viewport.height}px`
      canvas = document.createElement('canvas')
      canvas.width = Math.max(1, Math.floor(viewport.width * resolution))
      canvas.height = Math.max(1, Math.floor(viewport.height * resolution))
      canvas.style.width = '100%'
      canvas.style.height = '100%'
      canvas.role = 'img'
      canvas.ariaLabel = label
      const layer = document.createElement('div')
      layer.className = 'tl-pdf-text'
      layer.style.setProperty('--total-scale-factor', String(viewport.scale))
      text = new TextLayer({
        container: layer,
        viewport,
        textContentSource: page.streamTextContent(),
      })
      raster = page.render({ canvas, viewport, transform: [resolution, 0, 0, resolution, 0, 0] })
      await Promise.all([text.render(), raster.promise])
      if (!active) return
      sheet.append(canvas, layer)
      const previous = target.querySelector('canvas')
      if (previous) releaseCanvas(previous)
      target.replaceChildren(sheet)
      complete = true
      finished()
      setPaint({ number, scale: viewport.scale, original: dimensions })
    }
    void draw(target).catch(() => {
      if (!active) return
      if (!original || !scrolling) {
        failed('parse')
        return
      }
      // One damaged page should not take away the rest of a document that already opened.
      const note = document.createElement('p')
      note.className = 'tl-pdf-page-error'
      note.textContent = pageError
      target.replaceChildren(note)
      complete = true
      finished()
      const box = { width: fitWidth, height: fitHeight }
      const scale = typeof zoom === 'number' ? zoom : fittedPdfScale(zoom, box, original)
      setPaint({ number, scale, original })
    })
    return () => {
      active = false
      raster?.cancel()
      text?.cancel()
      page?.cleanup()
      if (!complete) finished()
      // Single-page mode keeps its previous sheet until the replacement is ready.
      // The scroll window must release its share before a replacement starts.
      if (canvas && (scrolling || !complete || !host.current)) releaseCanvas(canvas)
      if (scrolling) target.replaceChildren()
    }
  }, [
    pdf,
    number,
    shouldDraw,
    scrolling,
    fitWidth,
    fitHeight,
    zoom,
    label,
    pageError,
    estimate,
    measured,
    failed,
    drawing,
    pixelRatio,
  ])
  return <div className="tl-pdf-page" ref={host} />
}

interface ScrollProps {
  viewport: RefObject<HTMLDivElement | null>
  onScrollPage: (page: number) => void
}

function PdfScroll({ viewport, onScrollPage, ...page }: PageProps & ScrollProps): ReactNode {
  const { pdf, number, width, height, drawing, failed } = page
  // A tall loading fallback can leave no height. Drawing at Fit width replaces it and frees some.
  const zoom = page.zoom === 'page' && !height ? 'width' : page.zoom
  const [sizes, setSizes] = useState(() => new Map<number, PdfDimensions>())
  const measured = useCallback((number: number, original: PdfDimensions) => {
    setSizes((known) => {
      const estimate = known.get(number) ?? known.get(1)
      if (estimate?.width === original.width && estimate.height === original.height) return known
      return new Map(known).set(number, original)
    })
  }, [])
  useEffect(() => {
    let active = true
    const finished = drawing()
    void pdf
      .getPage(1)
      .then((first) => {
        if (!active) return
        const { width, height } = first.getViewport({ scale: 1 })
        first.cleanup()
        measured(1, { width, height })
        finished()
        active = false
      })
      .catch(() => {
        if (active) failed('parse')
      })
    return () => {
      if (active) finished()
      active = false
    }
  }, [pdf, drawing, measured, failed])

  const strip = useMemo(() => {
    const first = sizes.get(1)
    if (!first || !width) return
    return pdfStrip(pdf.numPages, { width, height }, zoom, first, sizes)
  }, [pdf, sizes, width, height, zoom])
  const [range, setRange] = useState({ start: 0, end: 0, shift: 0, page: number })
  const previous = useRef<PdfPosition>(undefined)
  const supplied = useRef(number)
  const requested = useRef(new Set<number>())
  useLayoutEffect(() => {
    const element = viewport.current
    if (!element || !strip) return
    const last = previous.current
    // An asynchronous host can still be echoing an earlier page of the same scroll.
    const awaitingHost =
      last?.native &&
      last.number !== number &&
      (supplied.current === number || requested.current.has(number))
    supplied.current = number
    if (!awaitingHost) requested.current.clear()

    const position = (): void => {
      const offset = pdfOffset(strip, number, last)
      const scrollTop = offset.top / strip.scrollScale
      // A redundant scrollTo interrupts native keyboard scrolling in WebKit.
      if (
        Math.abs(element.scrollTop - scrollTop) >= 1 ||
        Math.abs(element.scrollLeft - offset.left) >= 1
      ) {
        element.scrollTo({ left: offset.left, top: scrollTop, behavior: 'instant' })
      }
      previous.current = {
        strip,
        number,
        top: element.scrollTop * strip.scrollScale,
        left: element.scrollLeft,
        native: last?.native && last.number === number && last.strip.zoom === strip.zoom,
      }
    }
    let restore: ReturnType<typeof setTimeout> | undefined
    const update = (): void => {
      const top = element.scrollTop * strip.scrollScale
      const left = element.scrollLeft
      const shift = top - element.scrollTop
      const { current, start, end } = pdfWindow(strip, { top, left })
      const before = previous.current
      // Measurements can change the most visible page without moving the scrollbar.
      // Keep explicit jumps pinned until the reader actually scrolls.
      const native = before?.native || before?.top !== top || before.left !== left
      const page = native ? current : number
      // Compare with the queued range: a second scroll can reverse the first before a commit.
      setRange((queued) =>
        queued.start === start &&
        queued.end === end &&
        queued.shift === shift &&
        queued.page === page
          ? queued
          : { start, end, shift, page },
      )
      previous.current = { strip, number: page, top, left, native }
      // A second scroll can return to the original page before React commits the first.
      if (before?.number !== page) {
        requested.current.add(page)
        onScrollPage(page)
      }
      // A controlled host can echo a native change on a later frame. Reconcile a
      // declined request after a brief grace period, without interrupting an accepted scroll.
      if (page === number) {
        clearTimeout(restore)
        restore = undefined
      } else
        restore ??= setTimeout(() => {
          restore = undefined
          position()
          update()
        }, 200)
    }
    if (!awaitingHost && (strip !== last?.strip || number !== last.number)) position()
    update()
    element.addEventListener('scroll', update, { passive: true })
    return () => {
      clearTimeout(restore)
      element.removeEventListener('scroll', update)
    }
  }, [viewport, strip, number, onScrollPage])

  useEffect(() => {
    const element = viewport.current
    if (!element || !strip || strip.scrollScale === 1) return
    // The compressed scrollbar covers more than one document pixel per CSS pixel.
    const keydown = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.altKey || event.metaKey || event.ctrlKey) return
      const down = event.key === 'PageDown' || (event.key === ' ' && !event.shiftKey)
      const up = event.key === 'PageUp' || (event.key === ' ' && event.shiftKey)
      if (!down && !up) return
      event.preventDefault()
      element.scrollBy({
        top: ((down ? 1 : -1) * element.clientHeight * 0.9) / strip.scrollScale,
        behavior: 'instant',
      })
    }
    element.addEventListener('keydown', keydown)
    return () => element.removeEventListener('keydown', keydown)
  }, [viewport, strip])

  if (!strip) return null
  return (
    <div
      className="tl-pdf-strip"
      style={{
        position: 'relative',
        width: strip.width,
        height: strip.trackHeight,
        overflow: 'clip',
      }}
    >
      {strip.sheets.slice(range.start, range.end).map((sheet) => (
        <div
          key={sheet.number}
          style={{
            position: 'absolute',
            top: sheet.top - range.shift,
            left: sheet.left,
            width: sheet.width,
            height: sheet.height,
          }}
        >
          <PdfPage
            {...page}
            zoom={zoom}
            number={sheet.number}
            estimate={sizes.get(1)}
            current={sheet.number === number}
            measured={measured}
            scrollRoot={viewport}
          />
        </div>
      ))}
    </div>
  )
}

export interface PdfSessionProps
  extends Pick<
      PdfViewerProps,
      'src' | 'filename' | 'workerSrc' | 'assetBaseUrl' | 'renew' | 'expiresAt' | 'timeoutMs'
    >,
    Omit<PageProps, 'pdf' | 'failed'>,
    ScrollProps {
  scrolling: boolean
  allowSameOrigin: boolean
  renewFirst?: 'expired' | 'forbidden'
  fail: (reason: DocumentPreviewReason) => void
  opened: (count: number) => void
  progress: () => void
}

/** Own the worker, network requests and pending renders for a single opening or retry. */
export function PdfSession({
  src,
  filename,
  workerSrc,
  assetBaseUrl,
  renew,
  allowSameOrigin,
  renewFirst,
  expiresAt,
  timeoutMs,
  fail,
  opened,
  progress,
  viewport,
  scrolling,
  onScrollPage,
  ...page
}: PdfSessionProps): ReactNode {
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const grant = useRef({ mediaUrl: src, expiresAt })
  const callbacks = useRef({ renew, progress })
  useLayoutEffect(() => {
    grant.current = { mediaUrl: src, expiresAt }
  }, [src, expiresAt])
  useLayoutEffect(() => {
    callbacks.current = { renew, progress }
  }, [renew, progress])
  const [settings] = useState(() => ({ workerSrc, assetBaseUrl, filename, timeoutMs, renewFirst }))
  useEffect(() => {
    const { workerSrc, assetBaseUrl, filename, timeoutMs, renewFirst } = settings
    const controller = new AbortController()
    let initialized = false
    let port: Worker | undefined
    let worker: PDFWorker | undefined
    let task: PDFDocumentLoadingTask | undefined
    function release(): void {
      worker?.destroy()
      port?.terminate()
      port = undefined
      worker = undefined
    }
    function failed(reason: DocumentPreviewReason): void {
      if (controller.signal.aborted) return
      controller.abort()
      fail(reason)
    }
    async function load(): Promise<void> {
      if (typeof Worker === 'undefined') throw new DocumentPreviewError('unsupported')
      const workerUrl = pdfUrl(
        workerSrc ?? '/assets/transloadit-viewer/pdf.worker.min.mjs',
        location.href,
      )
      if (!workerUrl) throw new DocumentPreviewError('invalid-url')
      const assets = assetBaseUrl
        ? pdfUrl(assetBaseUrl.endsWith('/') ? assetBaseUrl : `${assetBaseUrl}/`, location.href)
        : new URL('.', workerUrl)
      if (!assets || [workerUrl, assets].some((url) => url.origin !== location.origin))
        throw new DocumentPreviewError('invalid-url')
      port = new Worker(workerUrl, { type: 'module' })
      port.addEventListener(
        'error',
        () => {
          failed('network')
          release()
        },
        { once: true },
      )
      worker = PDFWorker.create({ port })
      const network = await openPdfNetwork({
        getGrant: () => grant.current,
        getRenew: () => callbacks.current.renew,
        filename,
        renewFirst,
        timeoutMs,
        allowSameOrigin,
        signal: controller.signal,
        fail: failed,
        progress: () => callbacks.current.progress(),
      })
      controller.signal.throwIfAborted()
      callbacks.current.progress()
      const options = {
        ...network,
        worker,
        rangeChunkSize: 64 * 1024,
        disableAutoFetch: true,
        // Range-capable servers serve requested chunks on demand. Other servers stream the initial GET.
        disableStream: true,
        cMapUrl: new URL('cmaps/', assets).href,
        standardFontDataUrl: new URL('standard_fonts/', assets).href,
        wasmUrl: new URL('wasm/', assets).href,
        useWorkerFetch: true,
        // Keep eval disabled for builds that expose this option. PDF.js 6 omits it.
        isEvalSupported: false,
        useWasm: false,
        disableWorkerRendering: true,
        canvasMaxAreaInBytes: 16_000_000,
      }
      task = getDocument(options)
      const document = await task.promise
      if (!controller.signal.aborted) {
        initialized = true
        opened(document.numPages)
        setPdf(document)
      }
    }
    void load().catch((error: unknown) =>
      failed(
        error instanceof DocumentPreviewError && error.reason !== 'unavailable'
          ? error.reason
          : !task
            ? 'network'
            : 'parse',
      ),
    )
    return () => {
      controller.abort()
      // A live worker can acknowledge PDF.js teardown; a stalled worker may never reply.
      const grace = initialized ? setTimeout(release, 1000) : undefined
      const finish = (): void => {
        clearTimeout(grace)
        release()
      }
      if (task) void task.destroy().then(finish, finish)
      if (!initialized) release()
    }
  }, [settings, allowSameOrigin, opened, fail])
  if (!pdf) return null
  return scrolling ? (
    <PdfScroll {...page} pdf={pdf} failed={fail} viewport={viewport} onScrollPage={onScrollPage} />
  ) : (
    <PdfPage {...page} pdf={pdf} failed={fail} />
  )
}
