// @vitest-environment happy-dom
// @vitest-environment-options {"settings":{"navigation":{"disableChildFrameNavigation":true}}}

import type { Preview, PreviewEnvelope } from '@transloadit/viewer/embed'
import type { Root } from 'react-dom/client'

import { preview } from '@transloadit/viewer/embed'
import { DocumentEmbed } from '@transloadit/viewer/react'
import { act, StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const origin = 'https://course-1.tlcdn.com'
const token = `Ax_${'b'.repeat(39)}-`
const url = `${origin}/d/${token}/`
const ready = { source: 'transloadit-preview', v: 1, type: 'ready' } satisfies PreviewEnvelope
let container: HTMLDivElement
let root: Root
const instances: Preview[] = []

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('IntersectionObserver', undefined)
  vi.useFakeTimers()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(async () => {
  await act(() => root.unmount())
  for (const instance of instances.splice(0)) instance.destroy()
  container.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function mount(...args: Parameters<typeof preview>): Preview {
  const instance = preview(...args)
  instances.push(instance)
  return instance
}

function post(frame: HTMLIFrameElement, data: unknown, from = origin): void {
  window.dispatchEvent(
    new MessageEvent('message', { source: frame.contentWindow, origin: from, data }),
  )
}

function currentFrame(): HTMLIFrameElement {
  const frame = container.querySelector('iframe')
  if (!frame) throw new Error('Missing document frame')
  return frame
}

test('embeds a bare token with an accessible title, private referrer and responsive fallback', () => {
  const { iframe } = mount(container, token, { workspace: 'course-1', title: '  ' })
  expect(currentFrame()).toBe(iframe)
  expect(iframe.src).toBe(url)
  expect(iframe.title).toBe('Document')
  expect(iframe.referrerPolicy).toBe('no-referrer')
  expect(iframe.loading).toBe('lazy')
  expect(iframe.allow).toBe('fullscreen')
  expect(iframe.style.width).toBe('100%')
  expect(iframe.style.aspectRatio).toBe('3 / 4')
  expect(iframe.style.minHeight).toBe('400px')
  expect(iframe.style.maxHeight).toBe('80vh')
})

test('preserves link settings and overrides just the supplied options', () => {
  const { iframe } = mount(container, `${url}?lang=nl#page=3&zoom=page`, {
    title: 'Lesson 1',
    height: '70vh',
    zoom: 1.15,
    lang: 'de',
  })
  expect(iframe.src).toBe(`${url}?lang=de#page=3&zoom=115`)
  expect(iframe.title).toBe('Lesson 1')
  expect(iframe.style.height).toBe('70vh')
  expect(iframe.style.minHeight).toBe('')
  expect(iframe.style.maxHeight).toBe('')
  const second = mount(container, `${url}?lang=en#page=3&zoom=width`, { page: 5 })
  expect(second.iframe.src).toBe(`${url}?lang=en#page=5&zoom=width`)
})

test.each([
  [token, {}],
  [token, { workspace: 'other.example/path' }],
  [token, { workspace: 'bad.slug' }],
  [url, { workspace: 'other' }],
  [`${token}x`, { workspace: 'course-1' }],
  [url.replace('https:', 'http:'), {}],
  [url.replace('course-1', 'user@course-1'), {}],
  [url.replace('.com/', '.com.example/'), {}],
  [url.replace('.com/', '.com:8080/'), {}],
  [`${url}media/`, {}],
  [url, { page: 0 }],
  [url, { page: 1.5 }],
  [url, { zoom: Number.NaN }],
  [url, { zoom: 65 }],
] as const)('rejects invalid shares or reader options without echoing the token (#%#)', (input, options) => {
  expect(() => preview(container, input, options)).toThrow(
    expect.objectContaining({
      message: expect.not.stringContaining(token),
    }),
  )
  expect(container.childElementCount).toBe(0)
})

test('isolates same-Workspace frames and supports independent subscriptions and teardown', () => {
  const first = mount(container, url)
  const onReady = vi.fn()
  const second = mount(container, url, { onReady })
  const readyListener = vi.fn()
  const off = second.on('ready', readyListener)
  const pageChange = vi.fn()
  second.on('pageChange', pageChange)
  post(first.iframe, ready)
  post(second.iframe, ready, 'https://other.tlcdn.com')
  expect(onReady).not.toHaveBeenCalled()
  post(second.iframe, ready)
  off()
  post(second.iframe, ready)
  post(second.iframe, { ...ready, type: 'pageChange', page: 7 })
  expect(readyListener).toHaveBeenCalledTimes(1)
  expect(onReady).toHaveBeenCalledTimes(2)
  expect(pageChange).toHaveBeenCalledExactlyOnceWith(7)
  second.destroy()
  second.destroy()
  expect(container.childElementCount).toBe(1)
  expect(currentFrame()).toBe(first.iframe)
})

test('unsubscribing a duplicate leaves the option and later subscriptions intact', () => {
  const readyListener = vi.fn()
  const viewer = mount(container, url, { onReady: readyListener })
  const unsubscribe = viewer.on('ready', readyListener)
  unsubscribe()
  post(viewer.iframe, ready)
  expect(readyListener).toHaveBeenCalledOnce()

  viewer.on('ready', readyListener)
  unsubscribe()
  post(viewer.iframe, ready)
  expect(readyListener).toHaveBeenCalledTimes(3)
})

test('a subscription added during dispatch starts with the next message', () => {
  const viewer = mount(container, url)
  const next = vi.fn()
  const off = viewer.on('ready', () => {
    off()
    viewer.on('ready', next)
  })
  post(viewer.iframe, ready)
  expect(next).not.toHaveBeenCalled()
  post(viewer.iframe, ready)
  expect(next).toHaveBeenCalledOnce()
})

test('ignores malformed and unrelated messages without suppressing a blocked frame error', () => {
  const onError = vi.fn()
  const onReady = vi.fn()
  const onPageChange = vi.fn()
  const { iframe } = mount(container, url, { onError, onReady, onPageChange })
  post(iframe, null)
  post(iframe, [ready])
  post(iframe, { ...ready, source: 'other' })
  post(iframe, { ...ready, v: 2 })
  post(iframe, { ...ready, type: 'other' })
  post(iframe, { ...ready, type: 'error', reason: 'blocked' })
  post(iframe, { ...ready, type: 'pageChange', page: -1 })
  post(iframe, { ...ready, type: 'pageChange', page: '1' })
  post(iframe, { ...ready, type: 'pageChange', page: 1.1 })
  vi.advanceTimersByTime(14_999)
  expect(onReady).not.toHaveBeenCalled()
  expect(onPageChange).not.toHaveBeenCalled()
  expect(onError).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(onError).toHaveBeenCalledExactlyOnceWith('blocked')
  post(iframe, ready)
  expect(onReady).toHaveBeenCalledOnce()
})

test('allows Office preparation to outlast the blocked-frame timeout', () => {
  const onError = vi.fn()
  const onPreparing = vi.fn()
  const onReady = vi.fn()
  const { iframe } = mount(container, url, { onError, onPreparing, onReady })
  post(iframe, { ...ready, type: 'preparing' })
  vi.advanceTimersByTime(90_000)
  post(iframe, ready)
  expect(onPreparing).toHaveBeenCalledOnce()
  expect(onReady).toHaveBeenCalledOnce()
  expect(onError).not.toHaveBeenCalled()
})

test('starts the blocked-frame timer only when a lazy frame comes into view', () => {
  let intersect: (visible: boolean) => void = () => {}
  const disconnect = vi.fn()
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        intersect = (isIntersecting) => callback([{ isIntersecting }])
      }
      observe() {}
      disconnect = disconnect
    },
  )
  const onError = vi.fn()
  mount(container, url, { onError })
  intersect(false)
  vi.advanceTimersByTime(60_000)
  expect(onError).not.toHaveBeenCalled()
  intersect(true)
  expect(disconnect).toHaveBeenCalledOnce()
  vi.advanceTimersByTime(15_000)
  expect(onError).toHaveBeenCalledExactlyOnceWith('blocked')
})

