import type { PublicMcpRateLimitRequest } from '../../src/http.ts'

import { once } from 'node:events'
import { createServer, request } from 'node:http'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import nock from 'nock'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'

import { searchPublicTransloaditDocs } from '../../src/docs.ts'
import { createTransloaditMcpExpressRouter } from '../../src/express.ts'
import { createTransloaditMcpHttpHandler } from '../../src/http.ts'

const metadataUrl = 'https://api.example.test/.well-known/oauth-protected-resource/mcp'
const checkPublicRateLimit = vi.fn(
  async (_request: PublicMcpRateLimitRequest, _signal: AbortSignal): Promise<number | null> => null,
)
const http = createTransloaditMcpHttpHandler({
  publicPath: '/mcp/public',
  checkPublicRateLimit,
  resourceMetadataUrl: metadataUrl,
  upstreamSecret: 'dummy-relay-test-value',
})

afterEach(() => {
  checkPublicRateLimit.mockReset()
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const searchPath = '/mcp/search-enabled'
const httpWithSearch = createTransloaditMcpHttpHandler({
  publicPath: searchPath,
  checkPublicRateLimit,
  publicDocsSearch: true,
  allowedOrigins: ['https://allowed.example.test'],
})
const server = createServer((request, response) =>
  request.url?.startsWith(searchPath) ? httpWithSearch(request, response) : http(request, response),
)
let origin: string
const publicToolNames = [
  'transloadit_get_robot_help',
  'transloadit_lint_assembly_instructions',
  'transloadit_list_robots',
]

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  origin = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  await http.close()
  await httpWithSearch.close()
  const closed = once(server, 'close')
  server.close()
  await closed
})

function post(
  body: unknown,
  path = '/mcp/public',
  headers?: Record<string, string>,
  signal?: AbortSignal,
) {
  return loopbackFetch(`${origin}${path}`, {
    method: 'POST',
    signal,
    body: JSON.stringify(body),
    headers: {
      accept: 'application/json, text/event-stream',
      'content-type': 'application/json',
      ...headers,
    },
  })
}

const loopbackFetch = globalThis.fetch

function rpc(method: string, params?: object) {
  return { jsonrpc: '2.0', id: 1, method, params }
}

function call(name: string, args: object = {}, path?: string) {
  return post(rpc('tools/call', { name, arguments: args }), path)
}

test('keeps the OAuth challenge on /mcp and the keyless list on /mcp/public', async () => {
  const oauth = await post(rpc('tools/list'), '/mcp')
  expect(oauth.status).toBe(401)
  expect(oauth.headers.get('www-authenticate')).toBe(`Bearer resource_metadata="${metadataUrl}"`)
  const probe = await fetch(`${origin}/mcp`, { headers: { accept: 'text/event-stream' } })
  expect(probe.status).toBe(401)
  expect(probe.headers.get('www-authenticate')).toBe(oauth.headers.get('www-authenticate'))

  const result = await post(rpc('tools/list'), '/mcp/public', { authorization: 'Bearer dummy' })
  expect(result.status).toBe(200)
  const { tools } = (await result.json()).result
  expect(tools).toHaveLength(3)
  expect(tools).toEqual(
    expect.arrayContaining(
      publicToolNames.map((name) =>
        expect.objectContaining({ name, securitySchemes: [{ type: 'noauth' }] }),
      ),
    ),
  )
})

