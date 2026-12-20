import type { ServerHttp2Session, ServerHttp2Stream } from 'node:http2'

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createSecureServer, constants as http2Constants } from 'node:http2'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { beforeAll, describe, expect, it, vi } from 'vitest'

import { fetchBearerToken, isRefusedHttp2StreamError } from '../e2e/bearer-token.ts'

const createRefusedStreamFetchError = (options?: {
  http2ErrorCode?: number
  includeHttp2ErrorCode?: boolean
  message?: string
}): TypeError => {
  const cause = Object.assign(
    new Error(options?.message ?? 'Stream closed with error code NGHTTP2_REFUSED_STREAM'),
    {
      code: 'ERR_HTTP2_STREAM_ERROR',
      ...(options?.includeHttp2ErrorCode === false
        ? {}
        : { http2ErrorCode: options?.http2ErrorCode ?? http2Constants.NGHTTP2_REFUSED_STREAM }),
    },
  )
  return new TypeError('fetch failed', { cause })
}

const createSelfSignedCert = (): { key: Buffer; cert: string } => {
  const dir = mkdtempSync(join(tmpdir(), 'mcp-h2-cert-'))
  try {
    const keyPath = join(dir, 'key.pem')
    const certPath = join(dir, 'cert.pem')
    const configPath = join(dir, 'openssl.cnf')
    writeFileSync(
      configPath,
      [
        '[req]',
        'distinguished_name = dn',
        'x509_extensions = v3_ext',
        'prompt = no',
        '[dn]',
        'CN = 127.0.0.1',
        '[v3_ext]',
        'subjectAltName = IP:127.0.0.1',
      ].join('\n'),
    )
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '1',
        '-config',
        configPath,
      ],
      { stdio: 'ignore' },
    )
    return {
      key: readFileSync(keyPath),
      cert: readFileSync(certPath, 'utf8'),
    }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

const nodeMajor = Number(process.versions.node.split('.')[0])
const hasOpenSsl = spawnSync('openssl', ['version']).status === 0
const describeHttp2Fetch = nodeMajor >= 26 && hasOpenSsl ? describe : describe.skip

describe('isRefusedHttp2StreamError', () => {
  it('matches ERR_HTTP2_STREAM_ERROR with NGHTTP2_REFUSED_STREAM in the cause chain', () => {
    expect(isRefusedHttp2StreamError(createRefusedStreamFetchError())).toBe(true)
    expect(
      isRefusedHttp2StreamError(createRefusedStreamFetchError({ includeHttp2ErrorCode: false })),
    ).toBe(true)
  })

  it('rejects other HTTP/2 error codes and non-HTTP/2 errors', () => {
    expect(
      isRefusedHttp2StreamError(
        createRefusedStreamFetchError({
          http2ErrorCode: http2Constants.NGHTTP2_INTERNAL_ERROR,
          message: 'Stream closed with error code NGHTTP2_INTERNAL_ERROR',
        }),
      ),
    ).toBe(false)
    expect(
      isRefusedHttp2StreamError(
        createRefusedStreamFetchError({
          http2ErrorCode: http2Constants.NGHTTP2_CANCEL,
          message: 'Stream closed with error code NGHTTP2_CANCEL',
        }),
      ),
    ).toBe(false)
    expect(isRefusedHttp2StreamError(new TypeError('fetch failed'))).toBe(false)
    expect(
      isRefusedHttp2StreamError(
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('conn'), { code: 'ECONNREFUSED' }),
        }),
      ),
    ).toBe(false)
    expect(isRefusedHttp2StreamError(null)).toBe(false)
  })

  it('handles cyclic cause chains without looping infinitely', () => {
    const first = new Error('outer')
    const second = new Error('inner', { cause: first })
    Object.defineProperty(first, 'cause', { value: second, configurable: true })
    expect(isRefusedHttp2StreamError(first)).toBe(false)
  })
})

