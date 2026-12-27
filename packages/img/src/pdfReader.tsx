'use client'

import type { ComponentPropsWithRef, ReactNode } from 'react'

import type { DocumentPreviewReason } from './document.ts'
import type { RenewPdf } from './pdfNetwork.ts'
import type { PdfSessionProps } from './pdfViewer.tsx'
import type { PdfDimensions, PdfZoom } from './pdfZoom.ts'

import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react'

import { PdfFailure, PdfRetry } from './pdfFeedback.tsx'
import { linkedPdfScale, pdfFragment, readPdfFragment } from './pdfFragment.ts'
import { fittedPdfScale, maxAutoPdfScale } from './pdfZoom.ts'

export interface PdfViewerProps {
  src?: string
  /** Immutable asset/version identity when the parent rotates signed URLs. */
  documentKey?: string
  title: string
  filename?: string
  expiresAt?: number
  renew?: RenewPdf
  /** Show a single page (default) or a continuous, virtualized document. */
  layout?: 'page' | 'scroll'
  /** Let a dedicated reader own the page and zoom parameters in the window's URL fragment. */
  syncFragment?: boolean
  /** One-based starting page, used once per document identity. */
  initialPage?: number
  /** One-based page controlled by the host. */
  page?: number
  onPageChange?: (page: number) => void
  /** Controlled fit mode or absolute PDF scale. */
  zoom?: PdfZoom
  onZoomChange?: (zoom: PdfZoom) => void
  expandOnPageTap?: boolean
  autoFocus?: boolean
  timeoutMs?: number
  originalLink?: ReactNode
  /** Language for PDF controls and zoom percentages. Defaults to the inherited HTML language. */
  locale?: string
  labels?: {
    navigation?: string
    previous?: string
    next?: string
    pageInput?: string
    pageCount?: (number: number, count: number) => string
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

function isFullscreen(element: HTMLElement): boolean {
  // The document reports the shadow host when the fullscreen reader is inside a shadow tree.
  const root = element.getRootNode()
  return (root instanceof ShadowRoot ? root : document).fullscreenElement === element
}

const iconPaths = {
  previous: 'm14 5-7 7 7 7',
  next: 'm10 5 7 7-7 7',
  zoomOut: 'M5 12h14',
  zoomIn: 'M5 12h14m-7-7v14',
  fitWidth: 'M3 5v14M21 5v14M6 12h12m-9-3-3 3 3 3m6-6 3 3-3 3',
  fitPage: 'M4 8V4h4m8 0h4v4m0 8v4h-4M8 20H4v-4M9 7h6v10H9z',
  expand: 'M3 9V3h6m6 0h6v6m0 6v6h-6m-6 0H3v-6',
  collapse: 'M9 3v6H3m12-6v6h6m0 6h-6v6M3 15h6v6',
  more: 'M5 12h.1m6.9 0h.1m6.9 0h.1',
}

function Action({
  name,
  icon,
  ...props
}: ComponentPropsWithRef<'button'> & {
  name: string
  icon: keyof typeof iconPaths
}): ReactNode {
  return (
    <button type="button" aria-label={name} title={name} {...props}>
      <svg
        aria-hidden="true"
        focusable="false"
        width="20"
        height="20"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth={icon === 'more' ? 3.5 : 1.75}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d={iconPaths[icon]} />
      </svg>
      <span className="tl-pdf-label">{name}</span>
    </button>
  )
}

/** Keep reading position and controls mounted across replaceable PDF.js sessions. */
export function PdfReader({
  layout = 'page',
  syncFragment = false,
  page,
  initialPage,
  onPageChange,
  zoom: requestedZoom,
  onZoomChange,
  expandOnPageTap = false,
  autoFocus,
  labels,
  locale,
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
  const scrolling = layout === 'scroll'
  const focusTarget = scrolling ? viewport : reader
  const more = useRef<HTMLButtonElement>(null)
  const expand = useRef<HTMLButtonElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [menu, setMenu] = useState(false)
  const actionsId = useId()
  const actions = useRef<HTMLDivElement>(null)
  const [failure, setFailure] = useState<DocumentPreviewReason>()
  const reason = invalidUrl ? 'invalid-url' : failure
  const [renewFirst, setRenewFirst] = useState<'expired' | 'forbidden'>()
  const [count, setCount] = useState<number>()
  const [initial] = useState(() => (syncFragment ? readPdfFragment(location.hash) : {}))
  const [position, setPosition] = useState(() => clampPage(initial.page ?? initialPage))
  const number = clampPage(page ?? position, count)
  const [input, setInput] = useState(String(number))
  const [localZoom, setLocalZoom] = useState<PdfZoom | undefined>(initial.zoom)
  const controlledZoom =
    typeof requestedZoom === 'number' && (!Number.isFinite(requestedZoom) || requestedZoom <= 0)
      ? 'width'
      : requestedZoom
  const zoom = controlledZoom ?? localZoom ?? (scrolling ? 'auto' : 'width')
  const [stepOrigin, setStepOrigin] = useState<{ zoom: number; origin: number }>()
  const beforeFullscreen = useRef<{
    zoom: PdfZoom
    steps: typeof stepOrigin
    native: boolean
    requested?: PdfZoom
  }>(undefined)
  // A controlled host can echo our step or supply a new starting scale of its own.
  useLayoutEffect(() => {
    const snapshot = beforeFullscreen.current
    if (snapshot && controlledZoom !== undefined) {
      if (controlledZoom !== snapshot.requested) {
        snapshot.zoom = controlledZoom
        snapshot.steps = undefined
      }
      snapshot.requested = undefined
    }
    setStepOrigin((steps) => (steps?.zoom === controlledZoom ? steps : undefined))
  }, [controlledZoom])
  const fitPage = zoom === 'page'
  useEffect(() => {
    if (!syncFragment || !count) return
    // Coalesce rapid page changes to stay below Safari's history update rate limit.
    const url = new URL(location.href)
    const next = pdfFragment(url.hash, number, zoom)
    if (url.hash === next) return
    const timer = setTimeout(() => {
      if (location.pathname !== url.pathname || location.hash !== url.hash) return
      url.search = location.search
      url.hash = next
      history.replaceState(history.state, '', url)
    }, 350)
    return () => clearTimeout(timer)
  }, [syncFragment, count, number, zoom])
  const [painted, setPainted] = useState<{
    number: number
    scale: number
    original: PdfDimensions
  }>()
  const [size, setSize] = useState({ width: 0, height: 0 })
  const [inheritedLocale, setInheritedLocale] = useState<string>()
  useLayoutEffect(() => {
    const element = reader.current
    if (locale !== undefined || !element) return
    const update = (): void => {
      setInheritedLocale(element.closest<HTMLElement>('[lang]')?.lang || undefined)
    }
    update()
    const observer = new MutationObserver(update)
    for (let ancestor: HTMLElement | null = element; ancestor; ancestor = ancestor.parentElement) {
      observer.observe(ancestor, { attributeFilter: ['lang'] })
    }
    return () => observer.disconnect()
  }, [locale])
  const percent = useMemo(() => {
    try {
      return new Intl.NumberFormat(locale ?? inheritedLocale, { style: 'percent' })
    } catch (error) {
      // HTML language tags supplied by the host can be malformed.
      if (!(error instanceof RangeError)) throw error
      return new Intl.NumberFormat(undefined, { style: 'percent' })
    }
  }, [locale, inheritedLocale])
  const lastDrawn = useRef<number>(undefined)
  const pending = useRef(true)
  const renders = useRef(0)
  const deadline = useRef<ReturnType<typeof setTimeout>>(undefined)
  const editTimer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const firstPaint = useRef(false)
  const loadCallback = useRef(onLoad)
  useLayoutEffect(() => {
    loadCallback.current = onLoad
  }, [onLoad])
  useLayoutEffect(() => {
    if (autoFocus) focusTarget.current?.focus({ preventScroll: true })
  }, [autoFocus, focusTarget])

  const fail = useCallback((error: DocumentPreviewReason) => {
    pending.current = false
    clearTimeout(editTimer.current)
    if (reader.current?.contains(document.activeElement)) {
      const target = viewport.current?.tabIndex === 0 ? viewport.current : reader.current
      target.focus({ preventScroll: true })
    }
    setFailure((current) => current ?? error)
  }, [])

  const progress = useCallback(() => {
    clearTimeout(deadline.current)
    if (pending.current && !document.hidden)
      deadline.current = setTimeout(() => fail('network'), session.timeoutMs ?? 30_000)
  }, [fail, session.timeoutMs])
  const drawing = useCallback(() => {
    renders.current++
    pending.current = true
    progress()
    return () => {
      if (--renders.current > 0) return
      pending.current = false
      clearTimeout(deadline.current)
    }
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

  const loaded = useCallback(
    (drawn: number, scale: number, original: PdfDimensions) => {
      if (!scrolling && lastDrawn.current !== drawn) viewport.current?.scrollTo(0, 0)
      lastDrawn.current = drawn
      setPainted({ number: drawn, scale, original })
      if (firstPaint.current) return
      firstPaint.current = true
      loadCallback.current?.()
    },
    [scrolling],
  )

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return
      setSize({
        width: Math.floor(entry.contentRect.width),
        height: entry.contentRect.height,
      })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const [clip, setClip] = useState({ top: 0, height: 1 })
  useLayoutEffect(() => {
    const element = viewport.current
    if (scrolling || expanded || !element) return
    const ancestors: HTMLElement[] = []
    for (let parent = element.parentElement; parent; parent = parent.parentElement) {
      ancestors.push(parent)
    }

    // The browser accounts for nested clips, transforms, and dialogs in the top layer.
    // Fractions convert its visual coordinates back to the reader’s layout dimensions.
    const intersection = new IntersectionObserver(
      ([entry]) => {
        if (!entry) return
        const bounds = entry.boundingClientRect
        const visible = entry.intersectionRect
        // A loading fallback can fill the viewport. Fit width can paint the first page
        // at zero height, freeing the space we need to choose the initial fit.
        const container = reader.current
        if (count && container && visible.width > 0 && visible.height > 0) {
          const readerHeight =
            container.getBoundingClientRect().height - bounds.height + visible.height
          const initialFit = visible.width > readerHeight ? 'page' : 'width'
          setLocalZoom((selected) => selected ?? initialFit)
        }
        let top = 0
        let height = 1
        if (visible.height > 0 && bounds.height > 0) {
          // Let a host scroll past the top of a fitted page without chasing that scroll.
          if (!ancestors.some((ancestor) => ancestor.scrollTop > 0)) {
            top = Math.max(0, (visible.top - bounds.top) / bounds.height)
          }
          height = Math.min(1, (visible.bottom - bounds.top) / bounds.height) - top
        }
        setClip((last) => (last.top === top && last.height === height ? last : { top, height }))
      },
      { threshold: Array.from({ length: 101 }, (_, index) => index / 100) },
    )
    const refresh = (): void => {
      // Even a small stage resize can move the page edge without crossing a threshold.
      intersection.unobserve(element)
      intersection.observe(element)
    }
    let scrollFrame: number | undefined
    const onScroll = (event: Event): void => {
      if (scrollFrame !== undefined) return
      if (
        event.target !== document &&
        !(event.target instanceof HTMLElement && ancestors.includes(event.target))
      )
        return
      scrollFrame = requestAnimationFrame(() => {
        scrollFrame = undefined
        refresh()
      })
    }
    document.addEventListener('scroll', onScroll, { capture: true, passive: true })
    intersection.observe(element)
    const resize = new ResizeObserver(refresh)
    resize.observe(element)
    for (const ancestor of ancestors) resize.observe(ancestor)
    return () => {
      document.removeEventListener('scroll', onScroll, true)
      if (scrollFrame !== undefined) cancelAnimationFrame(scrollFrame)
      resize.disconnect()
      intersection.disconnect()
    }
  }, [count, expanded, scrolling])

  const selectPage = useCallback(
    (next: number) => {
      clearTimeout(editTimer.current)
      if (page === undefined) setPosition(next)
      onPageChange?.(next)
    },
    [page, onPageChange],
  )
  const go = useCallback(
    (value: number) => {
      clearTimeout(editTimer.current)
      if (!count || reason) return
      const next = clampPage(Number.isInteger(value) ? value : number, count)
      if (next !== number) selectPage(next)
      setInput(String(page === undefined ? next : number))
    },
    [count, reason, number, selectPage, page],
  )
  useLayoutEffect(() => {
    setInput(String(number))
    return () => clearTimeout(editTimer.current)
  }, [number])
  useEffect(() => {
    if (!syncFragment) return
    const navigate = (): void => {
      const link = readPdfFragment(location.hash)
      if (page === undefined && link.page !== undefined) {
        if (count) go(link.page)
        else setPosition(link.page)
      }
      if (controlledZoom === undefined && link.zoom !== undefined) {
        setStepOrigin(undefined)
        setLocalZoom(link.zoom)
        if (link.zoom !== zoom) onZoomChange?.(link.zoom)
      }
    }
    window.addEventListener('hashchange', navigate)
    return () => window.removeEventListener('hashchange', navigate)
  }, [syncFragment, page, count, go, controlledZoom, zoom, onZoomChange])

  const wheel = useRef({ last: Number.NEGATIVE_INFINITY, direction: 0, distance: 0 })
  useEffect(() => {
    const element = viewport.current
    if (scrolling || !element || !count || reason || (page !== undefined && !onPageChange)) return
    const gesture = wheel.current
    // A gesture can start on the host and continue over the reader. Only the viewport
    // needs a cancelable listener; observe the rest of the document passively.
    const outside = (event: WheelEvent): void => {
      if (event.composedPath().includes(element)) return
      gesture.last = event.timeStamp
      gesture.direction = 0
    }
    const scroll = (event: WheelEvent): void => {
      const fresh = event.timeStamp - gesture.last > 180
      gesture.last = event.timeStamp
      const direction = Math.sign(event.deltaY)
      const atEdge =
        element.scrollHeight - element.clientHeight > 1 &&
        (direction > 0
          ? element.scrollTop + element.clientHeight >= element.scrollHeight - 1
          : element.scrollTop <= 1)
      if (
        !atEdge ||
        event.defaultPrevented ||
        !event.cancelable ||
        event.ctrlKey ||
        event.shiftKey ||
        Math.abs(event.deltaX) >= Math.abs(event.deltaY) ||
        (direction > 0 ? number === count : number === 1)
      ) {
        gesture.direction = 0
        return
      }
      if (fresh) {
        gesture.direction = direction
        gesture.distance = 0
      }
      if (gesture.direction !== direction) {
        gesture.direction = 0
        return
      }
      event.preventDefault()
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1
      gesture.distance += Math.abs(event.deltaY) * unit
      if (gesture.distance < 24) return
      gesture.direction = 0
      go(number + direction)
    }
    document.addEventListener('wheel', outside, { capture: true, passive: true })
    element.addEventListener('wheel', scroll, { passive: false })
    return () => {
      document.removeEventListener('wheel', outside, true)
      element.removeEventListener('wheel', scroll)
    }
  }, [count, reason, go, number, page, onPageChange, scrolling])

  useEffect(() => {
    if (!menu) return
    const dismissOutside = (event: PointerEvent): void => {
      const path = event.composedPath()
      if (
        more.current &&
        actions.current &&
        !path.includes(more.current) &&
        !path.includes(actions.current)
      )
        setMenu(false)
    }
    document.addEventListener('pointerdown', dismissOutside, true)
    return () => document.removeEventListener('pointerdown', dismissOutside, true)
  }, [menu])

  const touch = useRef<{ x: number; y: number } | undefined>(undefined)
  useLayoutEffect(() => {
    const element = reader.current
    if (!expanded || !element || isFullscreen(element)) return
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
    if (reader.current && isFullscreen(reader.current)) {
      // Restore focus on fullscreenchange, once the host is interactive again.
      void document.exitFullscreen().catch(() => {})
      return
    }
    // Removing the attribute closes the popover even if the imperative API is unavailable.
    reader.current?.removeAttribute('popover')
    const previous = beforeFullscreen.current
    beforeFullscreen.current = undefined
    if (previous) {
      setStepOrigin(previous.steps)
      if (previous.zoom !== zoom) {
        if (controlledZoom === undefined) setLocalZoom(previous.zoom)
        onZoomChange?.(previous.zoom)
      }
    }
    setMenu(false)
    setExpanded(false)
    expand.current?.focus({ preventScroll: true })
  }, [controlledZoom, onZoomChange, zoom])
  // An inline host callback can change during a tap or a pending fullscreen request.
  const leaveRef = useRef(leave)
  // A host dialog may also handle Escape. Native fullscreen and popovers can open before
  // React commits the expanded controls, so listen across that transition too.
  useLayoutEffect(() => {
    leaveRef.current = leave
    const element = reader.current
    if (!element) return
    const onChange = (): void => {
      // When a fullscreen reader is detached, the browser targets the document instead.
      if (beforeFullscreen.current?.native && !isFullscreen(element)) leave()
    }
    const onKey = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || (!menu && !beforeFullscreen.current)) return
      // Safari can leave focus on the host or body after a pointer opens More actions.
      if (!expanded && event.target !== document.body) {
        const host = element.closest('dialog, [role="dialog"]') ?? element
        if (!event.composedPath().includes(host)) return
      }
      event.preventDefault()
      event.stopPropagation()
      if (menu) {
        setMenu(false)
        more.current?.focus({ preventScroll: true })
      } else leave()
    }
    document.addEventListener('fullscreenchange', onChange)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('fullscreenchange', onChange)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [expanded, leave, menu])
  const enter = useCallback(async (): Promise<void> => {
    const element = reader.current
    if (!element || beforeFullscreen.current) return
    const snapshot = { zoom, steps: stepOrigin, native: false }
    beforeFullscreen.current = snapshot
    if (element.requestFullscreen) {
      try {
        await element.requestFullscreen()
        snapshot.native = true
      } catch {
        // A host can disallow native fullscreen even when the API is present.
      }
    }
    // Escape can cancel a pending request. Never reopen the reader on a late result.
    if (beforeFullscreen.current !== snapshot) {
      if (!beforeFullscreen.current && snapshot.native && isFullscreen(element)) leaveRef.current()
      return
    }
    if (!element.isConnected) {
      beforeFullscreen.current = undefined
      return
    }
    if (snapshot.native && !isFullscreen(element)) {
      leaveRef.current()
      return
    }
    if (!snapshot.native && element.showPopover) {
      element.popover = 'manual'
      element.showPopover()
    }
    setExpanded(true)
    expand.current?.focus({ preventScroll: true })
  }, [zoom, stepOrigin])
  function retry(): void {
    if (invalidUrl) return
    focusTarget.current?.focus({ preventScroll: true })
    setPainted(undefined)
    firstPaint.current = false
    pending.current = true
    setRenewFirst(
      session.renew && (reason === 'expired' || reason === 'forbidden') ? reason : undefined,
    )
    setFailure(undefined)
  }
  function changeZoom(next: PdfZoom): void {
    if (onZoomChange && controlledZoom !== undefined && beforeFullscreen.current)
      beforeFullscreen.current.requested = next
    if (controlledZoom === undefined) setLocalZoom(next)
    onZoomChange?.(next)
  }
  function closeMenu(): void {
    if (!menu) return
    setMenu(false)
    more.current?.focus({ preventScroll: true })
  }
  function fit(mode: 'width' | 'page'): void {
    setStepOrigin(undefined)
    changeZoom(mode)
    closeMenu()
  }
  const height = fitPage && !expanded && !scrolling ? size.height * clip.height : size.height
  const currentScale =
    typeof zoom === 'number'
      ? zoom
      : painted?.number === number
        ? fittedPdfScale(zoom, { width: size.width, height }, painted.original)
        : 0
  const fitsWidth = zoom === 'width' || (zoom === 'auto' && currentScale < maxAutoPdfScale)
  // Preserve the quarter-to-four-times range of the fit that started this series of zoom steps.
  const origin = stepOrigin?.zoom === zoom ? stepOrigin.origin : currentScale
  function stepScale(value: number): number {
    return syncFragment && value ? linkedPdfScale(value) : value
  }
  const smaller = stepScale(Math.max(origin / 4, currentScale * 0.8))
  const larger = stepScale(Math.min(origin * 4, currentScale * 1.25))
  function magnify(next: number): void {
    setStepOrigin({ zoom: next, origin })
    changeZoom(next)
  }
  const viewportStyle = {
    aspectRatio: scrolling
      ? undefined
      : painted
        ? painted.original.width / painted.original.height
        : 1,
    overflow: 'auto',
    blockSize: 'var(--tl-pdf-block-size, var(--tl-viewer-pdf-height, 70dvh))',
    '--tl-pdf-visible-height': fitPage && !expanded ? `${height}px` : undefined,
    '--tl-pdf-visible-top': fitPage && !expanded ? `${size.height * clip.top}px` : undefined,
  } as const
  const compact = size.width > 0 && size.width <= 512 && !expanded
  useLayoutEffect(() => {
    const element = viewport.current
    if (!expandOnPageTap || !compact || menu || !element) return
    let start: PointerEvent | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    function cancel(): void {
      start = undefined
      clearTimeout(timer)
      timer = undefined
    }
    function down(event: PointerEvent): void {
      const secondTap = timer !== undefined
      cancel()
      if (
        !secondTap &&
        event.isPrimary &&
        event.button === 0 &&
        event.target instanceof Element &&
        element?.contains(event.target) &&
        event.target.closest('.tl-pdf-sheet') &&
        !(event.pointerType === 'mouse' && event.target.closest('.tl-pdf-text span')) &&
        window.getSelection()?.type !== 'Range'
      )
        start = event
    }
    function move(event: PointerEvent): void {
      if (start && Math.hypot(event.clientX - start.clientX, event.clientY - start.clientY) > 8)
        cancel()
    }
    function up(event: PointerEvent): void {
      move(event)
      const first = start
      start = undefined
      if (
        first?.pointerId !== event.pointerId ||
        event.timeStamp - first.timeStamp > 350 ||
        !(event.target instanceof Element && event.target.closest('.tl-pdf-sheet')) ||
        window.getSelection()?.type === 'Range'
      )
        return
      // Request native fullscreen within the desktop user gesture. Touch waits for a double tap.
      if (event.pointerType !== 'touch') {
        void enter()
        return
      }
      timer = setTimeout(() => {
        timer = undefined
        if (window.getSelection()?.type !== 'Range') void enter()
      }, 350)
    }
    function selectionChanged(): void {
      if (window.getSelection()?.type === 'Range') cancel()
    }
    const events = new AbortController()
    const options = { capture: true, signal: events.signal }
    document.addEventListener('pointerdown', down, options)
    element.addEventListener('pointermove', move, options)
    element.addEventListener('pointerup', up, options)
    element.addEventListener('pointercancel', cancel, options)
    element.addEventListener('contextmenu', cancel, options)
    document.addEventListener('selectionchange', selectionChanged, options)
    return () => {
      events.abort()
      cancel()
    }
  }, [compact, enter, expandOnPageTap, menu])
  const zoomPercent = Math.round((painted?.scale ?? 0) * 100)
  const formattedZoom = percent.format(zoomPercent / 100)
  const statusPage = reason || scrolling ? number : (painted?.number ?? number)
  const expandName = expanded
    ? (labels?.collapse ?? 'Exit fullscreen')
    : (labels?.expand ?? 'Expand reader')
  return (
    <section
      ref={reader}
      aria-label={scrolling ? undefined : title}
      data-tl-viewer="pdf"
      data-expanded={expanded || undefined}
      data-page-sized={(!scrolling && compact) || undefined}
      className={className}
      tabIndex={scrolling ? undefined : 0}
      onKeyDown={(event) => {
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
        if (scrolling) {
          // WebKit can interrupt a long animated key jump when a mixed-size page is measured.
          const element = viewport.current
          if (
            element &&
            event.target === element &&
            (event.key === 'Home' || event.key === 'End')
          ) {
            event.preventDefault()
            const start = element.scrollTop
            element.scrollTo({
              top: event.key === 'Home' ? 0 : element.scrollHeight,
              behavior: 'instant',
            })
            if (start === element.scrollTop) go(event.key === 'Home' ? 1 : count)
          }
          return
        }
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
        <nav
          lang={locale}
          aria-label={labels?.navigation ?? 'PDF pages'}
          onClickCapture={(event) => {
            if (event.target instanceof Element && event.target.closest('.tl-pdf-download'))
              closeMenu()
          }}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setMenu(false)
          }}
        >
          <div className="tl-pdf-group">
            <Action
              name={labels?.previous ?? 'Previous page'}
              icon="previous"
              aria-disabled={!!reason || number === 1}
              onClick={() => go(number - 1)}
            />
            <input
              aria-label={labels?.pageInput ?? 'Page number'}
              aria-valuetext={
                input === String(number)
                  ? (labels?.pageCount?.(number, count) ??
                    (labels?.pageInput ? undefined : `Page ${number} of ${count}`))
                  : undefined
              }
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
            <span className="tl-pdf-count">/ {count}</span>
            <Action
              name={labels?.next ?? 'Next page'}
              icon="next"
              aria-disabled={!!reason || number === count}
              onClick={() => go(number + 1)}
            />
          </div>
          <div className="tl-pdf-action-anchor">
            <Action
              ref={more}
              aria-controls={actionsId}
              className="tl-pdf-more"
              name={labels?.more ?? 'More actions'}
              icon="more"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            />
            <div
              ref={actions}
              id={actionsId}
              className="tl-pdf-actions"
              data-open={menu || undefined}
            >
              <div className="tl-pdf-group">
                <Action
                  name={labels?.zoomOut ?? 'Zoom out'}
                  icon="zoomOut"
                  disabled={!!reason}
                  aria-disabled={!currentScale || smaller >= currentScale}
                  onClick={() => {
                    if (smaller < currentScale) magnify(smaller)
                  }}
                />
                <span className="tl-pdf-zoom">{painted && formattedZoom}</span>
                <Action
                  name={labels?.zoomIn ?? 'Zoom in'}
                  icon="zoomIn"
                  disabled={!!reason}
                  aria-disabled={!currentScale || larger <= currentScale}
                  onClick={() => {
                    if (larger > currentScale) magnify(larger)
                  }}
                />
              </div>
              <div className="tl-pdf-group">
                <Action
                  name={labels?.fitWidth ?? 'Fit width'}
                  icon="fitWidth"
                  disabled={!!reason}
                  aria-pressed={fitsWidth}
                  onClick={() => fit('width')}
                />
                <Action
                  name={labels?.fitPage ?? 'Fit page'}
                  icon="fitPage"
                  disabled={!!reason}
                  aria-pressed={fitPage}
                  onClick={() => fit('page')}
                />
              </div>
              {originalLink && <span className="tl-pdf-download">{originalLink}</span>}
            </div>
          </div>
          <Action
            ref={expand}
            name={expandName}
            icon={expanded ? 'collapse' : 'expand'}
            aria-pressed={expanded}
            onClick={expanded ? leave : enter}
          />
        </nav>
      )}
      {(!reason || count !== undefined) && (
        <div
          role="status"
          lang={locale}
          className={painted || reason ? 'tl-pdf-status' : undefined}
        >
          {count && painted
            ? (labels?.position?.(statusPage, count, zoomPercent) ??
              `Page ${statusPage} of ${count}, ${formattedZoom}`)
            : reason
              ? (labels?.page?.(number) ?? `PDF page ${number}`)
              : (loadingFallback ?? 'Loading PDF…')}
        </div>
      )}
      <div
        className="tl-pdf-viewport"
        {...(scrolling && { role: 'region', 'aria-label': title })}
        tabIndex={scrolling ? 0 : -1}
        style={viewportStyle}
        ref={viewport}
        onTouchStart={(event) => {
          if (scrolling) return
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
              errorFallback ?? (
                <PdfRetry retry={retry} retryHost={focusTarget} label={labels?.retry} />
              )}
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
            viewport={viewport}
            scrolling={scrolling}
            onScrollPage={selectPage}
            number={number}
            drawable={size.width > 0 || (painted?.number === number && painted.scale === zoom)}
            width={size.width}
            height={height}
            zoom={zoom}
            pageLabel={labels?.page}
          />
        )}
      </div>
    </section>
  )
}
