import type { IncomingMessage, Server, ServerResponse } from 'node:http'

import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { main } from '../../src/cli.ts'
import { RequestError, Transloadit } from '../../src/Transloadit.ts'

interface Listener {
  origin: string
  requests: string[]
  server: Server
}

async function listen(
  respond: (req: IncomingMessage, res: ServerResponse) => void,
): Promise<Listener> {
  const requests: string[] = []
  const server = createServer((req, res) => {
    requests.push(`${req.method} ${(req.url ?? '').replace(/&?(signature|params)=[^&]*/g, '')}`)
    req.resume()
    req.on('end', () => respond(req, res))
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Expected a TCP address')
  return { origin: `http://127.0.0.1:${address.port}`, requests, server }
}

const id = '0123456789abcdef0123456789abcdef'

describe('Redirects', () => {
  let respond: (req: IncomingMessage, res: ServerResponse) => void
  let api: Listener
  let outside: Listener
  let directory: string

  const status = (origin: string): string =>
    JSON.stringify({
      ok: 'ASSEMBLY_COMPLETED',
      assembly_id: id,
      assembly_url: `${origin}/assemblies/${id}`,
      assembly_ssl_url: `${origin}/assemblies/${id}`,
      tus_url: `${origin}/resumable/files/`,
      results: {},
    })

  beforeAll(async () => {
    api = await listen((req, res) => respond(req, res))
    outside = await listen((_req, res) => res.end(status(outside.origin)))
    directory = await mkdtemp(join(tmpdir(), 'redirects-'))
  })

  beforeEach(() => {
    api.requests.length = 0
    outside.requests.length = 0
  })

  afterEach(() => {
    process.exitCode = undefined
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  afterAll(async () => {
    for (const { server } of [api, outside]) {
      server.close()
      server.closeAllConnections()
    }
    await rm(directory, { recursive: true })
  })

  const createClient = (): Transloadit =>
    new Transloadit({ authKey: 'key', authSecret: 'secret', endpoint: api.origin, timeout: 2000 })

  /** Answers like the API does for a Template that has a `redirect_url`. */
  function respondWithRedirectUrl(req: IncomingMessage, res: ServerResponse): void {
    if (req.method === 'POST' && !req.url?.includes('redirect=false')) {
      res.writeHead(302, { Location: `${outside.origin}/thanks` })
    }
    res.end(status(api.origin))
  }

  it('creates an Assembly from a Template with a redirect_url', async () => {
    respond = respondWithRedirectUrl
    const assembly = await createClient().createAssembly({
      assemblyId: id,
      params: { template_id: 'template' },
      timeout: 2000,
    })
    expect(assembly.assembly_id).toBe(id)
    expect(api.requests).toEqual([`POST /assemblies/${id}?redirect=false`])
    expect(outside.requests).toEqual([])
  })

  it('creates an Assembly from a Template with a redirect_url in the CLI', async () => {
    respond = respondWithRedirectUrl
    vi.stubEnv('TRANSLOADIT_KEY', 'key')
    vi.stubEnv('TRANSLOADIT_SECRET', 'secret')
    vi.stubEnv('TRANSLOADIT_AUTH_TOKEN', '')
    vi.stubEnv('TRANSLOADIT_CREDENTIALS_FILE', join(directory, 'credentials'))
    await writeFile(join(directory, 'credentials'), '')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const run = main([
      ...['assemblies', 'create', '--template', 'template', '--endpoint', api.origin],
      ...['--output', join(directory, 'out')],
    ])
    await run
    expect(process.exitCode).toBeUndefined()
    expect(api.requests[0]).toMatch(/^POST \/assemblies\/[0-9a-f]{32}\?redirect=false$/)
    expect(outside.requests).toEqual([])
  }, 5000)

  const calls: [string, (client: Transloadit) => Promise<unknown>][] = [
    ['getAssembly', (client) => client.getAssembly(id)],
    ['listAssemblies', (client) => client.listAssemblies()],
    ['getTemplate', (client) => client.getTemplate('a')],
    ['getBill', (client) => client.getBill('2026-01')],
    ['listPortals', (client) => client.listPortals()],
    ['createTemplate', (client) => client.createTemplate({ name: 'a', template: {} })],
    ['editTemplate', (client) => client.editTemplate('a', { name: 'a', template: {} })],
    ['deleteTemplate', (client) => client.deleteTemplate('a')],
    ['replayAssembly', (client) => client.replayAssembly(id)],
  ]
  it.each(calls)('%s does not follow a redirect to another host', async (_name, call) => {
    for (const statusCode of [301, 302, 303, 307, 308]) {
      respond = (_req, res) => {
        res.writeHead(statusCode, { Location: `${outside.origin}/elsewhere` })
        res.write('{')
      }
      await expect(call(createClient())).rejects.toThrow('redirected to another host')
    }
    expect(outside.requests).toEqual([])
  })

  it('uses no upload address from an answer of another host', async () => {
    respond = (_req, res) =>
      res.writeHead(303, { Location: `${outside.origin}/assemblies/${id}` }).end()
    await expect(
      createClient().createAssembly({ assemblyId: id, uploads: { file: 'hello' } }),
    ).rejects.toThrow('redirected to another host')
    expect(outside.requests).toEqual([])
  })

  it.each([
    301, 302, 303, 307, 308,
  ])('follows a %i answer to a GET on the same host', async (statusCode) => {
    respond = (req, res) => {
      if (req.url !== '/moved') res.writeHead(statusCode, { Location: '/moved' })
      res.end(status(api.origin))
    }
    await expect(createClient().getAssembly(id)).resolves.toMatchObject({ assembly_id: id })
    expect(api.requests).toEqual([`GET /assemblies/${id}?`, 'GET /moved'])
  })

  it('returns the original answer without followRedirects', async () => {
    respond = (_req, res) => {
      res.writeHead(302, { Location: '/moved' })
      res.end(status(api.origin))
    }
    const client = new Transloadit({
      authKey: 'key',
      authSecret: 'secret',
      endpoint: api.origin,
      followRedirects: false,
    })
    await expect(client.getAssembly(id)).resolves.toMatchObject({ assembly_id: id })
    expect(api.requests).toHaveLength(1)
  })

  it.each([301, 302, 307, 308])('reports a %i answer to a POST at once', async (statusCode) => {
    respond = (_req, res) => {
      res.writeHead(statusCode, { Location: '/moved' })
      // An answer that never ends must not hold back the error.
      res.write('{')
    }
    const error: unknown = await createClient()
      .createAssembly({ timeout: 2000 })
      .catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(RequestError)
    expect(String(error)).toContain(`redirect (HTTP ${statusCode}), which is not followed`)
    expect(api.requests).toHaveLength(1)
  })

  it.each([
    ['PUT', (client: Transloadit) => client.editTemplate('a', { name: 'a', template: {} })],
    ['DELETE', (client: Transloadit) => client.deleteTemplate('a')],
  ])('reports a redirect of a %s at once', async (method, call) => {
    respond = (_req, res) => res.writeHead(307, { Location: '/moved' }).end()
    await expect(call(createClient())).rejects.toThrow(
      `answered a ${method} request with a redirect (HTTP 307)`,
    )
    expect(api.requests).toHaveLength(1)
  })

  it('follows a 303 answer to a POST on the same host with a GET', async () => {
    respond = (req, res) => {
      if (req.method === 'POST') res.writeHead(303, { Location: '/created' })
      res.end(status(api.origin))
    }
    await createClient().createAssembly({ assemblyId: id })
    expect(api.requests).toEqual([`POST /assemblies/${id}?redirect=false`, 'GET /created'])
  })
})
