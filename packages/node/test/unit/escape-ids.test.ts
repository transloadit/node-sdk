import type { AddressInfo } from 'node:net'

import { once } from 'node:events'
import { createServer } from 'node:http'

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { Transloadit } from '../../src/Transloadit.ts'

interface PathCase {
  name: string
  prefix: string
  suffix?: string
  call: (client: Transloadit, id: string) => Promise<unknown>
}

const cases: PathCase[] = [
  {
    name: 'createAssembly',
    prefix: '/assemblies/',
    call: (client, id) => client.createAssembly({ assemblyId: id }),
  },
  {
    name: 'getAssembly',
    prefix: '/assemblies/',
    call: (client, id) => client.getAssembly(id),
  },
  {
    name: 'awaitAssemblyCompletion',
    prefix: '/assemblies/',
    call: (client, id) => client.awaitAssemblyCompletion(id),
  },
  {
    name: 'cancelAssembly',
    prefix: '/assemblies/',
    call: (client, id) => client.cancelAssembly(id),
  },
  {
    name: 'replayAssembly',
    prefix: '/assemblies/',
    suffix: '/replay',
    call: (client, id) => client.replayAssembly(id),
  },
  {
    name: 'replayAssemblyNotification',
    prefix: '/assembly_notifications/',
    suffix: '/replay',
    call: (client, id) => client.replayAssemblyNotification(id),
  },
  {
    name: 'getTemplate',
    prefix: '/templates/',
    call: (client, id) => client.getTemplate(id),
  },
  {
    name: 'editTemplate',
    prefix: '/templates/',
    call: (client, id) => client.editTemplate(id, { name: 'renamed' }),
  },
  {
    name: 'deleteTemplate',
    prefix: '/templates/',
    call: (client, id) => client.deleteTemplate(id),
  },
  {
    name: 'getTemplateCredential',
    prefix: '/template_credentials/',
    call: (client, id) => client.getTemplateCredential(id),
  },
  {
    name: 'editTemplateCredential',
    prefix: '/template_credentials/',
    call: (client, id) =>
      client.editTemplateCredential(id, { name: 'renamed', type: 's3', content: {} }),
  },
  {
    name: 'deleteTemplateCredential',
    prefix: '/template_credentials/',
    call: (client, id) => client.deleteTemplateCredential(id),
  },
  {
    name: 'getBill',
    prefix: '/bill/',
    call: (client, id) => client.getBill(id),
  },
]

const damCases: Pick<PathCase, 'name' | 'call'>[] = [
  { name: 'getStoredAsset', call: (client, id) => client.getStoredAsset(id) },
  {
    name: 'moveStoredAsset',
    call: (client, id) => client.moveStoredAsset(id, { filename: 'renamed.jpg' }),
  },
  { name: 'deleteStoredAsset', call: (client, id) => client.deleteStoredAsset(id) },
]

const refusedIds = ['', '.', '..', '%2e', '%2E', '%2e%2e', '%2e%2E', '%2E%2e', '.%2e', '%2E.']
const normalId = '0123456789abcdef0123456789abcdef'