test.each([
  'unavailable',
  'failed',
  'expired',
  'network',
])('forwards %s once without a later timeout', (reason) => {
  const listener = vi.fn()
  const viewer = mount(container, url)
  viewer.on('error', listener)
  post(viewer.iframe, { ...ready, type: 'error', reason })
  vi.advanceTimersByTime(30_000)
  expect(listener).toHaveBeenCalledExactlyOnceWith(reason)
})

test('destroy cancels a pending timeout and leaves existing content in place', () => {
  const onError = vi.fn()
  container.textContent = 'Introduction'
  mount(container, url, { onError }).destroy()
  vi.advanceTimersByTime(30_000)
  expect(onError).not.toHaveBeenCalled()
  expect(container.textContent).toBe('Introduction')
  expect(container.childElementCount).toBe(0)
})

test('DocumentEmbed attaches on the client and updates callbacks and styles without reloading', async () => {
  const onReady = vi.fn()
  const first = (
    <StrictMode>
      <DocumentEmbed
        token={token}
        workspace="course-1"
        page={2}
        zoom="width"
        lang="en"
        onReady={onReady}
      />
    </StrictMode>
  )
  expect(renderToStaticMarkup(first)).toBe('<div></div>')
  await act(() => root.render(first))
  const iframe = currentFrame()
  expect(container.childElementCount).toBe(1)
  expect(iframe.src).toBe(`${url}?lang=en#page=2&zoom=width`)
  const onPageChange = vi.fn()
  await act(() =>
    root.render(
      <StrictMode>
        <DocumentEmbed
          token={token}
          workspace="course-1"
          page={2}
          zoom="width"
          lang="en"
          title="New title"
          height={360}
          onPageChange={onPageChange}
        />
      </StrictMode>,
    ),
  )
  expect(currentFrame()).toBe(iframe)
  expect(iframe.title).toBe('New title')
  expect(iframe.style.height).toBe('360px')
  post(iframe, ready)
  post(iframe, { ...ready, type: 'pageChange', page: 3 })
  expect(onReady).not.toHaveBeenCalled()
  expect(onPageChange).toHaveBeenCalledExactlyOnceWith(3)

  const onError = vi.fn()
  await act(() =>
    root.render(
      <StrictMode>
        <DocumentEmbed src={url} aspectRatio="4 / 3" onError={onError} />
      </StrictMode>,
    ),
  )
  expect(iframe.isConnected).toBe(false)
  expect(currentFrame().src).toBe(url)
  expect(currentFrame().style.aspectRatio).toBe('4 / 3')
  await act(() => root.render(null))
  vi.advanceTimersByTime(30_000)
  expect(container.childElementCount).toBe(0)
  expect(onError).not.toHaveBeenCalled()
})
