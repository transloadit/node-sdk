import type { StorageAssetReceipt, StorageImageReceipt } from '@transloadit/viewer/react'

import { parseSmartCdnUrl } from '@transloadit/utils'
import { createNextStorageRoute } from '@transloadit/viewer/next'
import { getStorageAssetHref, Image } from '@transloadit/viewer/react'
import { createStorageRoute } from '@transloadit/viewer/server'
import { renderToStaticMarkup } from 'react-dom/server'
import { rgbaToThumbHash, thumbHashToDataURL } from 'thumbhash'
import { afterEach, expect, test, vi } from 'vitest'

const receipt = {
  workspace: 'album',
  asset_id: 'A'.repeat(22),
  version_id: `${'B'.repeat(21)}A`,
  path: 'photos/Canal house.jpg',
  size: 1000,
  mime: 'image/jpeg',
  width: 1001,
  height: 773,
}
const credentials = { workspace: 'album', authKey: 'test-key', authSecret: 'test-secret' }
const origin = 'https://app.example'
const thumbhash = Buffer.from(rgbaToThumbHash(1, 1, [45, 110, 160, 255])).toString('base64')

function preview(src: StorageImageReceipt = receipt, props = {}): string {
  const html = renderToStaticMarkup(<Image src={src} alt="Canal house" {...props} />)
  const url = /<img[^>]* src="([^"]+)"/.exec(html)?.[1]
  if (url === undefined) throw new Error('Image did not render a fallback')
  return url.replaceAll('&amp;', '&')
}

function request(url = preview(), method = 'GET', cookie = 'session=allowed'): Request {
  return new Request(new URL(url, origin), { method, headers: { cookie } })
}

function mutate(params: Record<string, string | undefined>, url = preview()): string {
  const changed = new URL(url, origin)
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) changed.searchParams.set(key, value)
  }
  return changed.href
}

function route(asset: StorageAssetReceipt | null = receipt) {
  const authorizeAsset = vi.fn(({ request: req }: { request: Request }) =>
    req.headers.get('cookie') === 'session=allowed' ? asset : null,
  )
  return { ...createStorageRoute({ ...credentials, authorizeAsset }), authorizeAsset }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

test('Next resolves credentials per request and recovers without recreating the route', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('TRANSLOADIT_KEY', undefined)
  vi.stubEnv('TRANSLOADIT_SECRET', undefined)
  vi.stubEnv('TRANSLOADIT_WORKSPACE', undefined)
  const authorizeAsset = vi.fn(() => receipt)
  const { GET, HEAD } = createNextStorageRoute({ authorizeAsset })
  expect(error).not.toHaveBeenCalled()

  const missing = await GET(request())
  expect(missing.status).toBe(500)
  expect(missing.headers.get('cache-control')).toBe('private, no-store')
  expect(missing.headers.has('location')).toBe(false)
  expect(await missing.text()).toBe('Storage route is not configured.')
  expect(error).toHaveBeenCalledExactlyOnceWith(
    '[Viewer] Missing or invalid Storage configuration: TRANSLOADIT_KEY, TRANSLOADIT_SECRET, TRANSLOADIT_WORKSPACE.',
  )
  expect(authorizeAsset).not.toHaveBeenCalled()

  vi.stubEnv('TRANSLOADIT_KEY', credentials.authKey)
  vi.stubEnv('TRANSLOADIT_SECRET', credentials.authSecret)
  vi.stubEnv('TRANSLOADIT_WORKSPACE', credentials.workspace)
  const configured = await GET(request())
  expect(configured.status).toBe(307)
  const location = new URL(configured.headers.get('location') ?? '')
  expect(location.searchParams.get('auth_key')).toBe(credentials.authKey)

  vi.stubEnv('TRANSLOADIT_KEY', 'rotated-key')
  const rotated = await HEAD(request(undefined, 'HEAD'))
  expect(rotated.status).toBe(307)
  expect(new URL(rotated.headers.get('location') ?? '').searchParams.get('auth_key')).toBe(
    'rotated-key',
  )
  vi.stubEnv('TRANSLOADIT_SECRET', '  ')
  const unavailable = await HEAD(request(undefined, 'HEAD'))
  expect(unavailable.status).toBe(500)
  expect(await unavailable.text()).toBe('')
  expect(error).toHaveBeenLastCalledWith(
    '[Viewer] Missing or invalid Storage configuration: TRANSLOADIT_SECRET.',
  )
  expect(authorizeAsset).toHaveBeenCalledTimes(2)
})

