import type { IncomingHttpHeaders } from 'node:http'
import type { AddressInfo } from 'node:net'

import { createServer } from 'node:http'
import { buffer } from 'node:stream/consumers'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { expect, it, onTestFinished } from 'vitest'

import packageJson from '../../package.json' with { type: 'json' }
import { createTransloaditMcpHttpHandler } from '../../src/http.ts'
import { upstreamSecretHeader } from '../../src/server.ts'
import { parseToolPayload } from '../e2e/mcp-client.ts'

it('identifies the MCP server, without credentials, to the upload server', async () => {
  const api: IncomingHttpHeaders[] = []
  const uploads: Array<{ method: string | undefined; headers: IncomingHttpHeaders }> = []
  let origin = ''
  // One listener serves the MCP endpoint, the API and the upload server.
  const httpServer = createServer((req, res) => {
    if (req.url?.startsWith('/mcp')) {
      void handler(req, res)
      return
    }
    void buffer(req).then((body) => {
      if (req.url?.startsWith('/assemblies')) {
        api.push(req.headers)
        const assemblyUrl = `${origin}/assemblies/${'a'.repeat(32)}`
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            ok: 'ASSEMBLY_UPLOADING',
            assembly_id: 'a'.repeat(32),
            assembly_url: assemblyUrl,
            assembly_ssl_url: assemblyUrl,
            tus_url: `${origin}/files/`,
          }),
        )
        return
      }
      uploads.push({ method: req.method, headers: req.headers })
      res.setHeader('Tus-Resumable', '1.0.0')
      if (req.method === 'POST') res.writeHead(201, { Location: `${origin}/files/one` }).end()
      else res.writeHead(204, { 'Upload-Offset': body.length }).end()
    })
  })
  await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(httpServer.address() as AddressInfo).port}`
  const handler = createTransloaditMcpHttpHandler({
    endpoint: origin,
    metricsPath: false,
    upstreamSecret: 'upstream-s3cr3t',
  })
  const client = new Client({ name: 'client-header', version: '1.0.0' })
  onTestFinished(async () => {
    await client.close()
    await handler.close()
    httpServer.closeAllConnections()
    await new Promise<void>((resolve) => httpServer.close(() => resolve()))
  })
  await client.connect(
    new StreamableHTTPClientTransport(new URL(`${origin}/mcp`), {
      requestInit: { headers: { Authorization: 'Bearer forwarded-token' } },
    }),
  )

  const result = await client.callTool({
    name: 'transloadit_create_assembly',
    arguments: {
      instructions: { steps: { ':original': { robot: '/upload/handle' } } },
      files: [{ kind: 'base64', field: 'file', base64: 'aGk=', filename: 'hi.txt' }],
      upload_behavior: 'await',
    },
  })
  const payload = parseToolPayload(CallToolResultSchema.parse(result))

  expect(payload.status).toBe('ok')
  const clientName = `mcp-server:${packageJson.version}`
  expect(api[0]).toMatchObject({
    'transloadit-client': clientName,
    authorization: 'Bearer forwarded-token',
    [upstreamSecretHeader.toLowerCase()]: 'upstream-s3cr3t',
  })
  expect(uploads.map(({ method }) => method)).toEqual(['POST', 'PATCH'])
  for (const { headers } of uploads) {
    expect(headers['transloadit-client']).toBe(clientName)
    expect(JSON.stringify(headers)).not.toMatch(/forwarded-token|upstream-s3cr3t/)
  }
})
