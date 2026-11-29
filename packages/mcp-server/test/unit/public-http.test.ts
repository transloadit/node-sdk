import { once } from 'node:events'
import { createServer } from 'node:http'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { afterAll, afterEach, beforeAll, expect, test, vi } from 'vitest'

import { searchPublicTransloaditDocs } from '../../src/docs.ts'
import { createTransloaditMcpHttpHandler } from '../../src/http.ts'

const metadataUrl = 'https://api.example.test/.well-known/oauth-protected-resource/mcp'
const checkPublicRateLimit = vi.fn(async (): Promise<number | null> => null)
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
const server = createServer(http)
let origin: string
const publicToolNames = [
  'transloadit_get_robot_help',
  'transloadit_lint_assembly_instructions',
  'transloadit_list_robots',
  'transloadit_search_docs',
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
  const closed = once(server, 'close')
  server.close()
  await closed
})

function post(body: unknown, path = '/mcp/public', headers?: Record<string, string>) {
  return loopbackFetch(`${origin}${path}`, {
    method: 'POST',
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

function call(name: string, args: object = {}) {
  return post(rpc('tools/call', { name, arguments: args }))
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
  expect(tools).toHaveLength(4)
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
    expect((await client.listTools()).tools.map(({ name }) => name).sort()).toEqual(publicToolNames)
  } finally {
    await client.close()
  }
})

test('serves a matching public server card and keeps the OAuth card', async () => {
  const response = await fetch(`${origin}/mcp/public/.well-known/mcp/server-card.json`)
  expect(response.status).toBe(200)
  const card = await response.json()
  expect(card).toMatchObject({
    authentication: { required: false, schemes: [] },
    transport: { endpoint: '/mcp/public' },
  })
  expect(card.tools).toHaveLength(4)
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

test('fails closed when rate limiting fails and never applies that quota on /mcp', async () => {
  checkPublicRateLimit.mockResolvedValueOnce(12).mockRejectedValueOnce(new Error('Internal detail'))
  const limited = await post(rpc('tools/list'), '/mcp/public', { origin: 'https://example.test' })
  expect(limited.status).toBe(429)
  expect(limited.headers.get('retry-after')).toBe('12')
  expect(limited.headers.get('access-control-expose-headers')).toBe('Retry-After')
  const unavailable = await post(rpc('tools/list'))
  expect(unavailable.status).toBe(503)
  expect(await unavailable.json()).toMatchObject({
    error: { message: 'Public MCP is temporarily unavailable.' },
  })
  expect((await post(rpc('tools/list'), '/mcp')).status).toBe(401)
  expect(checkPublicRateLimit).toHaveBeenCalledTimes(2)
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

test('runs the local tools without making a network request', async () => {
  const outbound = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Unexpected fetch'))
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
  expect(outbound).not.toHaveBeenCalled()
})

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
  const names = Array.from({ length: 6 }, () => '/image/resize')
  const array = await call('transloadit_get_robot_help', { robot_names: names })
  expect((await array.json()).result).toMatchObject({ isError: true })
  const comma = await call('transloadit_get_robot_help', { robot_name: names.join(',') })
  expect((await comma.json()).result.structuredContent).toMatchObject({
    status: 'error',
    errors: [{ code: 'mcp_invalid_args' }],
  })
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
  const response = await call('transloadit_search_docs', args)
  expect((await response.json()).result.structuredContent).toEqual({
    status: 'ok',
    results,
    next_steps: ['transloadit_get_robot_help'],
  })
  const cached = await call('transloadit_search_docs', args)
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
