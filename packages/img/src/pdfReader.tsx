'use client'

import type { ComponentPropsWithRef, ReactNode } from 'react'

import type { DocumentPreviewReason } from './document.ts'
import type { RenewPdf } from './pdfNetwork.ts'
import type { PdfSessionProps } from './pdfViewer.tsx'

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'

import { PdfFailure, PdfRetry } from './pdfFeedback.tsx'

export interface PdfViewerProps {
  src?: string
  /** Immutable asset/version identity when the parent rotates signed URLs. */
  documentKey?: string
  title: string
  filename?: string
  expiresAt?: number
  renew?: RenewPdf
  /** One-based starting page, used once per document identity. */
  initialPage?: number
  /** One-based page controlled by the host. */
  page?: number
  onPageChange?: (page: number) => void
  autoFocus?: boolean
  timeoutMs?: number
  originalLink?: ReactNode
  labels?: {
    navigation?: string
    previous?: string
    next?: string
    pageInput?: string
    zoomIn?: string
    zoomOut?: string
    fitWidth?: string
    fitPage?: string
    more?: string
    expand?: string
    collapse?: string
    retry?: string
    page?: (number: number) => string
    position?: (number: number, count: number, percent: number) => string
  }
  workerSrc?: string
  assetBaseUrl?: string
  className?: string
  loadingFallback?: ReactNode
  unsupportedFallback?: ReactNode
  errorFallback?: ReactNode
  renderError?: (reason: DocumentPreviewReason, retry: () => void) => ReactNode
  onLoad?: () => void
  onError?: (reason: DocumentPreviewReason) => void
}

function PdfAttempt(props: PdfSessionProps): ReactNode {
  const [Session] = useState(() =>
    lazy(async () => {
      try {
        return { default: (await import('./pdfViewer.tsx')).PdfSession }
      } catch {
        return { default: PdfChunkFailure }
      }
    }),
  )
  return (
    <Suspense fallback={null}>
      <Session {...props} />
    </Suspense>
  )
}

function PdfChunkFailure({ fail }: PdfSessionProps): ReactNode {
  useEffect(() => fail('network'), [fail])
  return null
}

function clampPage(value: number | undefined, count?: number): number {
  return Math.max(
    1,
    Math.min(count ?? Number.POSITIVE_INFINITY, value && Number.isInteger(value) ? value : 1),
  )
}

function hostCanScroll(element: HTMLElement, delta: number): boolean {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (
      parent !== document.scrollingElement &&
      !['auto', 'scroll', 'overlay'].includes(getComputedStyle(parent).overflowY)
    )
      continue
    if (
      delta < 0
        ? parent.scrollTop > 0
        : parent.scrollTop + parent.clientHeight < parent.scrollHeight - 1
    )
      return true
  }
  return false
}

function Action({
  name,
  icon,
  ...props
}: ComponentPropsWithRef<'button'> & {
  name: string
  icon: string
}): ReactNode {
  return (
    <button type="button" aria-label={name} title={name} {...props}>
      <span hidden className="tl-pdf-icon" aria-hidden="true">
        {icon}
      </span>
      <span className="tl-pdf-label">{name}</span>
    </button>
  )
}

