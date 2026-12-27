import type { ServerHttp2Session } from 'node:http2'

import type { FetchBearerTokenOptions } from '../e2e/bearer-token.ts'

import { connect, createServer, constants as http2Constants } from 'node:http2'

import { describe, expect, it, vi } from 'vitest'

import { fetchBearerToken, isRefusedHttp2StreamError } from '../e2e/bearer-token.ts'

const tokenUrl = 'https://api2.example.test/token'

const createStreamError = (options?: {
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

const mintToken = (
  fetchImpl: typeof fetch,
  overrides?: Partial<FetchBearerTokenOptions>,
): Promise<string> =>
  fetchBearerToken({
    authKey: 'my-key',
    authSecret: 'my-secret',
    tokenUrl,
    maxAttempts: 4,
    retryDelayMs: 0,
    fetchImpl,
    ...overrides,
  })

describe('isRefusedHttp2StreamError', () => {
  it('matches ERR_HTTP2_STREAM_ERROR with NGHTTP2_REFUSED_STREAM in the cause chain', () => {
    expect(isRefusedHttp2StreamError(createStreamError())).toBe(true)
    expect(isRefusedHttp2StreamError(createStreamError({ includeHttp2ErrorCode: false }))).toBe(
      true,
    )
  })

  it.each<[string, () => unknown]>([
    [
      'NGHTTP2_INTERNAL_ERROR',
      () =>
        createStreamError({
          http2ErrorCode: http2Constants.NGHTTP2_INTERNAL_ERROR,
          message: 'Stream closed with error code NGHTTP2_INTERNAL_ERROR',
        }),
    ],
    [
      'NGHTTP2_CANCEL',
      () =>
        createStreamError({
          http2ErrorCode: http2Constants.NGHTTP2_CANCEL,
          message: 'Stream closed with error code NGHTTP2_CANCEL',
        }),
    ],
    ['fetch TypeError without cause', () => new TypeError('fetch failed')],
    [
      'ECONNREFUSED cause',
      () =>
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('conn'), { code: 'ECONNREFUSED' }),
        }),
    ],
    ['null', () => null],
    [
      'cyclic cause chain',
      () => {
        const first = new Error('outer')
        const second = new Error('inner', { cause: first })
        Object.defineProperty(first, 'cause', { value: second, configurable: true })
        return first
      },
    ],
  ])('rejects %s', (_label, createError) => {
    expect(isRefusedHttp2StreamError(createError())).toBe(false)
  })

  it('matches a real Node HTTP/2 NGHTTP2_REFUSED_STREAM reset', async () => {
    const sessions = new Set<ServerHttp2Session>()
    const server = createServer()
    server.on('session', (session) => {
      sessions.add(session)
      session.on('error', () => {})
      session.on('close', () => sessions.delete(session))
    })
    server.on('stream', (stream) => {
      stream.on('error', () => {})
      stream.close(http2Constants.NGHTTP2_REFUSED_STREAM)
    })

    let client: ReturnType<typeof connect> | undefined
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
        throw new Error('Expected HTTP/2 server to bind a TCP port.')
      }

      const activeClient = connect(`http://127.0.0.1:${address.port}`)
      client = activeClient
      const streamError = await new Promise<unknown>((resolve, reject) => {
        let settled = false
        activeClient.on('error', (err) => {
          if (!settled) {
            settled = true
            reject(err)
          }
        })
        const req = activeClient.request({ ':path': '/token', ':method': 'POST' })
        req.once('error', (err) => {
          settled = true
          resolve(err)
        })
        req.end()
      })
      expect(isRefusedHttp2StreamError(new TypeError('fetch failed', { cause: streamError }))).toBe(
        true,
      )
    } finally {
      client?.destroy()
      for (const session of sessions) {
        session.destroy()
      }
      if (server.listening) {
        await new Promise<void>((resolve) => server.close(() => resolve()))
      }
    }
  })
})

describe('fetchBearerToken', () => {
  it('retries NGHTTP2_REFUSED_STREAM and returns the minted access token', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockRejectedValueOnce(createStreamError())
      .mockRejectedValueOnce(createStreamError())
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ access_token: 'minted-token' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )

    const token = await mintToken(fetchMock)

    expect(token).toBe('minted-token')
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const [url, init] = fetchMock.mock.calls[0] ?? []
    expect(url).toBe(tokenUrl)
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

  it('throws with request context and preserved cause after exhausting retries', async () => {
    const refused = createStreamError()
    const fetchMock = vi.fn<typeof fetch>().mockRejectedValue(refused)

    await expect(mintToken(fetchMock, { maxAttempts: 3 })).rejects.toMatchObject({
      message: expect.stringContaining(`POST ${tokenUrl} (attempt 3/3)`),
      cause: refused,
    })
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it.each<
    [
      string,
      () => {
        fetchMock: ReturnType<typeof vi.fn<typeof fetch>>
        expected: Record<string, unknown>
      },
    ]
  >([
    [
      'non-REFUSED_STREAM HTTP/2 reset',
      () => {
        const cause = createStreamError({
          http2ErrorCode: http2Constants.NGHTTP2_INTERNAL_ERROR,
          message: 'Stream closed with error code NGHTTP2_INTERNAL_ERROR',
        })
        return {
          fetchMock: vi.fn<typeof fetch>().mockRejectedValue(cause),
          expected: {
            message: expect.stringContaining(`POST ${tokenUrl} (attempt 1/4)`),
            cause,
          },
        }
      },
    ],
    [
      'HTTP error response',
      () => ({
        fetchMock: vi
          .fn<typeof fetch>()
          .mockResolvedValue(new Response('Unauthorized', { status: 401 })),
        expected: { message: 'Failed to mint bearer token: 401 Unauthorized' },
      }),
    ],
    [
      'response missing access_token',
      () => ({
        fetchMock: vi
          .fn<typeof fetch>()
          .mockResolvedValue(
            new Response(JSON.stringify({ token_type: 'Bearer' }), { status: 200 }),
          ),
        expected: { message: 'Bearer token response missing access_token.' },
      }),
    ],
  ])('fails immediately without retrying on %s', async (_label, setup) => {
    const { fetchMock, expected } = setup()

    await expect(mintToken(fetchMock)).rejects.toMatchObject(expected)
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    { maxAttempts: 0 },
    { retryDelayMs: -1 },
  ])('rejects invalid retry options %o without issuing a request', async (overrides) => {
    const fetchMock = vi.fn<typeof fetch>()

    await expect(mintToken(fetchMock, overrides)).rejects.toThrow(RangeError)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