test.each([
  { workspace: credentials.workspace },
  { authKey: credentials.authKey },
  { authSecret: credentials.authSecret },
  credentials,
])('Next accepts independent overrides and preserves the Web route options %j', async (overrides) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2030-01-01T00:01:05Z'))
  vi.stubEnv('TRANSLOADIT_WORKSPACE', 'workspace' in overrides ? 'other' : credentials.workspace)
  vi.stubEnv('TRANSLOADIT_KEY', 'authKey' in overrides ? 'other' : credentials.authKey)
  vi.stubEnv('TRANSLOADIT_SECRET', 'authSecret' in overrides ? 'other' : credentials.authSecret)
  const options = {
    authorizeAsset: () => receipt,
    lifetimeMs: 300_000,
    rotationIntervalMs: 150_000,
    baseUrl: 'https://cdn.example/file/{workspace}',
  }
  const next = createNextStorageRoute({ ...options, ...overrides })
  const explicit = createStorageRoute({ ...options, ...credentials })
  const expected = await explicit.GET(request())
  const response = await next.GET(request())
  expect(response.status).toBe(307)
  expect(response.headers.get('location')).toBe(expected.headers.get('location'))
})

test('Next keeps invalid config private and never falls back from an empty override', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('TRANSLOADIT_SECRET', credentials.authSecret)
  const authorizeAsset = vi.fn(() => receipt)
  const empty = createNextStorageRoute({ ...credentials, authSecret: '', authorizeAsset })
  expect((await empty.GET(request())).status).toBe(500)
  expect(error).toHaveBeenLastCalledWith(
    '[Viewer] Missing or invalid Storage configuration: authSecret.',
  )

  const invalid = createNextStorageRoute({
    ...credentials,
    workspace: 'private value',
    authorizeAsset,
  })
  const response = await invalid.GET(request())
  expect(response.status).toBe(500)
  expect(await response.text()).toBe('Storage route is not configured.')
  expect(error).toHaveBeenLastCalledWith(
    '[Viewer] Missing or invalid Storage configuration: workspace.',
  )
  expect(authorizeAsset).not.toHaveBeenCalled()
})

test('Next rejects padded credentials and logs each configuration failure once until recovery', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('TRANSLOADIT_KEY', credentials.authKey)
  vi.stubEnv('TRANSLOADIT_SECRET', 'private-value\n')
  const authorizeAsset = vi.fn(() => receipt)
  const { GET, HEAD } = createNextStorageRoute({ workspace: credentials.workspace, authorizeAsset })
  expect((await GET(request())).status).toBe(500)
  expect((await HEAD(request(undefined, 'HEAD'))).status).toBe(500)
  expect(error).toHaveBeenCalledExactlyOnceWith(
    '[Viewer] Missing or invalid Storage configuration: TRANSLOADIT_SECRET.',
  )
  vi.stubEnv('TRANSLOADIT_SECRET', credentials.authSecret)
  vi.stubEnv('TRANSLOADIT_KEY', ' padded-key')
  expect((await GET(request())).status).toBe(500)
  expect(error).toHaveBeenLastCalledWith(
    '[Viewer] Missing or invalid Storage configuration: TRANSLOADIT_KEY.',
  )
  expect(authorizeAsset).not.toHaveBeenCalled()
  vi.stubEnv('TRANSLOADIT_KEY', credentials.authKey)
  expect((await GET(request())).status).toBe(307)
  vi.stubEnv('TRANSLOADIT_KEY', undefined)
  expect((await GET(request())).status).toBe(500)
  expect(error).toHaveBeenCalledTimes(3)
})

