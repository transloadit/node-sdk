import type { AssemblyStatus } from '../../src/alphalib/types/assemblyStatus.ts'

import { createReadStream } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Readable } from 'node:stream'

import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Transloadit } from '../../src/Transloadit.ts'
import { sendTusRequest } from '../../src/tus.ts'

vi.mock('node:fs', async () => {
  const actual = await vi.importActual<typeof import('node:fs')>('node:fs')
  return {
    ...actual,
    createReadStream: vi.fn(actual.createReadStream),
  }
})

vi.mock('../../src/tus.ts', () => ({
  sendTusRequest: vi.fn(),
}))

const sendTusRequestMock = vi.mocked(sendTusRequest)
const createReadStreamMock = vi.mocked(createReadStream)

function buildAssembly(overrides: Partial<AssemblyStatus> = {}): AssemblyStatus {
  const assembly = {
    ok: 'ASSEMBLY_UPLOADING',
    assembly_id: 'assembly-id',
    assembly_url: 'http://example.com/assemblies/assembly-id',
    assembly_ssl_url: 'http://example.com/assemblies/assembly-id',
    tus_url: 'http://example.com/tus',
    tus_uploads: [],
    uploads: [],
    ...overrides,
  } satisfies AssemblyStatus

  return assembly
}

describe('resumeAssemblyUploads', () => {
  beforeEach(() => {
    sendTusRequestMock.mockReset()
    createReadStreamMock.mockClear()
  })

  it('returns the latest assembly status after resuming', async () => {
    const client = new Transloadit({
      authKey: 'key',
      authSecret: 'secret',
      endpoint: 'http://example.com',
    })

    const initial = buildAssembly()
    const updated = buildAssembly({ ok: 'ASSEMBLY_COMPLETED' })

    const fetchAssemblySpy = vi
      .spyOn(
        client as unknown as { _fetchAssemblyStatus: () => Promise<AssemblyStatus> },
        '_fetchAssemblyStatus',
      )
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(updated)

    sendTusRequestMock.mockImplementation(
      () =>
        new Promise<{ uploadUrls: Record<string, string> }>((resolve) => {
          setTimeout(() => resolve({ uploadUrls: {} }), 50)
        }),
    )

    const result = await client.resumeAssemblyUploads({
      assemblyUrl: initial.assembly_url,
      files: {},
    })

    expect(fetchAssemblySpy).toHaveBeenCalledTimes(2)
    expect(result).toBe(updated)
  })

  it('uses the assemblyUrl host when fetching status', async () => {
    const client = new Transloadit({
      authKey: 'key',
      authSecret: 'secret',
      endpoint: 'http://wrong.example',
    })

    const assemblyUrl =
      'https://api2-right.transloadit.com/assemblies/0123456789abcdef0123456789abcdef'
    const assembly = buildAssembly({
      assembly_url: assemblyUrl,
      assembly_ssl_url: assemblyUrl,
    })

    const remoteJsonSpy = vi
      .spyOn(client as unknown as { _remoteJson: (typeof client)['_remoteJson'] }, '_remoteJson')
      .mockResolvedValueOnce(assembly)
      .mockResolvedValueOnce(assembly)

    await client.resumeAssemblyUploads({
      assemblyUrl,
      files: {},
    })

    expect(remoteJsonSpy.mock.calls[0]?.[0]).toEqual(
      expect.objectContaining({
        url: assemblyUrl,
      }),
    )
    expect(remoteJsonSpy.mock.calls[1]?.[0]).toEqual(
      expect.objectContaining({
        url: assemblyUrl,
      }),
    )
  })

  it('waits for assembly completion when requested', async () => {
    const client = new Transloadit({
      authKey: 'key',
      authSecret: 'secret',
      endpoint: 'http://example.com',
    })

    const initial = buildAssembly()
    const latest = buildAssembly({ ok: 'ASSEMBLY_UPLOADING' })
    const completed = buildAssembly({ ok: 'ASSEMBLY_COMPLETED' })

    const fetchAssemblySpy = vi
      .spyOn(
        client as unknown as { _fetchAssemblyStatus: () => Promise<AssemblyStatus> },
        '_fetchAssemblyStatus',
      )
      .mockResolvedValueOnce(initial)
      .mockResolvedValueOnce(latest)

    const awaitSpy = vi.spyOn(client, 'awaitAssemblyCompletion').mockResolvedValue(completed)

    const onAssemblyProgress = vi.fn()

    const result = await client.resumeAssemblyUploads({
      assemblyUrl: initial.assembly_url,
      waitForCompletion: true,
      timeout: 1234,
      onAssemblyProgress,
    })

    expect(fetchAssemblySpy).toHaveBeenCalledTimes(2)
    expect(awaitSpy).toHaveBeenCalledWith(
      initial.assembly_id,
      expect.objectContaining({
        timeout: 1234,
        onAssemblyProgress,
      }),
    )
    expect(result).toBe(completed)
  })

  it('does not open streams for finished uploads', async () => {
    const client = new Transloadit({
      authKey: 'key',
      authSecret: 'secret',
      endpoint: 'http://example.com',
    })

    const dir = await mkdtemp(join(tmpdir(), 'resume-finished-'))
    const filePath = join(dir, 'done.txt')
    await writeFile(filePath, 'done', 'utf8')

    const assembly = buildAssembly({
      uploads: [
        {
          id: 'done-id',
          name: 'done.txt',
          basename: 'done.txt',
          ext: 'txt',
          size: 4,
          mime: null,
          type: null,
          field: 'file1',
          md5hash: null,
          original_id: 'done-id',
          original_basename: 'done.txt',
          original_name: 'done.txt',
          original_path: 'done.txt',
          original_md5hash: null,
          from_batch_import: false,
          is_tus_file: true,
          tus_upload_url: 'http://example.com/tus/done-id',
          url: null,
          ssl_url: null,
          meta: {},
        },
      ],
    })

    vi.spyOn(
      client as unknown as { _fetchAssemblyStatus: () => Promise<AssemblyStatus> },
      '_fetchAssemblyStatus',
    ).mockResolvedValue(assembly)

    sendTusRequestMock.mockResolvedValue({ uploadUrls: {} })

    await client.resumeAssemblyUploads({
      assemblyUrl: assembly.assembly_url,
      files: {
        file1: filePath,
      },
    })

    expect(createReadStreamMock).not.toHaveBeenCalled()
  })

  it('keeps upload URL mapping stable when names include ::', async () => {
    const client = new Transloadit({
      authKey: 'key',
      authSecret: 'secret',
      endpoint: 'http://example.com',
    })

    const dir = await mkdtemp(join(tmpdir(), 'resume-collision-'))
    const fileAPath = join(dir, 'b::1')
    const fileBPath = join(dir, '1')

    await writeFile(fileAPath, 'abc', 'utf8')
    await writeFile(fileBPath, 'abc', 'utf8')

    const assembly = buildAssembly({
      tus_uploads: [
        {
          filename: 'b::1',
          fieldname: 'a',
          user_meta: {},
          size: 3,
          offset: 0,
          finished: false,
          upload_url: 'http://example.com/tus/upload-a',
        },
        {
          filename: '1',
          fieldname: 'a::b',
          user_meta: {},
          size: 3,
          offset: 0,
          finished: false,
          upload_url: 'http://example.com/tus/upload-b',
        },
      ],
    })

    vi.spyOn(
      client as unknown as { _fetchAssemblyStatus: () => Promise<AssemblyStatus> },
      '_fetchAssemblyStatus',
    ).mockResolvedValue(assembly)

    const capturedUploads: Record<string, string> = {}
    sendTusRequestMock.mockImplementation((opts) => {
      Object.assign(capturedUploads, opts.uploadUrls ?? {})
      for (const stream of Object.values(opts.streamsMap)) {
        stream.stream.destroy()
      }
      return Promise.resolve({ uploadUrls: {} })
    })

    await client.resumeAssemblyUploads({
      assemblyUrl: assembly.assembly_url,
      files: {
        a: fileAPath,
        'a::b': fileBPath,
      },
    })

    expect(capturedUploads).toEqual({
      a: 'http://example.com/tus/upload-a',
      'a::b': 'http://example.com/tus/upload-b',
    })
  })

  it('skips resume URLs for non-file uploads', async () => {
    const client = new Transloadit({
      authKey: 'key',
      authSecret: 'secret',
      endpoint: 'http://example.com',
    })

    const assembly = buildAssembly({
      tus_uploads: [
        {
          filename: 'buffer',
          fieldname: 'buffer',
          user_meta: {},
          size: 3,
          offset: 1,
          finished: false,
          upload_url: 'http://example.com/tus/upload-buffer',
        },
      ],
    })

    vi.spyOn(
      client as unknown as { _fetchAssemblyStatus: () => Promise<AssemblyStatus> },
      '_fetchAssemblyStatus',
    ).mockResolvedValue(assembly)

    const capturedUploads: Record<string, string> = {}
    sendTusRequestMock.mockImplementation((opts) => {
      Object.assign(capturedUploads, opts.uploadUrls ?? {})
      for (const stream of Object.values(opts.streamsMap)) {
        stream.stream.destroy()
      }
      return Promise.resolve({ uploadUrls: {} })
    })

    await client.resumeAssemblyUploads({
      assemblyUrl: assembly.assembly_url,
      uploads: {
        buffer: Buffer.from('abc'),
      },
    })

    expect(capturedUploads).toEqual({})
  })

  it('rejects when upload streams error before tus starts', async () => {
    const client = new Transloadit({
      authKey: 'key',
      authSecret: 'secret',
      endpoint: 'http://example.com',
    })

    const failingStream = new Readable({
      read() {},
    })

    const failure = new Error('stream failed')

    vi.spyOn(
      client as unknown as { _fetchAssemblyStatus: () => Promise<AssemblyStatus> },
      '_fetchAssemblyStatus',
    ).mockResolvedValue(buildAssembly())
    sendTusRequestMock.mockImplementation(async (opts) => {
      const stream = Object.values(opts.streamsMap)[0]?.stream
      process.nextTick(() => {
        stream?.emit('error', failure)
      })
      await new Promise<void>((resolve) => {
        setTimeout(resolve, 50)
      })
      return { uploadUrls: {} }
    })

    await expect(
      client.resumeAssemblyUploads({
        assemblyUrl: 'http://example.com/assemblies/assembly-id',
        uploads: {
          file1: failingStream,
        },
      }),
    ).rejects.toThrow('stream failed')
  })
})
