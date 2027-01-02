import type { AddressInfo } from 'node:net'

import { createServer } from 'node:http'

import { describe, expect, it, onTestFinished } from 'vitest'

import { createTransloaditMcpHttpHandler } from '../../src/http.ts'

type HandlerOptions = NonNullable<Parameters<typeof createTransloaditMcpHttpHandler>[0]>

const metricName = 'transloadit_mcp_tool_calls_total'

/** Serves MCP at /mcp and, for the tools that need an account, an API that answers `apiStatus`. */
const start = async (
  options: HandlerOptions = {},
  apiStatus = 200,
  apiError = 'API_ERROR',
): Promise<string> => {
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/mcp') || req.url === '/metrics') {
      void handler(req, res)
      return
    }
    req.resume()
    res
      .writeHead(apiStatus, { 'Content-Type': 'application/json' })
      .end(JSON.stringify(apiStatus === 200 ? { items: [], count: 0 } : { error: apiError }))
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  const origin = `http://127.0.0.1:${port}`
  const handler = createTransloaditMcpHttpHandler({ endpoint: origin, ...options })
  onTestFinished(async () => {
    await handler.close()
    await new Promise((resolve) => server.close(resolve))
  })
  return origin
}

const post = async (origin: string, body: unknown, userAgent: string, token?: string) => {
  const response = await fetch(`${origin}/mcp`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
      'User-Agent': userAgent,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
  })
  await response.text()
  return response.status
}

const callBody = (name: string, args: Record<string, unknown> = {}, id = 1) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: { name, arguments: args },
})

const readCounts = async (origin: string): Promise<Record<string, number>> => {
  const response = await fetch(`${origin}/metrics`)
  const lines = (await response.text()).split('\n')
  return Object.fromEntries(
    lines
      .filter((line) => line.startsWith(`${metricName}{`))
      .map((line) => {
        const [, tool, client, outcome, value] =
          /tool="(.*)",client="(.*)",outcome="(.*)"\} (\d+)$/.exec(line) ?? []
        return [`${tool} ${client} ${outcome}`, Number(value)]
      }),
  )
}

/** The counter lives as long as the process, so tests compare it before and after. */
const countDuring = async (
  origin: string,
  run: () => Promise<unknown>,
): Promise<Record<string, number>> => {
  const before = await readCounts(origin)
  await run()
  const after = await readCounts(origin)
  return Object.fromEntries(
    Object.entries(after)
      .map(([key, value]) => [key, value - (before[key] ?? 0)] as const)
      .filter(([, added]) => added > 0),
  )
}

describe('tool call metrics', () => {
  it.each([
    ['Cursor/2.2.44', 'cursor'],
    ['cursor/3.21.18 darwin arm64', 'cursor'],
    ['openai-mcp/1.0.0 (ChatGPT)', 'chatgpt'],
    ['openai-mcp/1.0.0 (Codex)', 'other'],
    ['Claude-User', 'claude'],
    ['claude-code/2.1.358 (sdk-cli)', 'claude'],
    ['secret-customer-agent/1.0', 'other'],
  ])('counts a call from %s as %s', async (userAgent, client) => {
    const origin = await start()

    const counts = await countDuring(origin, () =>
      post(origin, callBody('transloadit_list_robots'), userAgent),
    )

    expect(counts).toEqual({ [`transloadit_list_robots ${client} ok`]: 1 })
  })

  it('counts failed calls as errors, also when they never reach a tool', async () => {
    const origin = await start()

    const counts = await countDuring(origin, async () => {
      await post(origin, callBody('transloadit_get_robot_help', { robot_name: '/no/such' }), 'x')
      await post(origin, callBody('transloadit_list_robots', { limit: 'many' }), 'x')
    })

    expect(counts).toEqual({
      'transloadit_get_robot_help other error': 1,
      'transloadit_list_robots other error': 1,
    })
  })

  it('never puts an unknown tool name in the metrics', async () => {
    const origin = await start()

    const counts = await countDuring(origin, async () => {
      await post(origin, callBody('customer"secret'), 'x')
      await post(origin, callBody('constructor'), 'x')
    })

    expect(counts).toEqual({ 'unknown other error': 2 })
    const metrics = await (await fetch(`${origin}/metrics`)).text()
    expect(metrics).not.toContain('secret')
  })

  it('counts missing, rejected and too limited credentials as refused', async () => {
    const withoutCredentials = await start()
    const rejecting = await start({}, 401)
    const limiting = await start({}, 403, 'INSUFFICIENT_AUTH_SCOPE')

    const counts = await countDuring(rejecting, async () => {
      await post(withoutCredentials, callBody('transloadit_list_templates'), 'Cursor/1.0')
      await post(rejecting, callBody('transloadit_list_templates'), 'Cursor/1.0', 'expired')
      await post(limiting, callBody('transloadit_list_templates'), 'Cursor/1.0', 'token')
    })

    expect(counts).toEqual({ 'transloadit_list_templates cursor refused': 3 })
  })

  it('counts an API failure as an error, not as refused', async () => {
    const origin = await start({}, 404)

    const counts = await countDuring(origin, () =>
      post(origin, callBody('transloadit_list_templates'), 'Cursor/1.0', 'token'),
    )

    expect(counts).toEqual({ 'transloadit_list_templates cursor error': 1 })
  })

  it('counts a shortcut once, under its own name', async () => {
    const origin = await start({}, 401)

    const counts = await countDuring(origin, () =>
      post(origin, callBody('transloadit_encode_video'), 'Cursor/1.0', 'expired'),
    )

    expect(counts).toEqual({ 'transloadit_encode_video cursor refused': 1 })
  })

  it('counts linting that finds problems as ok', async () => {
    const origin = await start()

    const counts = await countDuring(origin, () =>
      post(
        origin,
        callBody('transloadit_lint_assembly_instructions', {
          instructions: { steps: { resized: { robot: '/no/such' } } },
        }),
        'x',
      ),
    )

    expect(counts).toEqual({ 'transloadit_lint_assembly_instructions other ok': 1 })
  })

  it('counts each call of a batch, and nothing for other requests', async () => {
    const origin = await start()

    const counts = await countDuring(origin, async () => {
      await post(
        origin,
        [callBody('transloadit_list_robots', {}, 1), callBody('transloadit_list_robots', {}, 2)],
        'x',
      )
      await post(origin, { jsonrpc: '2.0', id: 3, method: 'tools/list' }, 'x')
    })

    expect(counts).toEqual({ 'transloadit_list_robots other ok': 2 })
  })

  it('does not count a request without a token that a hosted server turns away', async () => {
    const origin = await start({
      resourceMetadataUrl: 'https://api2.transloadit.com/.well-known/oauth-protected-resource/mcp',
      upstreamSecret: 'test-upstream-secret',
    })

    const counts = await countDuring(origin, async () => {
      expect(await post(origin, callBody('transloadit_list_robots'), 'x')).toBe(401)
    })

    expect(counts).toEqual({})
  })
})