describe('fetchBearerToken', () => {
  it('retries NGHTTP2_REFUSED_STREAM and returns the minted access token', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(createRefusedStreamFetchError())
      .mockRejectedValueOnce(createRefusedStreamFetchError())
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'minted-token' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )

    const token = await fetchBearerToken({
      authKey: 'my-key',
      authSecret: 'my-secret',
      tokenUrl: 'https://api2.example.test/token',
      maxAttempts: 4,
      retryDelayMs: 0,
      fetchImpl: fetchMock,
    })

    expect(token).toBe('minted-token')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe('https://api2.example.test/token')
    expect(init).toMatchObject({
      method: 'POST',
      redirect: 'error',
      headers: {
        Authorization: `Basic ${Buffer.from('my-key:my-secret').toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
    })
    const params = new URLSearchParams(String(init?.body))
    expect(params.get('grant_type')).toBe('client_credentials')
    expect(params.get('scope')).toBe('assemblies:write assemblies:read')
    expect(params.get('aud')).toBe('api2')
  })

  it('throws with request context and preserved cause after exhausting NGHTTP2_REFUSED_STREAM retries', async () => {
    const refused = createRefusedStreamFetchError()
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(refused)

    await expect(
      fetchBearerToken({
        authKey: 'my-key',
        authSecret: 'my-secret',
        tokenUrl: 'https://api2.example.test/token',
        maxAttempts: 3,
        retryDelayMs: 0,
        fetchImpl: fetchMock,
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('POST https://api2.example.test/token (attempt 3/3)'),
      cause: refused,
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('does not retry non-REFUSED_STREAM HTTP/2 or network failures', async () => {
    const internalErr = createRefusedStreamFetchError({
      http2ErrorCode: http2Constants.NGHTTP2_INTERNAL_ERROR,
      message: 'Stream closed with error code NGHTTP2_INTERNAL_ERROR',
    })
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(internalErr)

    await expect(
      fetchBearerToken({
        authKey: 'my-key',
        authSecret: 'my-secret',
        tokenUrl: 'https://api2.example.test/token',
        maxAttempts: 4,
        retryDelayMs: 0,
        fetchImpl: fetchMock,
      }),
    ).rejects.toMatchObject({
      message: expect.stringContaining('POST https://api2.example.test/token (attempt 1/4)'),
      cause: internalErr,
    })
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not retry HTTP error responses', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response('Unauthorized', { status: 401 }))

    await expect(
      fetchBearerToken({
        authKey: 'my-key',
        authSecret: 'my-secret',
        tokenUrl: 'https://api2.example.test/token',
        maxAttempts: 4,
        retryDelayMs: 0,
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow('Failed to mint bearer token: 401 Unauthorized')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('does not retry responses missing access_token', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response(JSON.stringify({ token_type: 'Bearer' }), { status: 200 }))

    await expect(
      fetchBearerToken({
        authKey: 'my-key',
        authSecret: 'my-secret',
        tokenUrl: 'https://api2.example.test/token',
        maxAttempts: 4,
        retryDelayMs: 0,
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow('Bearer token response missing access_token.')
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it('rejects invalid retry option values without issuing a request', async () => {
    const fetchMock = vi.fn<typeof fetch>()

    await expect(
      fetchBearerToken({
        authKey: 'my-key',
        authSecret: 'my-secret',
        maxAttempts: 0,
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(RangeError)
    await expect(
      fetchBearerToken({
        authKey: 'my-key',
        authSecret: 'my-secret',
        retryDelayMs: -1,
        fetchImpl: fetchMock,
      }),
    ).rejects.toThrow(RangeError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describeHttp2Fetch('fetchBearerToken over real HTTP/2', () => {
  let certMaterial: { key: Buffer; cert: string } | undefined

  beforeAll(() => {
    certMaterial = createSelfSignedCert()
  })

  const withHttp2Server = async (
    onStream: (
      stream: ServerHttp2Stream,
      session: ServerHttp2Session,
      attemptNumber: number,
    ) => void,
    run: (tokenUrl: string, getStreamCount: () => number) => Promise<void>,
  ): Promise<void> => {
    if (!certMaterial) {
      throw new Error('Expected test TLS certificate to be initialized.')
    }
    const { key, cert } = certMaterial
    // Load `node:tls` lazily inside the Node 26+ HTTP/2 helper so older supported Node releases
    // without `setDefaultCACertificates` can still load and run the portable tests in this file.
    const { getCACertificates, setDefaultCACertificates } = await import('node:tls')
    const originalCas = getCACertificates('default')
    const sessions = new Set<ServerHttp2Session>()
    const server = createSecureServer({ key, cert })
    let streamCount = 0
    server.on('session', (session) => {
      sessions.add(session)
      session.on('error', () => {})
      session.on('close', () => {
        sessions.delete(session)
      })
      session.on('stream', (stream) => {
        stream.on('error', () => {})
        streamCount += 1
        onStream(stream, session, streamCount)
      })
    })

    setDefaultCACertificates([...originalCas, cert])
    try {
      await new Promise<void>((resolve, reject) => {
        server.once('error', reject)
        server.listen(0, '127.0.0.1', () => {
          server.off('error', reject)
          resolve()
        })
      })

      const address = server.address()
      if (!address || typeof address === 'string') {
        throw new Error('Expected HTTP/2 test server to bind a TCP port.')
      }
      const tokenUrl = `https://127.0.0.1:${address.port}/token`
      await run(tokenUrl, () => streamCount)
    } finally {
      setDefaultCACertificates(originalCas)
      for (const session of sessions) {
        session.destroy()
      }
      if (server.listening) {
        await new Promise<void>((resolve) => {
          server.close(() => resolve())
        })
      }
    }
  }

  it('recovers when a real HTTP/2 server refuses the first stream with NGHTTP2_REFUSED_STREAM', async () => {
    await withHttp2Server(
      (stream, _session, attemptNumber) => {
        if (attemptNumber === 1) {
          stream.close(http2Constants.NGHTTP2_REFUSED_STREAM)
          return
        }
        stream.respond({ ':status': 200, 'content-type': 'application/json' })
        stream.end(JSON.stringify({ access_token: 'h2-recovered-token' }))
      },
      async (tokenUrl, getStreamCount) => {
        const token = await fetchBearerToken({
          authKey: 'key',
          authSecret: 'secret',
          tokenUrl,
          maxAttempts: 3,
          retryDelayMs: 5,
        })
        expect(token).toBe('h2-recovered-token')
        expect(getStreamCount()).toBe(2)
      },
    )
  })

  it('recovers when a draining HTTP/2 session sends GOAWAY and NGHTTP2_REFUSED_STREAM', async () => {
    await withHttp2Server(
      (stream, session, attemptNumber) => {
        if (attemptNumber === 1) {
          session.goaway(http2Constants.NGHTTP2_NO_ERROR, 0)
          stream.close(http2Constants.NGHTTP2_REFUSED_STREAM)
          return
        }
        stream.respond({ ':status': 200, 'content-type': 'application/json' })
        stream.end(JSON.stringify({ access_token: 'h2-drain-recovered' }))
      },
      async (tokenUrl, getStreamCount) => {
        const token = await fetchBearerToken({
          authKey: 'key',
          authSecret: 'secret',
          tokenUrl,
          maxAttempts: 3,
          retryDelayMs: 5,
        })
        expect(token).toBe('h2-drain-recovered')
        expect(getStreamCount()).toBe(2)
      },
    )
  })

  it('does not retry a real HTTP/2 NGHTTP2_INTERNAL_ERROR reset', async () => {
    await withHttp2Server(
      (stream) => {
        stream.close(http2Constants.NGHTTP2_INTERNAL_ERROR)
      },
      async (tokenUrl, getStreamCount) => {
        await expect(
          fetchBearerToken({
            authKey: 'key',
            authSecret: 'secret',
            tokenUrl,
            maxAttempts: 3,
            retryDelayMs: 5,
          }),
        ).rejects.toThrow(`POST ${tokenUrl} (attempt 1/3)`)
        expect(getStreamCount()).toBe(1)
      },
    )
  })

  it('does not follow HTTP/2 redirects or retry them', async () => {
    await withHttp2Server(
      (stream) => {
        stream.respond({ ':status': 303, location: '/other' })
        stream.end()
      },
      async (tokenUrl, getStreamCount) => {
        await expect(
          fetchBearerToken({
            authKey: 'key',
            authSecret: 'secret',
            tokenUrl,
            maxAttempts: 3,
            retryDelayMs: 5,
          }),
        ).rejects.toThrow(`POST ${tokenUrl} (attempt 1/3)`)
        expect(getStreamCount()).toBe(1)
      },
    )
  })
})
