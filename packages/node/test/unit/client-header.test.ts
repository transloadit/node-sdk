import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'

import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'

import { beforeEach, expect, it, onTestFinished, vi } from 'vitest'

import packageJson from '../../package.json' with { type: 'json' }
import OutputCtl from '../../src/cli/OutputCtl.ts'
import { main } from '../../src/cli.ts'
import { Transloadit } from '../../src/Transloadit.ts'

interface RecordedRequest {
  method: string | undefined
  url: string | undefined
  headers: IncomingHttpHeaders
}

const bytes = Buffer.from('abcdefgh')
const assemblyId = 'a'.repeat(32)
const authToken = 'customer-token-0123456789'
const extraHeaders = { 'X-Relay-Secret': 'relay-secret-0123456789' }
const cliClientName = `transloadit-cli:${packageJson.version}, node-sdk:${packageJson.version}`

let file: string
let apiOrigin: string
let uploadOrigin: string
let apiRequests: RecordedRequest[]
let uploadRequests: RecordedRequest[]
let stored: Buffer

async function listen(
  requests: RecordedRequest[],
  respond: (req: IncomingMessage, res: ServerResponse) => Promise<void>,
): Promise<string> {
  const server = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, headers: req.headers })
    respond(req, res).catch((err) => res.destroy(err))
  })
  onTestFinished(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a local port')
  return `http://127.0.0.1:${address.port}`
}

async function respondAsApi(req: IncomingMessage, res: ServerResponse): Promise<void> {
  await buffer(req)
  const assemblyUrl = `${apiOrigin}/assemblies/${assemblyId}`
  const status = {
    ok: 'ASSEMBLY_UPLOADING',
    assembly_id: assemblyId,
    assembly_url: assemblyUrl,
    assembly_ssl_url: assemblyUrl,
    tus_url: `${uploadOrigin}/files/`,
    uploads: [],
    tus_uploads: [
      {
        fieldname: 'source',
        filename: 'input.bin',
        size: bytes.length,
        offset: stored.length,
        finished: false,
        upload_url: `${uploadOrigin}/files/one`,
      },
    ],
  }
  res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(status))
}

async function respondAsUploadServer(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = await buffer(req)
  res.setHeader('Tus-Resumable', '1.0.0')
  if (req.method === 'POST') {
    res.writeHead(201, { Location: `${uploadOrigin}/files/one` }).end()
    return
  }
  if (req.method === 'HEAD') {
    res.writeHead(200, { 'Upload-Offset': stored.length, 'Upload-Length': bytes.length }).end()
    return
  }
  stored = Buffer.concat([stored, body])
  res.writeHead(204, { 'Upload-Offset': stored.length }).end()
}

beforeEach(async () => {
  apiRequests = []
  uploadRequests = []
  stored = Buffer.alloc(0)
  const directory = await mkdtemp(join(tmpdir(), 'client-header-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  file = join(directory, 'input.bin')
  await writeFile(file, bytes)
  // Different origins, like the API and the upload server in production.
  apiOrigin = await listen(apiRequests, respondAsApi)
  uploadOrigin = await listen(uploadRequests, respondAsUploadServer)
})

function expectUploadRequests(methods: string[], clientName: string): void {
  expect(uploadRequests.map(({ method }) => method)).toEqual(methods)
  for (const { headers } of uploadRequests) {
    expect(headers['transloadit-client']).toBe(clientName)
    expect(headers).not.toHaveProperty('authorization')
    expect(headers).not.toHaveProperty('x-relay-secret')
    expect(JSON.stringify(headers)).not.toMatch(/customer-token|relay-secret/)
  }
  expect(stored).toStrictEqual(bytes)
}

function expectApiRequests(clientName: string): void {
  expect(apiRequests).not.toHaveLength(0)
  for (const { headers } of apiRequests) {
    expect(headers).toMatchObject({
      'transloadit-client': clientName,
      authorization: `Bearer ${authToken}`,
      'x-relay-secret': extraHeaders['X-Relay-Secret'],
    })
  }
}

it.each([
  { clientName: undefined, expected: `node-sdk:${packageJson.version}` },
  { clientName: 'my-wrapper:1.2.3', expected: 'my-wrapper:1.2.3' },
])('sends only the client name $expected when creating an upload', async ({
  clientName,
  expected,
}) => {
  const client = new Transloadit({ authToken, clientName, extraHeaders, endpoint: apiOrigin })

  await client.createAssembly({ files: { source: file }, chunkSize: 4 })

  expectUploadRequests(['POST', 'PATCH', 'PATCH'], expected)
  expectApiRequests(expected)
})

it('sends only the client name when resuming an upload', async () => {
  stored = bytes.subarray(0, 3)
  const clientName = 'my-wrapper:1.2.3'
  const client = new Transloadit({ authToken, clientName, extraHeaders, endpoint: apiOrigin })

  await client.resumeAssemblyUploads({
    assemblyUrl: `${apiOrigin}/assemblies/${assemblyId}`,
    files: { source: file },
  })

  expectUploadRequests(['HEAD', 'PATCH'], clientName)
  expectApiRequests(clientName)
})

it.each([
  { option: '--create-upload-endpoint', path: '/files/', offset: 0, methods: ['POST', 'PATCH'] },
  { option: '--resume-upload-endpoint', path: '/files/one', offset: 3, methods: ['HEAD', 'PATCH'] },
])('names the CLI in upload $option', async ({ option, path, offset, methods }) => {
  const print = vi.spyOn(OutputCtl.prototype, 'print').mockImplementation(() => {})
  onTestFinished(() => print.mockRestore())
  stored = bytes.subarray(0, offset)

  await main([
    'upload',
    option,
    `${uploadOrigin}${path}`,
    '--assembly',
    `${apiOrigin}/assemblies/${assemblyId}`,
    file,
  ])

  expect(print).toHaveBeenCalledOnce()
  expectUploadRequests(methods, cliClientName)
})

it('names the CLI in authenticated API requests', async () => {
  const print = vi.spyOn(OutputCtl.prototype, 'print').mockImplementation(() => {})
  onTestFinished(() => {
    print.mockRestore()
    vi.unstubAllEnvs()
  })
  vi.stubEnv('TRANSLOADIT_KEY', 'key')
  vi.stubEnv('TRANSLOADIT_SECRET', 'secret')
  vi.stubEnv('TRANSLOADIT_AUTH_TOKEN', '')

  await main(['assemblies', 'get', assemblyId, '--endpoint', apiOrigin])

  expect(apiRequests).toHaveLength(1)
  expect(apiRequests[0]?.headers['transloadit-client']).toBe(cliClientName)
})