/** Keep reading position and controls mounted across replaceable PDF.js sessions. */
export function PdfReader({
  page,
  initialPage,
  onPageChange,
  autoFocus,
  labels,
  title,
  originalLink,
  className,
  loadingFallback,
  unsupportedFallback,
  renderError,
  errorFallback,
  onError,
  onLoad,
  invalidUrl,
  ...session
}: PdfViewerProps & { allowSameOrigin: boolean; invalidUrl: boolean }): ReactNode {
  const reader = useRef<HTMLElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  const expand = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [menu, setMenu] = useState(false)
  const actionsId = useId()
  const [failure, setFailure] = useState<DocumentPreviewReason>()
  const reason = invalidUrl ? 'invalid-url' : failure
  const [renewFirst, setRenewFirst] = useState<'expired' | 'forbidden'>()
  const [count, setCount] = useState<number>()
  const [position, setPosition] = useState(() => clampPage(initialPage))
  const number = clampPage(page ?? position, count)
  const [input, setInput] = useState(String(number))
  const [fitPage, setFitPage] = useState(false)
  const [manual, setManual] = useState(false)
  const [zoom, setZoom] = useState(1)
  const [painted, setPainted] = useState<{ number: number; percent: number }>()
  const [aspect, setAspect] = useState(1)
  const [size, setSize] = useState({ width: 0, height: 0 })
  const lastDrawn = useRef<number>(undefined)
  const pending = useRef(true)
  const deadline = useRef<ReturnType<typeof setTimeout>>(undefined)
  const editTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const firstPaint = useRef(false)
  const loadCallback = useRef(onLoad)
  useLayoutEffect(() => {
    loadCallback.current = onLoad
  }, [onLoad])
  useLayoutEffect(() => {
    if (autoFocus) reader.current?.focus({ preventScroll: true })
  }, [autoFocus])

  const fail = useCallback((error: DocumentPreviewReason) => {
    pending.current = false
    clearTimeout(editTimer.current)
    if (reader.current?.contains(document.activeElement))
      reader.current.focus({ preventScroll: true })
    setFailure((current) => current ?? error)
  }, [])

  const progress = useCallback(() => {
    clearTimeout(deadline.current)
    if (pending.current && !document.hidden)
      deadline.current = setTimeout(() => fail('network'), session.timeoutMs ?? 30_000)
  }, [fail, session.timeoutMs])
  const drawing = useCallback(() => {
    pending.current = true
    progress()
  }, [progress])
  useLayoutEffect(() => {
    if (reason) return
    progress()
    // Browsers suspend animation frames in background tabs. Resume the render budget on return.
    document.addEventListener('visibilitychange', progress)
    return () => {
      document.removeEventListener('visibilitychange', progress)
      clearTimeout(deadline.current)
    }
  }, [progress, reason])

  const opened = useCallback((pages: number) => {
    // A collapsed host has no drawable width yet. PdfPage starts its own budget once visible.
    pending.current = false
    clearTimeout(deadline.current)
    setCount(pages)
  }, [])

  const loaded = useCallback((drawn: number, scale: number, ratio: number) => {
    pending.current = false
    clearTimeout(deadline.current)
    if (lastDrawn.current !== drawn) viewport.current?.scrollTo(0, 0)
    lastDrawn.current = drawn
    setAspect(ratio)
    setPainted({ number: drawn, percent: scale })
    if (firstPaint.current) return
    firstPaint.current = true
    loadCallback.current?.()
  }, [])

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry)
        setSize({
          width: Math.floor(entry.contentRect.width),
          height: Math.floor(entry.contentRect.height),
        })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const [visibleHeight, setVisibleHeight] = useState<number>()
  useLayoutEffect(() => {
    const element = viewport.current
    if (!fitPage || !element) return
    // A scrollable dialog or sidebar can clip an otherwise auto-height reader.
    let root = element.parentElement
    while (root && getComputedStyle(root).overflowY === 'visible') root = root.parentElement
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return
        const height = entry.intersectionRect.height
        // Ignore clipping at the top as the host scrolls past the reader. A fully
        // visible area follows ResizeObserver even when its intersection ratio stays 1.
        const available = entry.intersectionRect.bottom - entry.boundingClientRect.top
        setVisibleHeight(
          height && available < entry.boundingClientRect.height ? Math.floor(available) : undefined,
        )
      },
      { root, threshold: Array.from({ length: 101 }, (_, index) => index / 100) },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [fitPage])

  const go = useCallback(
    (value: number) => {
      clearTimeout(editTimer.current)
      if (!count || reason) return
      const next = clampPage(Number.isInteger(value) ? value : number, count)
      if (next !== number) {
        if (page === undefined) setPosition(next)
        onPageChange?.(next)
      }
      setInput(String(page === undefined ? next : number))
    },
    [count, reason, number, onPageChange, page],
  )
  useLayoutEffect(() => {
    setInput(String(number))
    return () => clearTimeout(editTimer.current)
  }, [number])

  const wheel = useRef({ last: Number.NEGATIVE_INFINITY, turned: false, distance: 0 })
  useEffect(() => {
    const element = viewport.current
    if (!element || !count || reason || (page !== undefined && !onPageChange)) return
    function scroll(event: WheelEvent): void {
      if (!element || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
      // A fitted page has no native scrolling surface. Leave a passing host scroll alone
      // until the reader has focus, while an overflowing page can always turn at its edge.
      if (
        element.scrollHeight <= element.clientHeight &&
        !expanded &&
        !reader.current?.contains(document.activeElement) &&
        hostCanScroll(element, event.deltaY)
      )
        return
      const gesture = wheel.current
      const now = performance.now()
      if (now - gesture.last > 180) {
        gesture.turned = false
        gesture.distance = 0
      }
      gesture.last = now
      const down = event.deltaY > 0
      // Ignore the tail of one trackpad gesture, including on pages that fit without scrolling.
      if (gesture.turned) {
        event.preventDefault()
        return
      }
      const atEdge = down
        ? element.scrollTop + element.clientHeight >= element.scrollHeight - 1
        : element.scrollTop <= 1
      if (!atEdge || (down ? number >= (count ?? 1) : number <= 1)) {
        gesture.distance = 0
        return
      }
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1
      gesture.distance += event.deltaY * unit
      if (Math.abs(gesture.distance) < 24) return
      gesture.turned = true
      go(number + (down ? 1 : -1))
    }
    element.addEventListener('wheel', scroll, { passive: false })
    return () => element.removeEventListener('wheel', scroll)
  }, [count, reason, go, number, expanded, page, onPageChange])

  useEffect(() => {
    if (!menu) return
    const dismissOutside = (event: PointerEvent): void => {
      if (event.target instanceof Node && !more.current?.closest('nav')?.contains(event.target))
        setMenu(false)
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    return () => document.removeEventListener('pointerdown', dismissOutside, true)
  }, [menu])

  const touch = useRef<{ x: number; y: number } | undefined>(undefined)
  useLayoutEffect(() => {
    const element = reader.current
    if (!expanded || !element || document.fullscreenElement === element) return
    // A top-layer popover is nonmodal. Keep keyboard and assistive focus within its reader.
    const siblings: HTMLElement[] = []
    for (let child: HTMLElement = element; child.parentElement; child = child.parentElement) {
      for (const sibling of child.parentElement.children) {
        if (sibling !== child && sibling instanceof HTMLElement && !sibling.inert) {
          sibling.inert = true
          siblings.push(sibling)
        }
      }
      if (child.parentElement === document.body) break
    }
    return () => {
      for (const sibling of siblings) sibling.inert = false
    }
  }, [expanded])

  const leave = useCallback(() => {
    if (document.fullscreenElement === reader.current)
      void document.exitFullscreen().catch(() => {})
    if (reader.current?.hasAttribute('popover')) {
      reader.current.hidePopover?.()
      reader.current.removeAttribute('popover')
    }
    setExpanded(false)
    expand.current?.focus({ preventScroll: true })
  }, [])
  useEffect(() => {
    if (!expanded) return
    const onChange = (): void => {
      if (!document.fullscreenElement) leave()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      leave()
    }
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [expanded, leave])
  async function toggleExpanded(): Promise<void> {
    if (expanded) return leave()
    const element = reader.current
    if (!element) return
    const fallback = (): void => {
      if (element.showPopover) {
        element.popover = 'manual'
        element.showPopover()
      }
    }
    if (element.requestFullscreen) {
      try {
        await element.requestFullscreen()
      } catch {
        if (!element.isConnected) return
        fallback()
      }
    } else fallback()
    setExpanded(true)
    expand.current?.focus({ preventScroll: true })
  }
  function retry(): void {
    if (invalidUrl) return
    reader.current?.focus({ preventScroll: true })
    firstPaint.current = false
    pending.current = true
    setRenewFirst(
      session.renew && (reason === 'expired' || reason === 'forbidden') ? reason : undefined,
    )
    setFailure(undefined)
  }
  function fit(pageMode: boolean): void {
    setFitPage(pageMode)
    setManual(false)
    setZoom(1)
    if (menu) more.current?.focus()
    setMenu(false)
  }
  function magnify(factor: number): void {
    setManual(true)
    setZoom((value) => Math.max(0.25, Math.min(4, value * factor)))
  }
  const statusPage = reason ? number : (painted?.number ?? number)
  const expandName = expanded
    ? (labels?.collapse ?? 'Exit fullscreen')
    : (labels?.expand ?? 'Expand reader')
  return (
    <section
      ref={reader}
      aria-label={title}
      data-tl-viewer="pdf"
      data-expanded={expanded || undefined}
      data-page-sized={(size.width > 0 && size.width <= 512 && !expanded) || undefined}
      className={className}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: The reader accepts keyboard page navigation.
      tabIndex={0}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && menu) {
          event.preventDefault()
          event.stopPropagation()
          setMenu(false)
          more.current?.focus()
          return
        }
        if (
          !count ||
          reason ||
          event.target instanceof HTMLInputElement ||
          event.altKey ||
          event.ctrlKey ||
          event.metaKey ||
          event.shiftKey
        )
          return
        switch (event.key) {
          case 'PageDown':
          case 'ArrowRight':
            go(number + 1)
            break
          case 'PageUp':
          case 'ArrowLeft':
            go(number - 1)
            break
          case 'Home':
            go(1)
            break
          case 'End':
            go(count)
            break
          default:
            return
        }
        event.preventDefault()
      }}
    >
      {count !== undefined && (
        // biome-ignore lint/a11y/useKeyWithClickEvents: Native buttons and links dispatch click for keyboard activation.
        <nav
          aria-label={labels?.navigation ?? 'PDF pages'}
          onClick={(event) => {
            if (
              menu &&
              event.target instanceof Element &&
              event.target.closest('.tl-pdf-actions')
            ) {
              setMenu(false)
              more.current?.focus({ preventScroll: true })
            }
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false)
          }}
        >
          <Action
            name={labels?.previous ?? 'Previous page'}
            icon="‹"
            aria-disabled={!!reason || number === 1}
            onClick={() => go(number - 1)}
          />
          <input
            aria-label={labels?.pageInput ?? 'Page number'}
            type="number"
            inputMode="numeric"
            min={1}
            max={count}
            disabled={!!reason}
            value={input}
            onChange={(event) => {
              const value = event.target.value
              setInput(value)
              clearTimeout(editTimer.current)
              if (value) editTimer.current = setTimeout(() => go(Number(value)), 350)
            }}
            onBlur={() => go(Number(input || number))}
            onKeyDown={(event) => {
              if (event.key === 'Enter') go(Number(input || number))
            }}
          />
          <Action
            name={labels?.next ?? 'Next page'}
            icon="›"
            aria-disabled={!!reason || number === count}
            onClick={() => go(number + 1)}
          />
          <Action
            name={labels?.zoomOut ?? 'Zoom out'}
            icon="−"
            disabled={!!reason || zoom <= 0.25}
            onClick={() => magnify(0.8)}
          />
          <Action
            name={labels?.zoomIn ?? 'Zoom in'}
            icon="+"
            disabled={!!reason || zoom >= 4}
            onClick={() => magnify(1.25)}
          />
          <Action
            ref={expand}
            name={expandName}
            icon={expanded ? '⤡' : '⛶'}
            aria-pressed={expanded}
            onClick={toggleExpanded}
          />
          <Action
            ref={more}
            hidden
            aria-controls={actionsId}
            className="tl-pdf-more"
            name={labels?.more ?? 'More actions'}
            icon="⋯"
            aria-expanded={menu}
            onClick={() => setMenu(!menu)}
          />
          <div id={actionsId} className="tl-pdf-actions" data-open={menu || undefined}>
            <button
              type="button"
              disabled={!!reason}
              aria-pressed={!manual && !fitPage}
              onClick={() => fit(false)}
            >
              {labels?.fitWidth ?? 'Fit width'}
            </button>
            <button
              type="button"
              disabled={!!reason}
              aria-pressed={!manual && fitPage}
              onClick={() => fit(true)}
            >
              {labels?.fitPage ?? 'Fit page'}
            </button>
            {originalLink}
          </div>
        </nav>
      )}
      {(!reason || count !== undefined) && (
        <div role="status">
          {count && painted
            ? (labels?.position?.(statusPage, count, painted.percent) ??
              `Page ${statusPage} of ${count}, ${painted.percent}%`)
            : reason
              ? (labels?.page?.(number) ?? `PDF page ${number}`)
              : (loadingFallback ?? 'Loading PDF…')}
        </div>
      )}
      <div
        className="tl-pdf-viewport"
        style={{
          aspectRatio: aspect,
          overflow: 'auto',
          blockSize: 'var(--tl-pdf-block-size, var(--tl-viewer-pdf-height, 70dvh))',
        }}
        ref={viewport}
        onTouchStart={(event) => {
          const point = event.touches[0]
          touch.current =
            event.touches.length === 1 && point ? { x: point.clientX, y: point.clientY } : undefined
        }}
        onTouchCancel={() => {
          touch.current = undefined
        }}
        onTouchEnd={(event) => {
          const start = touch.current
          touch.current = undefined
          const end = event.changedTouches[0]
          const el = event.currentTarget
          if (
            !start ||
            !end ||
            event.touches.length ||
            el.scrollWidth > el.clientWidth ||
            window.getSelection()?.type === 'Range'
          )
            return
          const dx = end.clientX - start.x
          if (Math.abs(dx) >= 50 && Math.abs(dx) > 2 * Math.abs(end.clientY - start.y))
            go(number + (dx < 0 ? 1 : -1))
        }}
      >
        {reason ? (
          <PdfFailure key={reason} reason={reason} onError={onError}>
            {(reason === 'unsupported' ? unsupportedFallback : undefined) ??
              renderError?.(reason, retry) ??
              errorFallback ?? <PdfRetry retry={retry} retryHost={reader} label={labels?.retry} />}
          </PdfFailure>
        ) : (
          <PdfAttempt
            {...session}
            fail={fail}
            renewFirst={renewFirst}
            progress={progress}
            drawing={drawing}
            opened={opened}
            loaded={loaded}
            number={number}
            width={size.width}
            height={fitPage ? Math.min(size.height, visibleHeight ?? size.height) : size.height}
            fitPage={fitPage}
            zoom={zoom}
            label={labels?.page?.(number) ?? `PDF page ${number}`}
          />
        )}
      </div>
    </section>
  )
}
