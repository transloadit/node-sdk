import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'

import { once } from 'node:events'
import { createReadStream, ReadStream } from 'node:fs'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'

import { defaultOptions } from 'tus-js-client'
import { expect, it, onTestFinished, vi } from 'vitest'

import { Transloadit } from '../../src/Transloadit.ts'

const bytes = Buffer.from('abcdefgh')

function expectPatch(headers: IncomingHttpHeaders, body: Buffer, start: number): void {
  expect(headers['upload-offset']).toBe(String(start))
  expect(body).toStrictEqual(bytes.subarray(start))
}

const cases = [
  { source: 'files', committed: 3 },
  { source: 'files', committed: 8 },
  { source: 'uploads', committed: 8 },
]

it.each(cases)('createAssembly recovers a lost tus PATCH response ($source, $committed bytes)', {
  timeout: 5000,
}, async ({ source, committed }) => {
  const directory = await mkdtemp(join(tmpdir(), 'tus-recovery-'))
  onTestFinished(() => rm(directory, { recursive: true, force: true }))
  const file = join(directory, 'input.bin')
  await writeFile(file, bytes)
  const callerStream = source === 'uploads' ? createReadStream(file) : undefined

  const controller = new AbortController()
  const server = createServer()
  onTestFinished(async () => {
    controller.abort()
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a local port')

  const endpoint = `http://127.0.0.1:${address.port}`
  const assemblyId = 'a'.repeat(32)
  const assemblyUrl = `${endpoint}/assemblies/${assemblyId}`
  const tusUrl = `${endpoint}/tus`
  const uploadUrl = `${tusUrl}/file`
  const assembly = {
    ok: 'ASSEMBLY_UPLOADING',
    assembly_id: assemblyId,
    assembly_url: assemblyUrl,
    assembly_ssl_url: assemblyUrl,
    tus_url: tusUrl,
  }
  const remaining = [
    `POST ${assemblyUrl}?redirect=false`,
    `POST ${tusUrl}`,
    `PATCH ${uploadUrl}`,
    `HEAD ${uploadUrl}`,
  ]
  if (committed < bytes.length) remaining.push(`PATCH ${uploadUrl}`)
  let stored = Buffer.alloc(0)

  async function respond(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const url = `http://${req.headers.host}${req.url}`
    expect(`${req.method} ${url}`).toBe(remaining.shift())
    const body = await buffer(req)
    if (url.startsWith(assemblyUrl)) {
      res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(assembly))
      return
    }

    res.setHeader('Tus-Resumable', '1.0.0')
    if (url === tusUrl) {
      expect(body).toHaveLength(0)
      if (callerStream) expect(req.headers['upload-defer-length']).toBe('1')
      else expect(req.headers['upload-length']).toBe(String(bytes.length))
      const filename = callerStream ? 'source' : 'input.bin'
      const metadata = { assembly_url: assemblyUrl, fieldname: 'source', filename }
      expect(String(req.headers['upload-metadata']).split(',').sort()).toEqual(
        Object.entries(metadata)
          .map(([key, value]) => `${key} ${Buffer.from(value).toString('base64')}`)
          .sort(),
      )
      res.writeHead(201, { Location: uploadUrl }).end()
      return
    }
    if (req.method === 'HEAD') {
      expect(body).toHaveLength(0)
      res.writeHead(200, { 'Upload-Offset': stored.length, 'Upload-Length': bytes.length }).end()
      return
    }

    if (callerStream) expect(req.headers['upload-length']).toBe(String(bytes.length))
    expectPatch(req.headers, body, stored.length)
    if (stored.length === 0) {
      stored = body.subarray(0, committed)
      req.socket.destroy()
      return
    }
    stored = Buffer.concat([stored, body])
    res.writeHead(204, { 'Upload-Offset': stored.length }).end()
  }

  // Surface request assertions immediately, even while the client is waiting for a response.
  const serverFailure = new Promise<never>((_, reject) => {
    server.on('error', reject)
    server.on('request', (req, res) => respond(req, res).catch(reject))
  })
  const client = new Transloadit({ authKey: 'key', authSecret: 'secret', endpoint })
  // Observe the original passed to tus and the separate streams piped into PATCH requests.
  const openFile = vi.spyOn(defaultOptions.fileReader, 'openFile')
  const pipe = vi.spyOn(ReadStream.prototype, 'pipe')
  onTestFinished(async () => {
    const input: unknown = callerStream ?? openFile.mock.calls[0]?.[0]
    pipe.mockRestore()
    openFile.mockRestore()
    if (!(input instanceof ReadStream) || input.closed) return
    const closed = once(input, 'close')
    input.destroy()
    await closed
  })
  const creation = client.createAssembly({
    assemblyId,
    ...(callerStream ? { uploads: { source: callerStream } } : { files: { source: file } }),
    signal: controller.signal,
  })
  const result = await Promise.race([creation, serverFailure])
  expect(result).toMatchObject(assembly)
  expect(remaining).toEqual([])
  expect(stored).toStrictEqual(bytes)

  const input: unknown = openFile.mock.calls[0]?.[0]
  if (!(input instanceof ReadStream)) throw new Error('Expected a file stream')
  if (callerStream) expect(input).toBe(callerStream)
  expect(input.path).toBe(file)
  expect(input.bytesRead).toBe(0)
  const atSettlement = { destroyed: input.destroyed, closed: input.closed }
  const slices = pipe.mock.contexts.filter((stream) => stream instanceof ReadStream)
  expect(slices.map((slice) => slice.bytesRead)).toEqual(committed === 3 ? [8, 5] : [8])
  for (const slice of slices) {
    expect(slice).not.toBe(input)
    expect(slice.path).toBe(file)
    if (!slice.closed) await once(slice, 'close')
  }
  expect(atSettlement).toEqual({ destroyed: !callerStream, closed: !callerStream })
})