test('connects using the SDK with no auth provider and keeps account capabilities out', async () => {
  const client = new Client({ name: 'public-test', version: '1' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp/public`)))
    expect(client.getServerCapabilities()?.resources).toBeUndefined()
    const card = await fetch(`${origin}/mcp/public/.well-known/mcp/server-card.json`)
    expect(client.getServerCapabilities()?.tools).toEqual((await card.json()).capabilities.tools)
    expect((await client.listTools()).tools.map(({ name }) => name).sort()).toEqual(publicToolNames)
  } finally {
    await client.close()
  }
})

test('serves a matching public server card and keeps the OAuth card', async () => {
  const response = await fetch(`${origin}/mcp/public/.well-known/mcp/server-card.json`)
  expect(response.status).toBe(200)
  expect(response.headers.get('access-control-allow-origin')).toBe('*')
  const card = await response.json()
  expect(card).toMatchObject({
    authentication: { required: false, schemes: [] },
    transport: { endpoint: '/mcp/public' },
  })
  expect(card.tools).toHaveLength(3)
  expect(card.tools).toEqual(
    expect.arrayContaining(
      publicToolNames.map((name) =>
        expect.objectContaining({ name, securitySchemes: [{ type: 'noauth' }] }),
      ),
    ),
  )
  const oauth = await fetch(`${origin}/.well-known/mcp/server-card.json`)
  expect(await oauth.json()).toMatchObject({
    authentication: { required: true, resourceMetadataUrl: metadataUrl },
    transport: { endpoint: '/mcp' },
  })
})

test('rejects an anonymous SSE stream with 405 and supports wildcard CORS', async () => {
  const headers = { accept: 'text/event-stream', origin: 'https://example.test' }
  const response = await fetch(`${origin}/mcp/public`, { headers })
  expect(response.status).toBe(405)
  expect(response.headers.get('access-control-allow-origin')).toBe('*')
  expect(response.headers.get('www-authenticate')).toBeNull()
  const preflight = await fetch(`${origin}/mcp/public`, { method: 'OPTIONS', headers })
  expect(preflight.status).toBe(204)
  expect(preflight.headers.get('access-control-allow-origin')).toBe('*')
  expect(preflight.headers.get('access-control-allow-credentials')).toBeNull()
  expect(checkPublicRateLimit).not.toHaveBeenCalled()
})

test('honors explicit origin restrictions on the endpoint and across cached card requests', async () => {
  const blocked = { origin: 'https://blocked.example.test' }
  const url = `${origin}${searchPath}/.well-known/mcp/server-card.json`
  expect((await post(rpc('tools/list'), searchPath, blocked)).status).toBe(403)
  expect(checkPublicRateLimit).not.toHaveBeenCalled()
  const sameOrigin = await fetch(url)
  expect(sameOrigin.headers.get('vary')).toBe('Origin')
  const denied = await fetch(url, { headers: blocked })
  expect(denied.status).toBe(403)
  expect(denied.headers.get('vary')).toBe('Origin')
  const allowed = await fetch(url, { headers: { origin: 'https://allowed.example.test' } })
  expect(allowed.status).toBe(200)
  expect(allowed.headers.get('access-control-allow-origin')).toBe('https://allowed.example.test')
  expect(allowed.headers.get('vary')).toBe('Origin')
})

test('passes client metadata to the limiter without passing the request stream', async () => {
  const response = await post(rpc('tools/list'))
  expect(response.status).toBe(200)
  const metadata = checkPublicRateLimit.mock.calls[0]?.[0]
  expect(Object.keys(metadata ?? {}).sort()).toEqual(['headers', 'remoteAddress'])
  expect(metadata?.headers['content-type']).toBe('application/json')
  expect(metadata?.remoteAddress).toBe('127.0.0.1')
})

test('fails closed when rate limiting fails and never applies that quota on /mcp', async () => {
  checkPublicRateLimit
    .mockResolvedValueOnce(12)
    .mockRejectedValueOnce(new Error('Internal detail'))
    .mockResolvedValueOnce(0.5)
  const limited = await post(rpc('tools/list'), '/mcp/public', { origin: 'https://example.test' })
  expect(limited.status).toBe(429)
  expect(limited.headers.get('retry-after')).toBe('12')
  expect(limited.headers.get('access-control-expose-headers')).toBe('Retry-After')
  const unavailable = await post(rpc('tools/list'))
  expect(unavailable.status).toBe(503)
  expect(await unavailable.json()).toMatchObject({
    error: { message: 'Public MCP is temporarily unavailable.' },
  })
  expect((await post(rpc('tools/list'))).status).toBe(503)
  expect((await post(rpc('tools/list'), '/mcp')).status).toBe(401)
  expect(checkPublicRateLimit).toHaveBeenCalledTimes(3)
})

test('times out a stalled limiter and aborts its signal', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  const started = Promise.withResolvers<AbortSignal>()
  checkPublicRateLimit.mockImplementationOnce((_request, signal) => {
    started.resolve(signal)
    return new Promise(() => {})
  })
  const responsePromise = post(rpc('tools/list'))
  const limitSignal = await started.promise
  await vi.advanceTimersByTimeAsync(1999)
  expect(limitSignal.aborted).toBe(false)
  await vi.advanceTimersByTimeAsync(1)
  const response = await responsePromise
  expect(response.status).toBe(503)
  expect(limitSignal.aborted).toBe(true)
})

test('aborts a pending limiter when the client disconnects', async () => {
  const started = Promise.withResolvers<AbortSignal>()
  checkPublicRateLimit.mockImplementationOnce((_request, signal) => {
    started.resolve(signal)
    return new Promise(() => {})
  })
  const abort = new AbortController()
  const request = post(rpc('tools/list'), '/mcp/public', undefined, abort.signal)
  const limitSignal = await started.promise
  abort.abort()
  await expect(request).rejects.toMatchObject({ name: 'AbortError' })
  await vi.waitFor(() => expect(limitSignal.aborted).toBe(true), { timeout: 1000 })
})

test('requires an explicit limiter and refuses overlapping routes or a raised body cap', () => {
  expect(() => createTransloaditMcpHttpHandler({ publicPath: '/mcp/public' })).toThrow(
    'requires checkPublicRateLimit',
  )
  expect(() =>
    createTransloaditMcpHttpHandler({ publicPath: '/mcp', checkPublicRateLimit }),
  ).toThrow('distinct absolute path')
  expect(() =>
    createTransloaditMcpHttpHandler({
      publicPath: '/mcp/public',
      publicMaxRequestBodyBytes: 128 * 1024 + 1,
      checkPublicRateLimit,
    }),
  ).toThrow('at most 128 KiB')
})

test('reports unsupported public routes when HTTP options are passed to Express', () => {
  const options = { publicPath: '/mcp/public', path: '/mcp' }
  expect(() => createTransloaditMcpExpressRouter(options)).toThrow('Node HTTP handler')
})

test('discovery and local public tools make no outbound requests even with bearer headers', async () => {
  const outbound = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fetch'))
  const attemptedHosts: string[] = []
  nock.enableNetConnect((host) => {
    if (host === new URL(origin).host) return true
    attemptedHosts.push(host)
    return false
  })
  try {
    const listing = await post(rpc('tools/list'), '/mcp/public', { authorization: 'Bearer dummy' })
    expect(listing.status).toBe(200)
    const search = await call('transloadit_search_docs', { query: 'resize' })
    expect((await search.json()).result).toMatchObject({ isError: true })
    await expectLocalTools()
    expect(outbound).not.toHaveBeenCalled()
    expect(attemptedHosts).toEqual([])
  } finally {
    nock.enableNetConnect()
  }
})

async function expectLocalTools() {
  const robots = await call('transloadit_list_robots', { search: 'resize' })
  expect((await robots.json()).result.structuredContent).toMatchObject({
    robots: expect.arrayContaining([expect.objectContaining({ name: '/image/resize' })]),
  })
  const help = await call('transloadit_get_robot_help', {
    robot_names: ['/image/resize', '/image/resize'],
  })
  expect((await help.json()).result.structuredContent).toMatchObject({
    robots: [expect.objectContaining({ name: '/image/resize' })],
  })
  const lint = await call('transloadit_lint_assembly_instructions', {
    instructions: {
      steps: { import: { robot: '/http/import', url: 'https://example.test/input.jpg' } },
    },
  })
  expect((await lint.json()).result.structuredContent).toEqual({
    status: 'ok',
    linting_issues: expect.any(Array),
  })
}

test('omits tools that read a caller-selected URL or touch a Workspace', async () => {
  const outbound = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fetch'))
  const page = await call('transloadit_get_doc', { url: '/docs/' })
  const assembly = await call('transloadit_create_assembly')
  expect((await page.json()).result).toMatchObject({ isError: true })
  expect((await assembly.json()).result).toMatchObject({ isError: true })
  expect(outbound).not.toHaveBeenCalled()
})

test('bounds Robot list and help for both accepted name formats', async () => {
  const list = await call('transloadit_list_robots', { limit: 101 })
  expect((await list.json()).result).toMatchObject({ isError: true })
  const array = await call('transloadit_get_robot_help', { robot_names: Array(100).fill(null) })
  const arrayReply = await array.text()
  expect(JSON.parse(arrayReply).result).toMatchObject({ isError: true })
  expect(Buffer.byteLength(arrayReply)).toBeLessThan(1024)
  const names = Array.from({ length: 6 }, () => '/image/resize')
  const client = new Client({ name: 'robot-help-test', version: '1' })
  try {
    await client.connect(new StreamableHTTPClientTransport(new URL(`${origin}/mcp/public`)))
    await client.listTools()
    await expect(
      client.callTool({
        name: 'transloadit_get_robot_help',
        arguments: { robot_name: names.join(',') },
      }),
    ).resolves.toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('at most five Robots') }],
    })
    await expect(
      client.callTool({
        name: 'transloadit_get_robot_help',
        arguments: { robot_name: '/missing/robot' },
      }),
    ).resolves.toMatchObject({
      structuredContent: { status: 'ok', robots: [], not_found: ['/missing/robot'] },
    })
  } finally {
    await client.close()
  }
})

test('searches a fixed first-party URL and shares successful results across requests', async () => {
  const results = [
    {
      title: 'Resize',
      url: 'https://transloadit.com/docs/robots/image-resize/',
      markdown_url: 'https://transloadit.com/docs/robots/image-resize.md',
      excerpt: 'Resize images',
      section: 'robots',
    },
  ]
  const outbound = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () =>
      Response.json({ version: 1, query: 'public cache test', results }),
    )
  const args = { query: 'public cache test', limit: 1 }
  const listing = await post(rpc('tools/list'), searchPath)
  expect((await listing.json()).result.tools).toHaveLength(4)
  const card = await loopbackFetch(`${origin}${searchPath}/.well-known/mcp/server-card.json`)
  expect((await card.json()).tools).toHaveLength(4)
  const response = await call('transloadit_search_docs', args, searchPath)
  expect((await response.json()).result.structuredContent).toEqual({
    status: 'ok',
    results,
    next_steps: ['transloadit_get_robot_help'],
  })
  const cached = await call('transloadit_search_docs', args, searchPath)
  expect((await cached.json()).result.structuredContent).toMatchObject({ results })
  expect(outbound).toHaveBeenCalledExactlyOnceWith(
    'https://transloadit.com/api/docs/search/?q=public+cache+test&limit=1',
    expect.objectContaining({ redirect: 'error', headers: { Accept: 'application/json' } }),
  )
})

test('coalesces identical searches and expires cached responses after five minutes', async () => {
  vi.setSystemTime(new Date('2026-01-01T00:00:00Z'))
  const query = 'public expiration test'
  const outbound = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async () => Response.json({ version: 1, query, results: [] }))
  await Promise.all([
    searchPublicTransloaditDocs(query, undefined, 1),
    searchPublicTransloaditDocs(query, undefined, 1),
  ])
  expect(outbound).toHaveBeenCalledTimes(1)
  vi.setSystemTime(new Date('2026-01-01T00:05:00Z'))
  await searchPublicTransloaditDocs(query, undefined, 1)
  expect(outbound).toHaveBeenCalledTimes(2)
})

test('caps distinct in-flight searches and releases capacity on failure', async () => {
  const pending = Promise.withResolvers<Response>()
  const outbound = vi.spyOn(globalThis, 'fetch').mockImplementation(() => pending.promise)
  const searches = Array.from({ length: 10 }, (_, i) =>
    searchPublicTransloaditDocs(`public concurrency test ${i}`, undefined, 1),
  )
  await expect(
    searchPublicTransloaditDocs('public limit test', undefined, 1),
  ).rejects.toMatchObject({
    diagnostic: 'public_search_busy',
  })
  expect(outbound).toHaveBeenCalledTimes(10)
  pending.reject(new Error('Upstream unavailable'))
  await Promise.allSettled(searches)
  outbound.mockResolvedValueOnce(Response.json({ version: 1, query: 'retry', results: [] }))
  await expect(searchPublicTransloaditDocs('public limit test', undefined, 1)).resolves.toEqual([])
})

test('rejects batches and oversized lint input', async () => {
  expect((await post([rpc('tools/list')])).status).toBe(400)
  expect(
    (
      await call('transloadit_lint_assembly_instructions', {
        instructions: 'x'.repeat(128 * 1024),
      })
    ).status,
  ).toBe(413)
})

test('rejects oversized public lint fixes without reducing the plain lint limit', async () => {
  const instructions = {
    steps: { ':original': { robot: '/upload/handle' } },
    fields: { note: 'a'.repeat(9 * 1024) },
  }
  const fix = await call('transloadit_lint_assembly_instructions', {
    instructions,
    return_fixed: true,
  })
  expect((await fix.json()).result.structuredContent).toMatchObject({
    status: 'error',
    linting_issues: [{ message: expect.stringContaining('8 KiB') }],
  })
  const lint = await call('transloadit_lint_assembly_instructions', { instructions })
  expect((await lint.json()).result.structuredContent).toMatchObject({
    status: 'ok',
    linting_issues: expect.any(Array),
  })
})

test('returns a short syntax diagnostic for malformed public JSON strings', async () => {
  const lint = await call('transloadit_lint_assembly_instructions', { instructions: '{"steps":}' })
  expect((await lint.json()).result).toMatchObject({
    isError: true,
    structuredContent: {
      status: 'error',
      linting_issues: [{ message: 'The Instructions are not valid JSON.' }],
    },
  })
})

test('bounds lint diagnostics while retaining the original failure status', async () => {
  const steps = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => [
      `step-${i}-${'a'.repeat(180)}`,
      { robot: '/missing/robot' },
    ]),
  )
  const lint = await call('transloadit_lint_assembly_instructions', { instructions: { steps } })
  const result = (await lint.json()).result.structuredContent
  expect(result).toMatchObject({ status: 'error', linting_issues_truncated: true })
  expect(Buffer.byteLength(JSON.stringify(result.linting_issues))).toBeLessThanOrEqual(32 * 1024)
})

test('keeps all diagnostics that fit the public response budget', async () => {
  const steps = Object.fromEntries(
    Array.from({ length: 22 }, (_, i) => [`step-${i}`, { robot: '/missing/robot' }]),
  )
  const lint = await call('transloadit_lint_assembly_instructions', { instructions: { steps } })
  const result = (await lint.json()).result.structuredContent
  expect(result.status).toBe('error')
  expect(result.linting_issues_truncated).toBeUndefined()
  expect(result.linting_issues).toHaveLength(46)
})

test('closes pending public admission and body reads and rejects new public POSTs', async () => {
  const path = '/mcp/closing'
  const checking = Promise.withResolvers<AbortSignal>()
  const reading = Promise.withResolvers<void>()
  const limiter = vi.fn((req: PublicMcpRateLimitRequest, signal: AbortSignal) => {
    if (req.headers['content-length']) return Promise.resolve(null)
    checking.resolve(signal)
    return new Promise<null>(() => {})
  })
  const handler = createTransloaditMcpHttpHandler({
    publicPath: path,
    checkPublicRateLimit: limiter,
  })
  const listener = createServer((req, res) => {
    if (req.headers['content-length']) req.once('data', () => reading.resolve())
    return handler(req, res)
  })
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const address = listener.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  const url = `http://127.0.0.1:${address.port}${path}`
  const waiting = request(url, { method: 'POST' })
  const partial = request(url, { method: 'POST', headers: { 'content-length': '20' } })
  const waitingReply = once(waiting, 'response')
  const partialReply = once(partial, 'response')
  waiting.write('{')
  partial.write('{')
  try {
    const [signal] = await Promise.all([checking.promise, reading.promise])
    await handler.close()
    expect(signal.aborted).toBe(true)
    const [admission, body] = await Promise.all([waitingReply, partialReply])
    expect(admission[0].statusCode).toBe(503)
    expect(body[0].statusCode).toBe(503)
    admission[0].resume()
    body[0].resume()
    const denied = await fetch(url, { method: 'POST' })
    expect(denied.status).toBe(503)
    expect(limiter).toHaveBeenCalledTimes(2)
  } finally {
    waiting.destroy()
    partial.destroy()
    listener.closeAllConnections()
    listener.close()
    await handler.close()
  }
}, 3500)

test('settles the public request handler when shutdown interrupts an in-flight search', async () => {
  const path = '/mcp/interrupted-search'
  const searching = Promise.withResolvers<void>()
  const upstream = Promise.withResolvers<Response>()
  const returned = vi.fn()
  vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    searching.resolve()
    return upstream.promise
  })
  const handler = createTransloaditMcpHttpHandler({
    publicPath: path,
    publicDocsSearch: true,
    checkPublicRateLimit,
  })
  const listener = createServer(async (req, res) => {
    await handler(req, res)
    returned()
  })
  listener.listen(0, '127.0.0.1')
  await once(listener, 'listening')
  const address = listener.address()
  if (!address || typeof address === 'string') throw new Error('Expected a TCP listener')
  const response = loopbackFetch(`http://127.0.0.1:${address.port}${path}`, {
    method: 'POST',
    headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json' },
    body: JSON.stringify(
      rpc('tools/call', {
        name: 'transloadit_search_docs',
        arguments: { query: 'shutdown test' },
      }),
    ),
  })
  try {
    await searching.promise
    await handler.close()
    expect((await response).status).toBe(503)
    await vi.waitFor(() => expect(returned).toHaveBeenCalledOnce(), { timeout: 500 })
  } finally {
    upstream.resolve(Response.json({ version: 1, query: 'shutdown test', results: [] }))
    listener.closeAllConnections()
    listener.close()
    await handler.close()
  }
})