test.each([
  { authKey: null },
  { authSecret: null },
  { workspace: null },
])('Next never falls back from an explicit null override %j', async (override) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('TRANSLOADIT_KEY', credentials.authKey)
  vi.stubEnv('TRANSLOADIT_SECRET', credentials.authSecret)
  vi.stubEnv('TRANSLOADIT_WORKSPACE', credentials.workspace)
  const authorizeAsset = vi.fn(() => receipt)
  // @ts-expect-error JavaScript callers can supply null through a configuration file.
  const { GET } = createNextStorageRoute({ ...override, authorizeAsset })
  expect((await GET(request())).status).toBe(500)
  expect(authorizeAsset).not.toHaveBeenCalled()
})

test('Next rejects unsupported methods and malformed requests before looking up credentials', async () => {
  vi.stubEnv('TRANSLOADIT_SECRET', undefined)
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const { GET } = createNextStorageRoute({ authorizeAsset: () => receipt })
  const response = await GET(request(undefined, 'POST'))
  expect(response.status).toBe(405)
  expect(response.headers.get('allow')).toBe('GET, HEAD')
  expect((await GET(request(mutate({ action: 'unknown' })))).status).toBe(404)
  expect(error).not.toHaveBeenCalled()
})

test.each([
  [{ lifetimeMs: 0 }, /lifetimeMs/],
  [{ rotationIntervalMs: 0 }, /rotationIntervalMs/],
  [{ baseUrl: 'invalid' }, /baseUrl/],
  [{ policy: { widths: [] } }, /Policy widths/],
] as const)('Next identifies invalid static options before serving requests %j', (option, message) => {
  expect(() => createNextStorageRoute({ authorizeAsset: () => receipt, ...option })).toThrow(
    message,
  )
})

test('Next snapshots the rendition policy but checks access again on every request', async () => {
  const policy = { maximumWidth: 320 }
  const url = preview(receipt, { policy })
  const authorizeAsset = vi.fn((): StorageAssetReceipt | null => receipt)
  const { GET, HEAD } = createNextStorageRoute({ ...credentials, policy, authorizeAsset })
  policy.maximumWidth = 1001
  expect((await GET(request(preview()))).status).toBe(404)
  expect((await GET(request(url))).status).toBe(307)
  authorizeAsset.mockReturnValue(null)
  expect((await HEAD(request(url, 'HEAD'))).status).toBe(404)
})

test.each([
  ['asset_id', 'photo-1', /Storage receipt asset_id must be a canonical 22-character base64url ID/],
  [
    'version_id',
    'version-1',
    /Storage receipt version_id must be a canonical 22-character base64url ID/,
  ],
  [
    'asset_id',
    'B'.repeat(22),
    /Storage receipt asset_id must be a canonical 22-character base64url ID/,
  ],
  ['workspace', '', /Storage receipt workspace must be a nonempty string/],
] as const)('names an invalid %s without requiring callers to inspect package internals', (field, value, message) => {
  const invalid = { ...receipt, [field]: value }
  expect(() => preview(invalid)).toThrow(message)
  expect(() => getStorageAssetHref(invalid, { action: 'download' })).toThrow(message)
})

test('React opts into receipt blur without changing URLs, markup semantics or loading behavior', () => {
  const src: StorageImageReceipt = { ...receipt, thumbhash, has_alpha: false }
  const markup = renderToStaticMarkup(<Image src={src} alt="Canal house" placeholder="blur" />)
  expect(markup).toContain(thumbHashToDataURL(Buffer.from(thumbhash, 'base64')))
  expect(markup).toContain('loading="lazy"')
  expect(markup).not.toMatch(/placeholder=|onload=/i)
  expect(preview(src, { placeholder: 'blur' })).toBe(preview(src))
  expect(renderToStaticMarkup(<Image src={src} alt="Canal house" />)).not.toContain('data:image/')
  expect(
    renderToStaticMarkup(<Image src={src} alt="Canal house" placeholder="empty" />),
  ).not.toContain('data:image/')
})

