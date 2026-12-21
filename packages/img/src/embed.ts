import type { EmbedFrameOptions } from './embedFrame.ts'

import { embedUrl, isPage, styleEmbed } from './embedFrame.ts'

/** Reasons reported by the hosted document page. */
export type PreviewErrorReason = 'unavailable' | 'failed' | 'expired' | 'network'

/** The page reports status and page numbers only. */
export type PreviewMessage =
  | { type: 'preparing' }
  | { type: 'ready' }
  | { type: 'pageChange'; page: number }
  | { type: 'error'; reason: PreviewErrorReason }

/** Version 1 of the hosted document postMessage bridge. */
export type PreviewEnvelope = PreviewMessage & { source: 'transloadit-preview'; v: 1 }

/** Only the parent can report a silent or refused frame. */
export type EmbedErrorReason = PreviewErrorReason | 'blocked'

interface PreviewEvents {
  preparing: []
  ready: []
  pageChange: [page: number]
  error: [reason: EmbedErrorReason]
}

type Listener<K extends keyof PreviewEvents> = (...args: PreviewEvents[K]) => void

export interface PreviewOptions extends EmbedFrameOptions {
  onPreparing?: Listener<'preparing'>
  onReady?: Listener<'ready'>
  onPageChange?: Listener<'pageChange'>
  onError?: Listener<'error'>
}

export interface Preview {
  readonly iframe: HTMLIFrameElement
  /** Subscribe until the returned function is called or the preview is destroyed. */
  on<K extends keyof PreviewEvents>(type: K, listener: Listener<K>): () => void
  destroy(): void
}

function isPreviewEnvelope(data: unknown): data is PreviewEnvelope {
  if (
    typeof data !== 'object' ||
    data === null ||
    Array.isArray(data) ||
    !('source' in data) ||
    data.source !== 'transloadit-preview' ||
    !('v' in data) ||
    data.v !== 1 ||
    !('type' in data)
  )
    return false
  switch (data.type) {
    case 'preparing':
    case 'ready':
      return true
    case 'pageChange':
      return 'page' in data && isPage(data.page)
    case 'error':
      return (
        'reason' in data &&
        (data.reason === 'unavailable' ||
          data.reason === 'failed' ||
          data.reason === 'expired' ||
          data.reason === 'network')
      )
    default:
      return false
  }
}

/** Append a lazy hosted document preview to a container without replacing its children. */
export function preview(el: Element, urlOrToken: string, opts: PreviewOptions = {}): Preview {
  const view = el.ownerDocument.defaultView
  if (!view) throw new TypeError('The preview container needs a browser window')
  const url = embedUrl(urlOrToken, opts)
  const iframe = el.ownerDocument.createElement('iframe')
  iframe.allow = 'fullscreen'
  iframe.referrerPolicy = 'no-referrer'
  iframe.loading = 'lazy'
  styleEmbed(iframe, opts)
  iframe.src = url.href

  const listeners: { [K in keyof PreviewEvents]: Set<Listener<K>> } = {
    preparing: new Set(),
    ready: new Set(),
    pageChange: new Set(),
    error: new Set(),
  }
  let destroyed = false
  function on<K extends keyof PreviewEvents>(type: K, listener: Listener<K>): () => void {
    const set = listeners[type]
    // Each registration owns its unsubscribe, even when two callers share a callback.
    const subscription: Listener<K> = (...args) => listener(...args)
    if (!destroyed) set.add(subscription)
    return () => {
      set.delete(subscription)
    }
  }
  if (opts.onPreparing) on('preparing', opts.onPreparing)
  if (opts.onReady) on('ready', opts.onReady)
  if (opts.onPageChange) on('pageChange', opts.onPageChange)
  if (opts.onError) on('error', opts.onError)

  function emit<K extends keyof PreviewEvents>(type: K, ...args: PreviewEvents[K]): void {
    // A listener can re-render the host and subscribe again while handling this message.
    for (const listener of [...listeners[type]]) {
      if (listeners[type].has(listener)) listener(...args)
    }
  }

  // A lazy iframe can wait offscreen indefinitely. Any bridge message, including a long
  // Office conversion's “preparing”, proves that the page was allowed to run.
  let observer: IntersectionObserver | undefined
  let timeout: number | undefined
  const stopWaiting = (): void => {
    observer?.disconnect()
    observer = undefined
    view.clearTimeout(timeout)
    timeout = undefined
  }
  function receive({ origin, source, data }: MessageEvent<unknown>): void {
    if (!source || source !== iframe.contentWindow || origin !== url.origin) return
    if (!isPreviewEnvelope(data)) return
    stopWaiting()
    if (data.type === 'error') emit('error', data.reason)
    else if (data.type === 'pageChange') emit('pageChange', data.page)
    else emit(data.type)
  }

  el.append(iframe)
  view.addEventListener('message', receive)
  const startWaiting = (): void => {
    timeout = view.setTimeout(() => emit('error', 'blocked'), 15_000)
  }
  if (typeof view.IntersectionObserver === 'function') {
    observer = new view.IntersectionObserver((entries) => {
      if (!observer || !entries.some((entry) => entry.isIntersecting)) return
      observer.disconnect()
      observer = undefined
      startWaiting()
    })
    observer.observe(iframe)
  } else startWaiting()

  return {
    iframe,
    on,
    destroy() {
      if (destroyed) return
      destroyed = true
      stopWaiting()
      view.removeEventListener('message', receive)
      for (const set of Object.values(listeners)) set.clear()
      iframe.remove()
    },
  }
}
