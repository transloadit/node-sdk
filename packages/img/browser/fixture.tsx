import type { PdfZoom } from '@transloadit/viewer/react/viewer'

import { useDocumentPreview, Viewer } from '@transloadit/viewer/react/viewer'
import { useState } from 'react'
import { createRoot } from 'react-dom/client'
import '@transloadit/viewer/viewer.css'

declare const fileOrigin: string

const source = {
  asset_id: 'notes',
  version_id: '1',
  mediaUrl: `${fileOrigin}/notes`,
  expiresAt: Date.now() + 60_000,
}

const params = new URLSearchParams(location.search)

function pdfFile(rotated: boolean): string {
  if (params.has('ranges')) return rotated ? 'ranges/rotated' : 'ranges/old'
  if (params.has('long')) return 'long'
  if (params.has('broken')) return 'broken'
  if (params.has('scroll')) return 'handbook'
  if (params.has('stalled')) return 'stalled'
  return params.has('slow') ? 'slow-report' : 'report'
}

function pdfZoom(value: string | null): PdfZoom {
  if (value === null || value === 'width' || value === 'page') return value ?? 'width'
  return Number(value) / 100
}

function Fixture() {
  const [missingWorker, setMissingWorker] = useState(params.has('missingWorker'))
  const [currentPage, setCurrentPage] = useState(2)
  const [zoom, setZoom] = useState<PdfZoom>(() => pdfZoom(params.get('zoom')))
  const [open, setOpen] = useState(!params.has('opener'))
  const [large, setLarge] = useState(false)
  const [loaded, setLoaded] = useState(0)
  const preview = useDocumentPreview({ source, format: 'markdown' })
  const stalled = params.has('stalled')
  const ranged = params.has('ranges')
  const scrolling = params.has('scroll')
  const [rotated, setRotated] = useState(false)
  const [version, setVersion] = useState(1)
  const [expiry, setExpiry] = useState(() => Date.now() + 60_000)
  const [renewals, setRenewals] = useState(0)
  if (params.has('rich')) {
    const bytes = new TextEncoder().encode(
      String.raw`{\rtf1\ansi{\fonttbl{\f0 Arial;}{\f1 cOuRiEr NeW;}}{\colortbl;\red128\green0\blue0;\red255\green255\blue0;\red136\green136\blue136;\red137\green137\blue137;}\f1 Fixed width\par\f0\cf1 Maroon\par\cf2 Yellow\par\cf3 Below threshold\par\cf4 Above threshold}`,
    ).buffer
    const columns = Array.from({ length: 12 }, () => 'T')
    const markdown = [
      columns,
      columns.map(() => '---'),
      columns.map((_, index) => (index % 2 ? '`string`' : '`none`')),
    ]
      .map((cells) => cells.join('|'))
      .join('\n')
    return (
      <>
        <Viewer
          kind="document"
          format="rtf"
          bytes={bytes}
          title="Paper letter"
          colorScheme="dark"
        />
        <Viewer
          kind="document"
          format="rtf"
          bytes={bytes}
          title="Themed letter"
          rtfAppearance="theme"
          colorScheme="dark"
          rtfColors={{ text: '#eeeeee', background: '#222222' }}
        />
        <Viewer
          kind="document"
          format="markdown"
          title="Wide table"
          bytes={new TextEncoder().encode(markdown).buffer}
        />
      </>
    )
  }
  if (!open) {
    return (
      <button type="button" onClick={() => setOpen(true)}>
        Open PDF
      </button>
    )
  }
  if (params.has('lightbox'))
    return (
      <dialog
        open
        aria-label="Album preview"
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false)
        }}
        style={{
          position: 'fixed',
          inset: '0 0 auto',
          margin: 0,
          boxSizing: 'border-box',
          width: '100%',
          maxWidth: 'none',
          height: 'auto',
          maxHeight: 'none',
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          padding: 16,
          border: 0,
          colorScheme: 'light dark',
          background: 'Canvas',
          color: 'CanvasText',
          font: '14px system-ui',
        }}
      >
        <header>Exhibition schedule.pdf</header>
        <section
          aria-label="Preview area"
          style={{
            flex: params.has('shortStage') ? '0 0 240px' : '0 1 68dvh',
            minHeight: 0,
            overflow: 'hidden',
          }}
        >
          <div
            lang={params.get('language') ?? undefined}
            style={{
              overflow: 'auto',
              width: params.has('narrow') ? 322 : params.has('shortStage') ? 600 : undefined,
              height: params.has('fullLoader') ? 300 : undefined,
            }}
          >
            <Viewer
              kind="pdf"
              mode="pdfjs"
              title="Exhibition schedule"
              autoFocus={params.has('opener')}
              loadingFallback={
                params.has('fullLoader') ? (
                  <div style={{ height: 300 }}>Opening schedule</div>
                ) : undefined
              }
              zoom={params.has('fitWidth') ? 'width' : undefined}
              labels={
                params.has('language')
                  ? { pageCount: (number, count) => `Page ${number} sur ${count}` }
                  : undefined
              }
              src={`${fileOrigin}/handbook`}
            />
          </div>
        </section>
        <footer>Album item 1 of 17</footer>
      </dialog>
    )
  if (params.has('handbook'))
    return (
      <div style={{ width: large ? 700 : 322 }}>
        <Viewer
          key={String(large)}
          kind="pdf"
          mode="pdfjs"
          src={`${fileOrigin}/handbook`}
          title={large ? 'Larger handbook' : 'Handbook'}
          expandOnPageTap={params.has('tap')}
          page={currentPage}
          onPageChange={(next) => {
            setCurrentPage(next)
            if (params.has('pageZoom')) setZoom(2)
          }}
          zoom={zoom}
          onZoomChange={setZoom}
          originalLink={<button type="button">Download</button>}
        />
        <button type="button" onClick={() => setLarge(!large)}>
          Switch reader
        </button>
      </div>
    )
  if (params.has('frame'))
    return (
      <Viewer
        kind="pdf"
        mode="frame"
        src={`${fileOrigin}/frame`}
        title="Native slides"
        timeoutMs={500}
      />
    )
  return (
    <>
      <Viewer
        kind="pdf"
        mode="pdfjs"
        layout={scrolling ? 'scroll' : undefined}
        zoom={params.has('zoom') ? zoom : undefined}
        src={params.has('lazy') ? undefined : `${fileOrigin}/${pdfFile(rotated)}`}
        documentKey={String(version)}
        expiresAt={expiry}
        timeoutMs={stalled ? 150 : params.has('deadline') ? 1200 : undefined}
        initialPage={Number(params.get('start')) || undefined}
        page={params.has('locked') ? 2 : params.has('controlled') ? currentPage : undefined}
        onPageChange={
          params.has('delay')
            ? (next) => setTimeout(() => setCurrentPage(next), 60)
            : setCurrentPage
        }
        onZoomChange={params.has('tap') || params.has('zoom') ? setZoom : undefined}
        autoFocus={params.has('focus')}
        expandOnPageTap={params.has('tap')}
        filename="slides.pdf"
        renew={(signal) => {
          signal.throwIfAborted()
          setRenewals((count) => count + 1)
          return Promise.resolve({
            mediaUrl: `${fileOrigin}/${ranged ? 'ranges/fresh' : 'report'}`,
          })
        }}
        title="Lecture slides"
        loadingFallback={
          params.has('tallLoader') ? <div className="tall-loader">Opening slides</div> : undefined
        }
        workerSrc={missingWorker ? '/missing-worker.mjs' : undefined}
        onLoad={() => setLoaded((count) => count + 1)}
        renderError={
          params.has('defaultError')
            ? undefined
            : (reason, retry) => (
                <div>
                  <p>{reason}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setMissingWorker(false)
                      retry()
                    }}
                  >
                    Retry PDF
                  </button>
                </div>
              )
        }
      />
      <button type="button" onClick={() => setRotated(true)}>
        Rotate URL
      </button>
      <button type="button" onClick={() => setExpiry(Date.now() + 120_000)}>
        Extend expiry
      </button>
      <button type="button" onClick={() => setVersion(2)}>
        Switch version
      </button>
      <output aria-label="Grant renewals">{renewals}</output>
      {params.has('controlled') && (
        <button type="button" onClick={() => setCurrentPage(5)}>
          Restore page five
        </button>
      )}
      <output aria-label="PDF loads">{loaded}</output>
      {scrolling && <output aria-label="Reported page">{currentPage}</output>}
      <button type="button" onClick={preview.open}>
        Open notes
      </button>
      {preview.bytes && (
        <Viewer
          kind="document"
          title="Notes"
          format="markdown"
          bytes={preview.bytes}
          mime={preview.mime}
          truncated={preview.truncated}
        />
      )}
    </>
  )
}

const root = document.getElementById('root')
if (!root) throw new Error('Missing fixture root')
createRoot(root).render(<Fixture />)