test.each([
  { has_alpha: true, hasAlpha: undefined, blur: false },
  { has_alpha: true, hasAlpha: false, blur: false },
  { has_alpha: false, hasAlpha: true, blur: true },
])('React respects canonical alpha metadata: %j', ({ has_alpha, hasAlpha, blur }) => {
  const src: StorageImageReceipt = { ...receipt, thumbhash, has_alpha, hasAlpha }
  const markup = renderToStaticMarkup(<Image src={src} alt="Receipt" placeholder="blur" />)
  expect(markup.includes('data:image/')).toBe(blur)
})

test('React preserves alpha even without receipt alpha metadata', () => {
  const src = {
    ...receipt,
    thumbhash: Buffer.from(rgbaToThumbHash(1, 1, [45, 110, 160, 128])).toString('base64'),
  }
  expect(
    renderToStaticMarkup(<Image src={src} alt="Transparent" placeholder="blur" />),
  ).not.toContain('data:image/')
})

test.each([
  'contain',
  'none',
  'scale-down',
] as const)('React does not leave a placeholder visible beside a loaded %s image', (objectFit) => {
  const src = { ...receipt, thumbhash }
  const markup = renderToStaticMarkup(
    <Image src={src} alt="Letterboxed" placeholder="blur" objectFit={objectFit} />,
  )
  expect(markup).not.toContain('data:image/')
})

test.each([
  undefined,
  '',
  'not base64',
  'A'.repeat(28),
  'A'.repeat(48),
  `${thumbhash}====`,
])('React ignores absent or malformed ThumbHash %j with only a development note', (hash) => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.stubEnv('NODE_ENV', 'development')
  const src = { ...receipt, thumbhash: hash }
  expect(
    renderToStaticMarkup(<Image src={src} alt="Missing blur" placeholder="blur" />),
  ).not.toContain('data:image/')
  expect(warn).toHaveBeenCalledWith(expect.stringContaining('no usable thumbhash'))
  warn.mockClear()
  vi.stubEnv('NODE_ENV', 'production')
  renderToStaticMarkup(<Image src={src} alt="Missing blur" placeholder="blur" />)
  expect(warn).not.toHaveBeenCalled()
})

test('receipt blur decodes without Node Buffer or process in the browser', () => {
  const expected = thumbHashToDataURL(Buffer.from(thumbhash, 'base64'))
  vi.stubGlobal('Buffer', undefined)
  vi.stubGlobal('process', undefined)
  const src = { ...receipt, thumbhash }
  expect(renderToStaticMarkup(<Image src={src} alt="Browser" placeholder="blur" />)).toContain(
    expected,
  )
})

test.each([
  'GET',
  'HEAD',
])('%s authorizes the exact preview and redirects without storing auth', async (method) => {
  const handler = route()
  const req = request(undefined, method)
  const response = await handler.GET(req)
  expect(response.status).toBe(307)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(response.headers.get('vary')).toBe('Cookie, Authorization')
  expect(await response.text()).toBe('')
  expect(handler.authorizeAsset).toHaveBeenCalledExactlyOnceWith({
    request: req,
    asset_id: receipt.asset_id,
    version_id: receipt.version_id,
    action: 'preview',
  })
  const location = new URL(response.headers.get('location') ?? '')
  expect(location.pathname.split('/')[1]).toBe('builtin%2Fstorage-preview%400.0.4')
  expect(parseSmartCdnUrl(location.href)).toMatchObject({
    workspace: 'album',
    template: 'builtin/storage-preview@0.0.4',
    input: receipt.asset_id,
    urlParams: {
      v: receipt.version_id,
      w: '1001',
      h: '773',
    },
  })
})

test.each([
  'original',
  'download',
] as const)('GET and HEAD deliver %s for non-image receipts', async (action) => {
  const video = {
    ...receipt,
    width: undefined,
    height: undefined,
    path: 'videos/Film 🎥.mp4',
    mime: 'video/mp4',
  }
  const url = getStorageAssetHref(video, { action, route: '/media' })
  expect(url.startsWith('/media?')).toBe(true)
  const handler = route(video)
  for (const method of ['GET', 'HEAD']) {
    const response = await handler.HEAD(request(url, method))
    expect(response.status).toBe(307)
    const location = new URL(response.headers.get('location') ?? '')
    expect(location.pathname.split('/')[1]).toBe('builtin%2Fstorage-serve%400.0.3')
    expect(parseSmartCdnUrl(location.href)).toMatchObject({
      template: 'builtin/storage-serve@0.0.3',
      input: receipt.asset_id,
      urlParams: {
        v: receipt.version_id,
        ...(action === 'download' ? { download: 'Film 🎥.mp4' } : {}),
      },
    })
    expect(handler.authorizeAsset).toHaveBeenLastCalledWith(expect.objectContaining({ action }))
  }
})