describe('Escape IDs in request paths', () => {
  // Raw request targets as received, because HTTP mocks may decode or normalize the path.
  const targets: string[] = []
  let endpoint = ''
  let client: Transloadit

  const server = createServer((req, res) => {
    targets.push(req.url ?? '')
    req.resume()
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify({
        ok: 'ASSEMBLY_COMPLETED',
        assembly_id: normalId,
        assembly_url: `${endpoint}/status`,
        assembly_ssl_url: `${endpoint}/status`,
      }),
    )
  })

  beforeAll(async () => {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const { port } = server.address() as AddressInfo // A TCP listener never has a string address.
    endpoint = `http://127.0.0.1:${port}`
    client = new Transloadit({ authKey: 'key', authSecret: 'secret', endpoint })
  })

  beforeEach(() => {
    targets.length = 0
  })

  afterAll(async () => {
    server.close()
    server.closeAllConnections()
    await once(server, 'close')
  })

  describe.each(cases)('$name', ({ call, prefix, suffix = '' }) => {
    it.each([
      ['a/../b?c=d#e%2f', 'a%2F..%2Fb%3Fc=d%23e%252f'],
      ['a b\\c|é\n', 'a%20b%5Cc%7C%C3%A9%0A'],
      ["aZ09-._~!$&'()*+,;=:@", "aZ09-._~!$&'()*+,;=:@"],
      ['%40', '%2540'],
      ['%2e%2e/a', '%252e%252e%2Fa'],
      ['...', '...'],
      [normalId, normalId],
      ['2026-11', '2026-11'],
    ])('sends %j as one segment', async (id, segment) => {
      await call(client, id)
      expect(targets[0]?.split('?')[0]).toBe(`${prefix}${segment}${suffix}`)
    })

    it.each(refusedIds)('rejects %j without a request', async (id) => {
      await expect(call(client, id)).rejects.toMatchObject({ code: 'ERR_ASSERTION' })
      expect(targets).toEqual([])
    })
  })

  describe.each(
    cases.filter(({ prefix }) => prefix === '/templates/'),
  )('$name with Builtin Templates', ({ call }) => {
    it.each([
      'builtin/encode-hls-video@latest',
      'builtin/encode-hls-video@0.0.1',
      'builtin/encode-hls-video',
    ])('sends %j as is', async (id) => {
      await call(client, id)
      expect(targets[0]?.split('?')[0]).toBe(`/templates/${id}`)
    })

    it.each([
      ['builtin/../bill', 'builtin/..%2Fbill'],
      ['builtin/x/../../bill', 'builtin/x%2F..%2F..%2Fbill'],
      ['builtin/x@..', 'builtin/x@..'],
      ['builtin/x@1/../../bill', 'builtin/x@1%2F..%2F..%2Fbill'],
      ['builtin//x', 'builtin/%2Fx'],
      ['builtin/x?c=d#e%2f\n', 'builtin/x%3Fc=d%23e%252f%0A'],
      ['a/builtin/x', 'a%2Fbuiltin%2Fx'],
      ['Builtin/x', 'Builtin%2Fx'],
      ['builtin', 'builtin'],
    ])('sends %j as %j', async (id, path) => {
      await call(client, id)
      expect(targets[0]?.split('?')[0]).toBe(`/templates/${path}`)
    })

    it.each(refusedIds.map((id) => `builtin/${id}`))('rejects %j without a request', async (id) => {
      await expect(call(client, id)).rejects.toMatchObject({ code: 'ERR_ASSERTION' })
      expect(targets).toEqual([])
    })
  })

  it.each(
    cases.filter(({ prefix }) => prefix !== '/templates/'),
  )('$name keeps no slash for Builtin Template names', async ({ call, prefix, suffix = '' }) => {
    await call(client, 'builtin/x@1')
    expect(targets[0]?.split('?')[0]).toBe(`${prefix}builtin%2Fx@1${suffix}`)
  })

  it.each(damCases)('$name rejects other values than asset IDs', async ({ call }) => {
    for (const id of ['a/../b?c=d#e%2f', ...refusedIds]) {
      await expect(call(client, id)).rejects.toThrow()
    }
    expect(targets).toEqual([])
  })

  it.each(damCases)('$name sends a normal asset ID unchanged', async ({ call }) => {
    const assetId = 'AAAAAAAAAAAAAAAAAAAAAA'
    // The stub response is not a Storage response, so only the request matters here.
    await expect(call(client, assetId)).rejects.toThrow()
    expect(targets.map((target) => target.split('?')[0])).toEqual([`/dam/assets/${assetId}`])
  })

  it('reports the requested address as the last used Assembly URL', async () => {
    await client.createAssembly({ assemblyId: 'a/b' })
    expect(client.getLastUsedAssemblyUrl()).toBe(`${endpoint}/assemblies/a%2Fb`)
    expect(targets).toEqual(['/assemblies/a%2Fb?redirect=false'])
  })

  it('still generates an ID when createAssembly gets none', async () => {
    const creation = client.createAssembly()
    await creation
    expect(creation.assemblyId).toMatch(/^[0-9a-f]{32}$/)
    expect(targets).toEqual([`/assemblies/${creation.assemblyId}?redirect=false`])
  })
})
