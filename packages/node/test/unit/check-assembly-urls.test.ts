import type { Server, ServerResponse } from 'node:http'

import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import nock from 'nock'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import InconsistentResponseError from '../../src/InconsistentResponseError.ts'
import { Transloadit } from '../../src/Transloadit.ts'

interface Listener {
  origin: string
  server: Server
  requests: string[]
  connections: number
}

const id = '0123456789abcdefghijklmnopqrstuv'
const otherId = 'vutsrqponmlkjihgfedcba9876543210'

function statusBody(url: string, fields: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    ok: 'ASSEMBLY_COMPLETED',
    assembly_id: id,
    assembly_url: url,
    assembly_ssl_url: url,
    ...fields,
  }
}

function sendJson(res: ServerResponse, body: unknown): void {
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify(body))
}

function redirect(res: ServerResponse, location: string): void {
  res.writeHead(302, { Location: location })
  res.end()
}

describe('Check Assembly URLs', () => {
  let respond: (res: ServerResponse, path: string, method: string) => void
  let api: Listener
  let outside: Listener
  let file: string
  let directory: string

  async function listen(isApi: boolean): Promise<Listener> {
    const server = createServer((req, res) => {
      const path = (req.url ?? '').split('?')[0] ?? ''
      const method = req.method ?? ''
      listener.requests.push(`${method} ${path}`)
      req.resume()
      if (isApi) respond(res, path, method)
      else sendJson(res, statusBody(`${listener.origin}/assemblies/${id}`))
    })
    server.on('connection', () => {
      listener.connections += 1
    })
    const listener: Listener = { origin: '', server, requests: [], connections: 0 }
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Expected a TCP address')
    listener.origin = `http://127.0.0.1:${address.port}`
    return listener
  }

  beforeAll(async () => {
    // Only the local listeners may get a real connection.
    nock.disableNetConnect()
    nock.enableNetConnect('127.0.0.1')
    api = await listen(true)
    outside = await listen(false)
    directory = await mkdtemp(join(tmpdir(), 'check-assembly-urls-'))
    file = join(directory, 'file.txt')
    await writeFile(file, 'hello')
  })

  beforeEach(() => {
    respond = (res, path) => sendJson(res, statusBody(`${api.origin}${path}`))
    for (const listener of [api, outside]) {
      listener.requests.length = 0
      listener.connections = 0
    }
  })

  afterEach(() => {
    nock.cleanAll()
  })

  afterAll(async () => {
    nock.enableNetConnect()
    for (const { server } of [api, outside]) {
      server.close()
      server.closeAllConnections()
    }
    await rm(directory, { recursive: true })
  })

  function createClient(endpoint = `${api.origin}/base`): Transloadit {
    return new Transloadit({ authKey: 'key', authSecret: 'secret', endpoint })
  }

  const methods: [string, (client: Transloadit, assemblyUrl: string) => Promise<unknown>][] = [
    [
      'resumeAssemblyUploads',
      (client, assemblyUrl) => client.resumeAssemblyUploads({ assemblyUrl }),
    ],
    [
      'awaitAssemblyCompletion',
      (client, assemblyUrl) => client.awaitAssemblyCompletion(id, { assemblyUrl }),
    ],
  ]

  describe.each(methods)('%s', (_name, call) => {
    it.each([
      id,
      'an-ID_1',
      'a%2Fb',
      'a@b',
    ])('requests %s at the configured endpoint', async (segment) => {
      await call(createClient(), `${api.origin}/base/assemblies/${segment}`)
      expect(new Set(api.requests)).toEqual(new Set([`GET /base/assemblies/${segment}`]))
    })

    it.each([
      [`http://api2.transloadit.com/assemblies/${id}`, 'https://api2.transloadit.com'],
      [`https://api2.transloadit.com/assemblies/${id}`, 'https://api2.transloadit.com'],
      [`https://api2-ab1.transloadit.com/assemblies/${id}`, 'https://api2-ab1.transloadit.com'],
      [`http://api2.ab-1.transloadit.com/assemblies/${id}`, 'https://api2-ab-1.transloadit.com'],
    ])('requests %s over HTTPS', async (assemblyUrl, origin) => {
      const scope = nock(origin)
        .get(`/assemblies/${id}`)
        .query(true)
        .times(2)
        .reply(200, statusBody(assemblyUrl))
      await call(createClient(), assemblyUrl)
      expect(scope.pendingMocks().length).toBeLessThan(2)
      expect(api.requests).toEqual([])
    })

    it('refuses other URLs without a connection', async () => {
      const allowed = `${api.origin}/base/assemblies/${id}`
      const refused = [
        '',
        'not a URL',
        `${outside.origin}/assemblies/${id}`,
        `${outside.origin}/base/assemblies/${id}`,
        // Outside hosts that only look like an allowed one.
        `${api.origin}@${outside.origin.slice('http://'.length)}/base/assemblies/${id}`,
        `${allowed.replace('http://', 'http://user:hunter2@')}`,
        `${api.origin}/assemblies/${id}`,
        `${api.origin}/base/../assemblies/${id}`,
        `${api.origin}/base/templates/${id}`,
        `${allowed.replace('http:', 'https:')}`,
        `${allowed.replace('127.0.0.1', 'localhost')}`,
        `${allowed}/`,
        `${allowed}/replay`,
        `${allowed}?signature=hunter2`,
        `${allowed}?`,
        `${allowed}#`,
        `${allowed}\n`,
        ` ${allowed}`,
        `${allowed}\\x`,
        `${allowed} x`,
        `${allowed}\u0000`,
        `${allowed}%`,
        `${api.origin}/base/assemblies/`,
        `${api.origin}/base/assemblies/.`,
        `${api.origin}/base/assemblies/..`,
        `${api.origin}/base/assemblies/%2e%2E`,
        `https://api2.transloadit.com.example.com/assemblies/${id}`,
        `https://api2.a.b.transloadit.com/assemblies/${id}`,
        `https://xapi2.transloadit.com/assemblies/${id}`,
        `https://transloadit.com/assemblies/${id}`,
        `https://api2.transloadit.com:8443/assemblies/${id}`,
        `https://user:hunter2@api2.transloadit.com/assemblies/${id}`,
        `ftp://api2.transloadit.com/assemblies/${id}`,
        `https://api2.transloadit.com/assemblies/${id.slice(1)}`,
        `https://api2.transloadit.com/assemblies/${id}0`,
        `https://api2.transloadit.com/assemblies/${id.toUpperCase()}`,
        `https://api2.transloadit.com/assemblies/${id}?a=hunter2`,
        `https://api2.transloadit.com/assemblies/${id}\n`,
      ]
      for (const assemblyUrl of refused) {
        const error: unknown = await call(createClient(), assemblyUrl).then(
          () => new Error(`Accepted ${JSON.stringify(assemblyUrl)}`),
          (reason: unknown) => reason,
        )
        expect(String(error)).toMatch(/^Error: Invalid Assembly URL/)
        expect(String(error)).not.toContain('hunter2')
      }
      expect([api.connections, outside.connections]).toEqual([0, 0])
    })

    it('refuses a redirect to another host or port', async () => {
      respond = (res) => redirect(res, `${outside.origin}/assemblies/${id}?token=hunter2`)
      const error: unknown = await call(
        createClient(),
        `${api.origin}/base/assemblies/${id}`,
      ).catch((reason: unknown) => reason)
      expect(String(error)).toContain('redirected to another host, port or protocol')
      expect(String(error)).not.toContain('hunter2')
      expect(outside.connections).toBe(0)
    })

    it('refuses a redirect from HTTPS to HTTP', async () => {
      const url = `https://api2.transloadit.com/assemblies/${id}`
      nock('https://api2.transloadit.com')
        .get(`/assemblies/${id}`)
        .query(true)
        .reply(302, '', { Location: url.replace('https:', 'http:') })
      const insecure = nock('http://api2.transloadit.com')
        .get(`/assemblies/${id}`)
        .query(true)
        .reply(200, statusBody(url))
      await expect(call(createClient(), url)).rejects.toThrow('redirected to another host')
      expect(insecure.isDone()).toBe(false)
    })

    it('follows a redirect on the same host and port', async () => {
      respond = (res, path) => {
        if (path === '/moved') sendJson(res, statusBody(`${api.origin}/base/assemblies/${id}`))
        else redirect(res, '/moved')
      }
      await call(createClient(), `${api.origin}/base/assemblies/${id}`)
      expect(api.requests.slice(0, 2)).toEqual([`GET /base/assemblies/${id}`, 'GET /moved'])
    })
  })

  it('keeps following redirects of requests that name an Assembly ID', async () => {
    respond = (res) => redirect(res, `${outside.origin}/assemblies/${id}`)
    await createClient().getAssembly(id)
    expect(outside.requests).toEqual([`GET /assemblies/${id}`])
  })

  describe('URLs in responses', () => {
    it('uses the allowed URL that the response names', async () => {
      const named = `${api.origin}/base/assemblies/${id}`
      respond = (res) => sendJson(res, statusBody(named))
      await createClient().cancelAssembly(id)
      expect(api.requests).toEqual([`GET /base/assemblies/${id}`, `DELETE /base/assemblies/${id}`])
    })

    it('cancels at the API instance that the response names, over HTTPS', async () => {
      const named = `http://api2.ab1.transloadit.com/assemblies/${id}`
      nock('https://api2.transloadit.com')
        .get(`/assemblies/${id}`)
        .query(true)
        .reply(200, statusBody(named))
      const instance = nock('https://api2-ab1.transloadit.com')
        .delete(`/assemblies/${id}`)
        .reply(200, statusBody(named, { ok: 'ASSEMBLY_CANCELED' }))
      await createClient('https://api2.transloadit.com').cancelAssembly(id)
      expect(instance.isDone()).toBe(true)
    })

    it.each([
      '',
      'nonsense',
      'outside',
    ])('keeps the URL that worked when the response names %j', async (kind) => {
      const named = kind === 'outside' ? `${outside.origin}/assemblies/${id}` : kind
      respond = (res) => sendJson(res, statusBody(named))
      const client = createClient()
      await client.cancelAssembly(id)
      await client.resumeAssemblyUploads({
        assemblyUrl: `${api.origin}/base/assemblies/${id}`,
        waitForCompletion: true,
      })
      expect(api.requests).toEqual([
        `GET /base/assemblies/${id}`,
        `DELETE /base/assemblies/${id}`,
        `GET /base/assemblies/${id}`,
        `GET /base/assemblies/${id}`,
        `GET /base/assemblies/${id}`,
      ])
      expect(outside.connections).toBe(0)
    })

    it.each(['api', 'outside'])('rejects another Assembly ID at the %s host', async (host) => {
      const origin = host === 'api' ? `${api.origin}/base` : outside.origin
      respond = (res) =>
        sendJson(
          res,
          statusBody(`${origin}/assemblies/${otherId}`, { tus_url: `${outside.origin}/files/` }),
        )
      const client = createClient()
      await expect(client.cancelAssembly(id)).rejects.toThrow(InconsistentResponseError)
      await expect(
        client.resumeAssemblyUploads({
          assemblyUrl: `${api.origin}/base/assemblies/${id}`,
          // Only opening files could report that this one is missing.
          files: { file, missing: join(directory, 'missing.txt') },
        }),
      ).rejects.toThrow(InconsistentResponseError)
      expect(api.requests).toEqual([`GET /base/assemblies/${id}`, `GET /base/assemblies/${id}`])
      expect(outside.connections).toBe(0)
    })

    it('refuses a cancel request redirected to another host', async () => {
      respond = (res, path, method) => {
        if (method === 'DELETE') redirect(res, `${outside.origin}${path}`)
        else sendJson(res, statusBody(`${api.origin}${path}`))
      }
      await expect(createClient().cancelAssembly(id)).rejects.toThrow('redirected to another host')
      expect(outside.connections).toBe(0)
    })
  })
})