test.each([
  '',
  'session=wrong',
])('missing/wrong session and null have identical safe denials (%s)', async (cookie) => {
  const denied = await route().GET(request(undefined, 'GET', cookie))
  const absent = await route(null).GET(request())
  expect(denied.status).toBe(404)
  expect(await denied.text()).toBe(await absent.text())
  expect(denied.headers.get('cache-control')).toBe('private, no-store')
  expect(denied.headers.has('location')).toBe(false)
  expect(await (await route(null).HEAD(request(undefined, 'HEAD'))).text()).toBe('')
})

test.each([
  { workspace: 'other' },
  { asset_id: `${'C'.repeat(21)}A` },
  { version_id: `${'D'.repeat(21)}A` },
  { width: 0 },
  { height: 1.2 },
  { width: Number.MAX_SAFE_INTEGER + 1 },
])('validates the authoritative receipt %j', async (overrides) => {
  expect((await route({ ...receipt, ...overrides }).GET(request())).status).toBe(404)
})

test('never trusts client geometry, path, or workspace for delivery', async () => {
  const response = await route().GET(
    request(preview({ ...receipt, path: 'other/file.jpg', workspace: 'other', height: 500 })),
  )
  expect(response.status).toBe(307)
  expect(parseSmartCdnUrl(response.headers.get('location') ?? '').urlParams.h).toBe('773')
  expect((await route().GET(request(preview({ ...receipt, width: 999 })))).status).toBe(404)
})

test.each([
  { w: '99999' },
  { w: '999' },
  { w: '01001' },
  { w: '1e3' },
  { f: 'gif' },
  { q: '1' },
  { h: '1' },
  { bg: '#000000' },
  { path: 'elsewhere' },
  { workspace: 'other' },
  { template: 'custom' },
  { origin: 'https://evil.example' },
  { crop: '1.3' },
  { action: 'other' },
  { asset_id: 'bad' },
  { version_id: 'current' },
  { download: 'attacker.txt' },
])('rejects unknown or disallowed candidates %j', async (parameters) => {
  const response = await route().GET(request(mutate(parameters)))
  expect(response.status).toBe(404)
  expect(await response.text()).toBe('Not found')
  expect(response.headers.has('location')).toBe(false)
})

test.each(['asset_id', 'version_id', 'action', 'w', 'f'])('rejects duplicate %s', async (name) => {
  expect((await route().GET(request(`${preview()}&${name}=x`))).status).toBe(404)
})

test('authorizes every request and lets the app forbid originals', async () => {
  const authorizeAsset = vi.fn(({ action }: { action: string }) =>
    action === 'preview' ? receipt : null,
  )
  const handler = createStorageRoute({ ...credentials, authorizeAsset })
  expect((await handler.GET(request())).status).toBe(307)
  expect(
    (await handler.GET(request(getStorageAssetHref(receipt, { action: 'original' })))).status,
  ).toBe(404)
  expect(authorizeAsset).toHaveBeenCalledTimes(2)
})

test('generates the same rounded tiny and cropped candidates on both sides', async () => {
  const tiny = { ...receipt, width: 7, height: 3 }
  const policy = {
    widths: [320],
    maximumWidth: 640,
    crops: { square: { aspectRatio: 1 } },
    formats: { png: 80 },
  }
  const handler = createStorageRoute({ ...credentials, policy, authorizeAsset: () => tiny })
  const cropped = await handler.GET(request(preview(tiny, { policy, crop: 'square' })))
  expect(cropped.status).toBe(307)
  expect(parseSmartCdnUrl(cropped.headers.get('location') ?? '').urlParams).toMatchObject({
    w: '3',
    h: '3',
    r: 'fillcrop',
  })
  const natural = await handler.GET(request(preview(tiny, { policy })))
  expect(natural.status).toBe(307)
  expect(parseSmartCdnUrl(natural.headers.get('location') ?? '').urlParams).toMatchObject({
    w: '7',
    h: '3',
  })
})

