import type { AddressInfo } from 'node:net'

import { createServer } from 'node:http'

import { describe, expect, it, onTestFinished } from 'vitest'

import { builtinShortcuts } from '../../src/builtin-shortcuts.ts'
import { createTransloaditMcpHttpHandler } from '../../src/http.ts'

type HandlerOptions = NonNullable<Parameters<typeof createTransloaditMcpHttpHandler>[0]>

const metricName = 'transloadit_mcp_tool_calls_total'

type Api = (path: string) => { status: number; body: unknown }

const failWith =
  (status: number, error = 'API_ERROR'): Api =>
  () => ({ status, body: { error } })

const hosted = {
  resourceMetadataUrl: 'https://api2.transloadit.com/.well-known/oauth-protected-resource/mcp',
  upstreamSecret: 'test-upstream-secret',
}

/** Serves MCP at /mcp and, for the tools that need an account, the given API. */
const start = async (
  options: HandlerOptions = {},
  api: Api = () => ({ status: 200, body: { items: [], count: 0 } }),
): Promise<string> => {
  const server = createServer((req, res) => {
    if (req.url?.startsWith('/mcp') || req.url === '/metrics') {
      void handler(req, res)
      return
    }
    req.resume()
    const { status, body } = api(new URL(req.url ?? '/', 'http://localhost').pathname)
    res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(body))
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
    const rejecting = await start({}, failWith(401))
    const limiting = await start({}, failWith(403, 'INSUFFICIENT_AUTH_SCOPE'))
    const wrongSecret = await start(
      { authKey: 'key', authSecret: 'wrong' },
      failWith(400, 'INVALID_SIGNATURE'),
    )

    const counts = await countDuring(rejecting, async () => {
      await post(withoutCredentials, callBody('transloadit_list_templates'), 'Cursor/1.0')
      await post(rejecting, callBody('transloadit_list_templates'), 'Cursor/1.0', 'expired')
      await post(limiting, callBody('transloadit_list_templates'), 'Cursor/1.0', 'token')
      await post(wrongSecret, callBody('transloadit_list_templates'), 'Cursor/1.0')
    })

    expect(counts).toEqual({ 'transloadit_list_templates cursor refused': 4 })
  })

  it('counts an API failure as an error, not as refused', async () => {
    const origin = await start({}, failWith(404))

    const counts = await countDuring(origin, () =>
      post(origin, callBody('transloadit_list_templates'), 'Cursor/1.0', 'token'),
    )

    expect(counts).toEqual({ 'transloadit_list_templates cursor error': 1 })
  })

  it('counts a shortcut that creates an Assembly once, under its own name', async () => {
    const shortcut = builtinShortcuts[0]
    if (!shortcut) throw new Error('Missing a shortcut')
    const template = {
      id: shortcut.id,
      description: 'Description',
      summary: 'Summary',
      fields_schema: { type: 'object', properties: {} },
      content: { fields: {}, steps: { original: { robot: '/upload/handle' } } },
    }
    const requests: string[] = []
    const origin = await start({ authKey: 'key', authSecret: 'secret' }, (path) => {
      requests.push(path)
      if (path === '/templates') return { status: 200, body: { items: [template], count: 1 } }
      if (path.startsWith('/templates/')) return { status: 200, body: template }
      return {
        status: 200,
        body: {
          ok: 'ASSEMBLY_COMPLETED',
          assembly_id: 'a'.repeat(32),
          assembly_url: `${origin}/assemblies/${'a'.repeat(32)}`,
          assembly_ssl_url: `${origin}/assemblies/${'a'.repeat(32)}`,
        },
      }
    })

    const counts = await countDuring(origin, () =>
      post(origin, callBody(shortcut.name, { expected_uploads: 1 }), 'Cursor/1.0'),
    )

    expect(requests.some((path) => path.startsWith('/assemblies'))).toBe(true)
    expect(counts).toEqual({ [`${shortcut.name} cursor ok`]: 1 })
  })

  it('counts a tool this deployment does not offer as unknown', async () => {
    const origin = await start(hosted)

    const counts = await countDuring(origin, () =>
      post(origin, callBody('transloadit_list_portals'), 'Cursor/1.0', 'token'),
    )

    expect(counts).toEqual({ 'unknown cursor error': 1 })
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
    const origin = await start(hosted)

    const counts = await countDuring(origin, async () => {
      expect(await post(origin, callBody('transloadit_list_robots'), 'x')).toBe(401)
    })

    expect(counts).toEqual({})
  })
})
