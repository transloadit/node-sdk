'use client'

import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist'
import type { ReactNode } from 'react'

import type { DocumentPreviewReason } from './document.ts'
import type { PdfViewerProps } from './pdfReader.tsx'
import type { PdfDimensions, PdfZoom } from './pdfZoom.ts'

import { useEffect, useLayoutEffect, useRef, useState } from 'react'

import { getDocument, PDFWorker, TextLayer } from '#pdfjs'

import { openPdfNetwork } from './pdfNetwork.ts'
import { pdfUrl } from './pdfUrl.ts'
import { fittedPdfScale } from './pdfZoom.ts'
import { DocumentPreviewError } from './readPreviewContent.ts'

interface PageProps {
  pdf: PDFDocumentProxy
  number: number
  drawable: boolean
  width: number
  height: number
  zoom: PdfZoom
  drawing: () => void
  loaded: (page: number, scale: number, original: PdfDimensions) => void
  failed: (reason: DocumentPreviewReason) => void
  label: string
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
  label,
}: PageProps): ReactNode {
  const host = useRef<HTMLDivElement>(null)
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
    if (!target || !drawable || (zoom === 'page' && fitHeight <= 0)) return
    let active = true
    let raster: RenderTask | undefined
    let text: TextLayer | undefined
    let page: PDFPageProxy | undefined
    async function draw(target: HTMLDivElement): Promise<void> {
      page = await pdf.getPage(number)
      if (!active) return
      const original = page.getViewport({ scale: 1 })
      const scale =
        typeof zoom === 'number'
          ? zoom
          : fittedPdfScale(zoom, { width: fitWidth, height: fitHeight }, original)
      const viewport = page.getViewport({ scale })
      const resolution = Math.min(
        pixelRatio,
        Math.sqrt(4_000_000 / (viewport.width * viewport.height)),
        8192 / Math.max(viewport.width, viewport.height),
      )
      const sheet = document.createElement('div')
      sheet.className = 'tl-pdf-sheet'
      sheet.style.position = 'relative'
      sheet.style.width = `${viewport.width}px`
      sheet.style.height = `${viewport.height}px`
      const canvas = document.createElement('canvas')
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
      target.replaceChildren(sheet)
      loaded(number, viewport.scale, { width: original.width, height: original.height })
    }
    drawing()
    void draw(target).catch(() => {
      if (active) failed('parse')
    })
    return () => {
      active = false
      raster?.cancel()
      text?.cancel()
      page?.cleanup()
    }
  }, [pdf, number, drawable, fitWidth, fitHeight, zoom, label, loaded, failed, drawing, pixelRatio])
  return <div className="tl-pdf-page" ref={host} style={{ minHeight: height }} />
}

export interface PdfSessionProps
  extends Pick<
      PdfViewerProps,
      'src' | 'filename' | 'workerSrc' | 'assetBaseUrl' | 'renew' | 'expiresAt' | 'timeoutMs'
    >,
    Omit<PageProps, 'pdf' | 'failed'> {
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
      task = getDocument({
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
        useWasm: false,
        disableWorkerRendering: true,
        canvasMaxAreaInBytes: 16_000_000,
      })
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
  return pdf ? <PdfPage {...page} pdf={pdf} failed={fail} /> : null
}