test('caps intrinsic terminal width and appends it to an explicit short ladder', async () => {
  const huge = { ...receipt, width: 12000, height: 6000 }
  const policy = { widths: [320, 640], maximumWidth: 1920 }
  const url = preview(huge, { policy })
  expect(new URL(url, origin).searchParams.get('w')).toBe('1920')
  const handler = createStorageRoute({ ...credentials, policy, authorizeAsset: () => huge })
  expect((await handler.GET(request(url))).status).toBe(307)
  expect((await handler.GET(request(mutate({ w: '2560' }, url)))).status).toBe(404)
})

test('named crops preserve their display aspect ratio', () => {
  const markup = renderToStaticMarkup(
    <Image
      src={receipt}
      alt="Square"
      policy={{ crops: { square: { aspectRatio: 1 } } }}
      crop="square"
    />,
  )
  expect(markup).toContain('width="773"')
  expect(markup).toContain('height="773"')
})

test('a cropped React placeholder covers the output box without stretching the source hash', () => {
  const markup = renderToStaticMarkup(
    <Image
      src={{ ...receipt, thumbhash }}
      alt="Square preview"
      placeholder="blur"
      policy={{ crops: { square: { aspectRatio: 1 } } }}
      crop="square"
    />,
  )
  expect(markup).toContain('background-size:cover')
  expect(markup).toContain('background-position:center')
})

test('default preview parameters keep the existing Built-in CDN cache key grammar', async () => {
  const response = await route().GET(request())
  const url = new URL(response.headers.get('location') ?? '')
  expect([...url.searchParams.keys()].sort()).toEqual(['auth_key', 'exp', 'h', 'sig', 'v', 'w'])
})

test.each([
  'bad\r\nX: yes.jpg',
  'bad\\name.jpg',
  '\ud800.jpg',
  'x'.repeat(256),
])('rejects unsafe trusted download filename %j', async (filename) => {
  const response = await route({ ...receipt, path: `photos/${filename}` }).GET(
    request(getStorageAssetHref(receipt, { action: 'download' })),
  )
  expect(response.status).toBe(404)
})

test('route URLs survive long-open pages and rotate CDN expiry without near-expired grants', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
  const handler = createStorageRoute({
    ...credentials,
    lifetimeMs: 1000,
    authorizeAsset: () => receipt,
  })
  const stableUrl = preview()
  const before = await handler.GET(request(stableUrl))
  vi.advanceTimersByTime(24 * 3600_000 + 999)
  expect(preview()).toBe(stableUrl)
  const after = await handler.GET(request(stableUrl))
  const expiresAt = parseSmartCdnUrl(after.headers.get('location') ?? '').auth?.expiresAt ?? 0
  expect(expiresAt - Date.now()).toBeGreaterThanOrEqual(500)
  expect(expiresAt - Date.now()).toBeLessThanOrEqual(1000)
  expect(after.headers.get('location')).not.toBe(before.headers.get('location'))
})

test.each([
  'preview',
  'crop',
  'original',
  'download',
] as const)('%s grants honor their maximum lifetime and reuse the current rotation', async (action) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
  const policy = { crops: { square: { aspectRatio: 1 } } }
  const handler = createStorageRoute({
    ...credentials,
    lifetimeMs: 1000,
    policy,
    authorizeAsset: () => receipt,
  })
  const url =
    action === 'preview' || action === 'crop'
      ? preview(receipt, { policy, crop: action === 'crop' ? 'square' : undefined })
      : getStorageAssetHref(receipt, { action })
  const before = await handler.GET(request(url))
  const target = before.headers.get('location') ?? ''
  expect(parseSmartCdnUrl(target).auth?.expiresAt).toBe(Date.now() + 1000)
  vi.advanceTimersByTime(499)
  expect((await handler.GET(request(url))).headers.get('location')).toBe(target)
  expect((await handler.HEAD(request(url, 'HEAD'))).headers.get('location')).toBe(target)
  vi.advanceTimersByTime(1)
  const rotated = (await handler.GET(request(url))).headers.get('location') ?? ''
  expect(rotated).not.toBe(target)
  expect(parseSmartCdnUrl(rotated).auth?.expiresAt).toBe(Date.now() + 1000)
  expect((await handler.HEAD(request(url, 'HEAD'))).headers.get('location')).toBe(rotated)
})

