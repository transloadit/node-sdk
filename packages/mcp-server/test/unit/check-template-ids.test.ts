import type { Server } from 'node:http'

import { once } from 'node:events'
import { createServer } from 'node:http'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { builtinShortcuts } from '../../src/builtin-shortcuts.ts'
import { createTransloaditMcpServer } from '../../src/server.ts'
import { parseToolPayload } from '../e2e/mcp-client.ts'

describe('Check Template IDs', () => {
  const requests: string[] = []
  let api: Server
  let client: Client

  beforeAll(async () => {
    api = createServer((req, res) => {
      requests.push(`${req.method} ${(req.url ?? '').split('?')[0]}`)
      req.resume()
      res.writeHead(404, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ error: 'TEMPLATE_NOT_FOUND', message: 'Unknown Template' }))
    })
    api.listen(0, '127.0.0.1')
    await once(api, 'listening')
    const address = api.address()
    if (address === null || typeof address === 'string') throw new Error('Expected a TCP address')
    const server = createTransloaditMcpServer({
      authKey: 'key',
      authSecret: 'secret',
      endpoint: `http://127.0.0.1:${address.port}`,
    })
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
    client = new Client({ name: 'check-template-ids', version: '1.0.0' })
    await Promise.all([server.connect(serverTransport), client.connect(clientTransport)])
  })

  beforeEach(() => {
    requests.length = 0
  })

  afterAll(async () => {
    await client.close()
    api.close()
    api.closeAllConnections()
  })

  const create = async (instructions: unknown): Promise<unknown> =>
    parseToolPayload(
      await client.callTool({ name: 'transloadit_create_assembly', arguments: { instructions } }),
    )

  const notFound = (templateId: string): Record<string, unknown> => ({
    status: 'error',
    errors: [
      {
        code: 'mcp_template_not_found',
        message: `Template not found: ${templateId}`,
        path: 'instructions.template_id',
        hint: expect.stringContaining('transloadit_list_templates'),
      },
    ],
  })

  it.each([
    '0123456789abcdef0123456789abcdef',
    'my-template',
    'builtin/encode-hls-video',
    'builtin/encode-hls-video@latest',
    'builtin/encode-hls-video@0.0.1',
  ])('looks up %s', async (templateId) => {
    expect(await create({ template_id: templateId })).toMatchObject(notFound(templateId))
    expect(requests).toEqual([`GET /templates/${templateId}`])
  })

  it.each([
    '',
    '.',
    '..',
    '../bill/2026-11',
    'a/b',
    'a b',
    'a%2Fb',
    'a?b',
    'a\n',
    'My_Template',
    'builtin/',
    'builtin/..',
    'builtin/../bill',
    'builtin//x',
    'builtin/x@',
    'builtin/x@.',
    'builtin/x@..',
    'builtin/x@1/../../bill',
    'builtin/x@1\n',
    'other/x',
  ])('refuses %j without a request', async (templateId) => {
    expect(await create({ template_id: templateId })).toMatchObject(notFound(templateId))
    expect(await create(JSON.stringify({ template_id: templateId }))).toMatchObject(
      notFound(templateId),
    )
    expect(requests).toEqual([])
  })

  it('refuses values that are not text without a request', async () => {
    const templateId = { toString: 'a' }
    expect(await create({ template_id: templateId })).toMatchObject(
      notFound(JSON.stringify(templateId)),
    )
    expect(requests).toEqual([])
  })

  it('accepts the Template ID of every shortcut', async () => {
    for (const { id } of builtinShortcuts) await create({ template_id: id })
    expect(requests).toEqual(builtinShortcuts.map(({ id }) => `GET /templates/${id}`))
  })
})
