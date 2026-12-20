import { constants as http2Constants } from 'node:http2'
import { setTimeout as delay } from 'node:timers/promises'

import { z } from 'zod'

import { isRecord } from '../../src/json.ts'

export const defaultBearerTokenUrl = 'https://api2.transloadit.com/token'

export type FetchBearerTokenOptions = {
  authKey: string
  authSecret: string
  tokenUrl?: string
  scope?: string
  aud?: string
  maxAttempts?: number
  retryDelayMs?: number
  fetchImpl?: typeof fetch
}

const tokenResponseSchema = z.object({
  access_token: z.string().min(1),
})

/**
 * Returns true when an error (or any error in its `cause` chain) is an HTTP/2
 * `NGHTTP2_REFUSED_STREAM` stream reset. Per RFC 9113 §8.7, the peer performed no application
 * processing on a refused stream, so retrying the request (including `POST`) is safe.
 */
export const isRefusedHttp2StreamError = (err: unknown): boolean => {
  const seen = new Set<unknown>()
  let current: unknown = err

  while (isRecord(current) && !seen.has(current)) {
    seen.add(current)
    if (current.code === 'ERR_HTTP2_STREAM_ERROR') {
      if (typeof current.http2ErrorCode === 'number') {
        return current.http2ErrorCode === http2Constants.NGHTTP2_REFUSED_STREAM
      }
      if (
        typeof current.message === 'string' &&
        current.message.includes('NGHTTP2_REFUSED_STREAM')
      ) {
        return true
      }
    }
    current = current.cause
  }

  return false
}

/**
 * Mints a bearer token via `POST /token` for the MCP bearer-auth E2E suite.
 *
 * Retries strictly on HTTP/2 `NGHTTP2_REFUSED_STREAM` (error code 7), which RFC 9113 §8.7
 * guarantees occurred before the server processed the request. All other transport errors and
 * HTTP error responses fail immediately without retrying.
 */
export const fetchBearerToken = async (options: FetchBearerTokenOptions): Promise<string> => {
  const {
    authKey,
    authSecret,
    tokenUrl = defaultBearerTokenUrl,
    scope = 'assemblies:write assemblies:read',
    // This server is self-hosted and forwards the token to API2 as is. API2 only accepts `mcp`
    // tokens when the hosted MCP service relays them, so a self-hosted server needs an `api2` one.
    aud = 'api2',
    maxAttempts = 4,
    retryDelayMs = 100,
    fetchImpl = fetch,
  } = options

  if (!Number.isInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError(`maxAttempts must be a positive integer, got ${maxAttempts}`)
  }
  if (!Number.isFinite(retryDelayMs) || retryDelayMs < 0) {
    throw new RangeError(`retryDelayMs must be a non-negative finite number, got ${retryDelayMs}`)
  }

  const basic = Buffer.from(`${authKey}:${authSecret}`).toString('base64')
  const body = new URLSearchParams({
    grant_type: 'client_credentials',
    scope,
    aud,
  }).toString()

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let response: Response
    try {
      response = await fetchImpl(tokenUrl, {
        method: 'POST',
        // Never follow redirects with Basic Auth credentials or retry an already-processed POST
        // if a redirect target fails with NGHTTP2_REFUSED_STREAM.
        redirect: 'error',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      })
    } catch (err) {
      if (isRefusedHttp2StreamError(err) && attempt < maxAttempts) {
        const delayMs = retryDelayMs * 2 ** (attempt - 1)
        if (delayMs > 0) {
          await delay(delayMs)
        }
        continue
      }
      const detail = err instanceof Error ? err.message : String(err)
      throw new Error(
        `Failed to mint bearer token via POST ${tokenUrl} (attempt ${attempt}/${maxAttempts}): ${detail}`,
        { cause: err },
      )
    }

    if (!response.ok) {
      const text = await response.text()
      throw new Error(`Failed to mint bearer token: ${response.status} ${text}`)
    }

    const parsed = tokenResponseSchema.safeParse(await response.json())
    if (!parsed.success) {
      throw new Error('Bearer token response missing access_token.')
    }

    return parsed.data.access_token
  }

  throw new Error(`Failed to mint bearer token via POST ${tokenUrl}: no attempts executed`)
}