test.each([
  'preview',
  'crop',
  'original',
  'download',
] as const)('%s can reuse a longer signing window without caching authorization', async (action) => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
  const authorizeAsset = vi.fn((): StorageAssetReceipt | null => receipt)
  const policy = { crops: { square: { aspectRatio: 1 } } }
  const handler = createStorageRoute({
    ...credentials,
    lifetimeMs: 300_000,
    rotationIntervalMs: 150_000,
    policy,
    authorizeAsset,
  })
  const url =
    action === 'preview' || action === 'crop'
      ? preview(receipt, { policy, crop: action === 'crop' ? 'square' : undefined })
      : getStorageAssetHref(receipt, { action })
  const before = await handler.GET(request(url))
  const target = before.headers.get('location') ?? ''
  expect(before.status).toBe(307)
  expect(before.headers.get('cache-control')).toBe('private, no-store')
  expect(parseSmartCdnUrl(target).auth?.expiresAt).toBe(Date.now() + 300_000)

  vi.advanceTimersByTime(60_000)
  expect((await handler.GET(request(url))).headers.get('location')).toBe(target)
  vi.advanceTimersByTime(89_999)
  const head = await handler.HEAD(request(url, 'HEAD'))
  expect(head.headers.get('location')).toBe(target)
  expect(head.headers.get('cache-control')).toBe('private, no-store')
  expect(await head.text()).toBe('')
  expect(parseSmartCdnUrl(target).auth?.expiresAt).toBe(Date.now() + 150_001)

  vi.advanceTimersByTime(1)
  const rotated = (await handler.GET(request(url))).headers.get('location') ?? ''
  expect(rotated).not.toBe(target)
  expect(parseSmartCdnUrl(rotated).auth?.expiresAt).toBe(Date.now() + 300_000)
  expect((await handler.HEAD(request(url, 'HEAD'))).headers.get('location')).toBe(rotated)
  expect(authorizeAsset).toHaveBeenCalledTimes(5)

  authorizeAsset.mockReturnValue(null)
  const denied = await handler.GET(request(url))
  expect(denied.status).toBe(404)
  expect(denied.headers.has('location')).toBe(false)
  expect(denied.headers.get('cache-control')).toBe('private, no-store')
  const deniedHead = await handler.HEAD(request(url, 'HEAD'))
  expect(deniedHead.status).toBe(404)
  expect(deniedHead.headers.has('location')).toBe(false)
  expect(await deniedHead.text()).toBe('')
  expect(authorizeAsset).toHaveBeenCalledTimes(7)
})

test('the default five-minute grant still rotates after one minute', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2030-01-01T00:00:00Z'))
  const handler = route()
  const before = (await handler.GET(request())).headers.get('location') ?? ''
  expect(parseSmartCdnUrl(before).auth?.expiresAt).toBe(Date.now() + 300_000)
  vi.advanceTimersByTime(59_999)
  expect((await handler.GET(request())).headers.get('location')).toBe(before)
  vi.advanceTimersByTime(1)
  const after = (await handler.GET(request())).headers.get('location') ?? ''
  expect(after).not.toBe(before)
  expect(parseSmartCdnUrl(after).auth?.expiresAt).toBe(Date.now() + 300_000)
})

test.each([
  0,
  -1,
  1.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  Number.MAX_SAFE_INTEGER,
  150_001,
])('rejects an unsafe rotationIntervalMs of %s at construction', (rotationIntervalMs) => {
  expect(() =>
    createStorageRoute({
      ...credentials,
      lifetimeMs: 300_000,
      rotationIntervalMs,
      authorizeAsset: () => receipt,
    }),
  ).toThrow('rotationIntervalMs must be an integer from 1 through half of lifetimeMs')
})

test.each([
  '/app.v2/api/media',
  '/~user/api/media',
  '/app%20name/api/media',
  '/café/media',
])('supports a same-origin route path %s', (path) => {
  const href = getStorageAssetHref(receipt, { action: 'download', route: path })
  expect(new URL(href, origin).origin).toBe(origin)
  expect(new URL(href, origin).pathname).toBe(new URL(path, origin).pathname)
  expect(new URL(preview(receipt, { route: path }), origin).pathname).toBe(
    new URL(path, origin).pathname,
  )
})

test.each([
  '',
  '//evil.example/media',
  '/\\evil.example/media',
  '/media?x=1',
  '/media#x',
  '/\n/evil',
])('rejects unsafe route path %j', (path) => {
  expect(() => getStorageAssetHref(receipt, { action: 'download', route: path })).toThrow()
})

test.each([
  { loading: 'eager', sizes: 'auto, 100vw' },
  { priority: false },
] as const)('React renders %j without a process global', (props) => {
  vi.stubGlobal('process', undefined)
  expect(() => preview(receipt, props)).not.toThrow()
})

test('method rejection never calls authorization', async () => {
  const handler = route()
  const response = await handler.GET(request(undefined, 'POST'))
  expect(response.status).toBe(405)
  expect(response.headers.get('allow')).toBe('GET, HEAD')
  expect(handler.authorizeAsset).not.toHaveBeenCalled()
})

test('authorizer errors and boolean returns never disclose private details', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  const handler = createStorageRoute({
    ...credentials,
    authorizeAsset() {
      throw new Error('test-secret private receipt')
    },
  })
  const response = await handler.GET(request())
  expect(response.status).toBe(500)
  expect(await response.text()).toBe('Internal server error')
  expect(error).toHaveBeenCalledExactlyOnceWith('[Viewer] Storage authorization failed.')
  const bad = createStorageRoute({
    ...credentials,
    // @ts-expect-error A JS caller must not be able to authorize with a boolean.
    authorizeAsset: () => true,
  })
  expect((await bad.GET(request())).status).toBe(404)
})

test('signing failures report only their stage and keep the response private', async () => {
  const error = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubGlobal('crypto', undefined)
  const response = await route().GET(request())
  expect(response.status).toBe(500)
  expect(response.headers.get('cache-control')).toBe('private, no-store')
  expect(await response.text()).toBe('Internal server error')
  expect(error).toHaveBeenCalledExactlyOnceWith('[Viewer] Storage signing failed.')
})

test.each([
  { lifetimeMs: 0 },
  { workspace: '' },
  { authKey: '' },
  { authSecret: '' },
  { baseUrl: 'javascript:secret' },
  { policy: { widths: [] } },
  { policy: { maximumWidth: 9000 } },
  { policy: { crops: { x: { aspectRatio: 50 } } } },
])('fails invalid configuration without echoing its values %j', (config) => {
  expect(() =>
    createStorageRoute({ ...credentials, authorizeAsset: () => receipt, ...config }),
  ).toThrow()
})

test('drift diagnostics run only after authorization and contain only candidate policy', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  const authorizeAsset = vi.fn((): StorageAssetReceipt | null => null)
  const handler = createStorageRoute({ ...credentials, diagnostics: true, authorizeAsset })
  await handler.GET(request(mutate({ w: '999' })))
  expect(warn).not.toHaveBeenCalled()
  authorizeAsset.mockReturnValue(receipt)
  await handler.GET(request(mutate({ w: '999' })))
  expect(warn).toHaveBeenCalledOnce()
  const message = JSON.stringify(warn.mock.calls)
  expect(message).toContain('same policy on Image and the Storage route')
  expect(message).toContain('1001')
  expect(message).not.toContain(receipt.asset_id)
  expect(message).not.toContain(receipt.path)
  expect(message).not.toContain('test-secret')
})
