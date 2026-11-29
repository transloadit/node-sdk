import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'

import type { SevLogger } from '@transloadit/sev-logger'

import type { RequestTransport } from './request-transport.ts'
import type { TransloaditMcpServerOptions } from './server.ts'

import {
  applyCorsHeaders,
  assertHttpOptions,
  isBasicAuthorized,
  normalizePath,
  parsePathname,
  readBodyWithinLimit,
  rejectMissingBearerToken,
  rejectMissingMcpToken,
  resolveAllowedOrigins,
  resolveMaxRequestBodyBytes,
  sendBodyTooLarge,
  sendServerInfoForBareGet,
} from './http-helpers.ts'
import { parseJson } from './json.ts'
import { getDiagnosticsLogger } from './logger.ts'
import { getMetrics, getMetricsContentType } from './metrics.ts'
import { assertRequestBodyLimit } from './options.ts'
import { createRequestTransport } from './request-transport.ts'
import { createTransloaditMcpServer } from './server.ts'
import { buildServerCard, serverCardPath } from './server-card.ts'

/** Network metadata available to the host's rate limiter before the request body is read. */
export interface PublicMcpRateLimitRequest {
  readonly headers: Readonly<IncomingHttpHeaders>
  readonly remoteAddress: string | undefined
}

export type TransloaditMcpHttpOptions = Omit<TransloaditMcpServerOptions, 'publicOnly'> & {
  allowedOrigins?: string[]
  allowedHosts?: string[]
  enableDnsRebindingProtection?: boolean
  mcpToken?: string
  path?: string
  /** Opt in to a separate public-only endpoint. Requires a rate limiter. */
  publicPath?: string
  /** Opt in to fixed-origin docs search on the public endpoint. Defaults to false. */
  publicDocsSearch?: boolean
  /** Request body limit for the public endpoint, up to 128 KiB. */
  publicMaxRequestBodyBytes?: number
  /** Return null to admit the POST or positive whole seconds to retry. Honor the signal on abort. */
  checkPublicRateLimit?: (
    request: PublicMcpRateLimitRequest,
    signal: AbortSignal,
  ) => Promise<number | null>
  metricsPath?: string | false
  metricsAuth?: { username: string; password: string }
  /** Largest accepted request body; defaults to 1 MiB hosted and 10 MiB self-hosted. */
  maxRequestBodyBytes?: number
  // Ignored on purpose: the hosted HTTP server is stateless and does not mint session IDs.
  sessionIdGenerator?: (() => string) | undefined
  logger?: SevLogger
}

export type TransloaditMcpHttpHandler = ((
  req: IncomingMessage,
  res: ServerResponse,
) => Promise<void>) & {
  close: () => Promise<void>
}

const defaultPath = '/mcp'
const maxPublicBodyBytes = 128 * 1024
const publicRateLimitTimeoutMs = 2_000
const publicUnavailable = 'Public MCP is temporarily unavailable.'

function sendRpcError(res: ServerResponse, status: number, code: number, message: string): void {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json')
  res.end(JSON.stringify({ jsonrpc: '2.0', error: { code, message }, id: null }))
}

function applyPublicCorsHeaders(
  req: IncomingMessage,
  res: ServerResponse,
  allowedOrigins: string[] | undefined,
): boolean {
  // Cache variants must also distinguish requests that arrive without an Origin header.
  if (allowedOrigins?.length) res.setHeader('Vary', 'Origin')
  else res.setHeader('Access-Control-Allow-Origin', '*')
  return applyCorsHeaders(req, res, allowedOrigins)
}

async function admitPublicPost(
  req: IncomingMessage,
  res: ServerResponse,
  check: NonNullable<TransloaditMcpHttpOptions['checkPublicRateLimit']>,
  pendingChecks: Set<AbortController>,
  logger: SevLogger,
): Promise<boolean> {
  const controller = new AbortController()
  const abort = () => controller.abort()
  const deadline = setTimeout(abort, publicRateLimitTimeoutMs)
  const cancelled = new Promise<undefined>((resolve) =>
    controller.signal.addEventListener('abort', () => resolve(undefined), { once: true }),
  )
  pendingChecks.add(controller)
  res.once('close', abort)

  let diagnostic: string
  try {
    const request = { headers: req.headers, remoteAddress: req.socket.remoteAddress }
    const retryAfter = await Promise.race([check(request, controller.signal), cancelled])
    if (res.destroyed || res.writableEnded) return false
    if (!controller.signal.aborted && retryAfter === null) return true
    if (
      !controller.signal.aborted &&
      typeof retryAfter === 'number' &&
      Number.isSafeInteger(retryAfter) &&
      retryAfter > 0
    ) {
      res.setHeader('Retry-After', String(retryAfter))
      sendRpcError(res, 429, -32000, 'Too many requests.')
      return false
    }
    diagnostic = controller.signal.aborted ? 'cancelled' : 'invalid_retry_delay'
  } catch {
    diagnostic = 'check_failed'
  } finally {
    clearTimeout(deadline)
    pendingChecks.delete(controller)
    res.off('close', abort)
  }
  if (!res.destroyed && !res.writableEnded) {
    logger.warn('Public MCP rate limit check unavailable: %s', diagnostic)
    sendRpcError(res, 503, -32000, publicUnavailable)
  }
  return false
}

export function createTransloaditMcpHttpHandler(
  options: TransloaditMcpHttpOptions = {},
): TransloaditMcpHttpHandler {
  const activeRequests = new Set<{
    transport: RequestTransport['transport']
    server: Awaited<ReturnType<typeof createTransloaditMcpServer>>
  }>()
  const pendingChecks = new Set<AbortController>()
  const publicResponses = new Set<ServerResponse>()
  let publicClosing = false
  const logger = (options.logger ?? getDiagnosticsLogger()).nest('http')
  assertHttpOptions(options)
  const expectedPath = options.path ?? defaultPath
  const metricsPath =
    options.metricsPath === false ? undefined : normalizePath(options.metricsPath ?? '/metrics')
  const metricsAuth = options.metricsAuth
  const allowedOrigins = resolveAllowedOrigins(options)
  const publicPath =
    options.publicPath === undefined ? undefined : normalizePath(options.publicPath)
  const publicCardPath = publicPath === undefined ? undefined : `${publicPath}${serverCardPath}`
  const { checkPublicRateLimit, publicMaxRequestBodyBytes } = options
  if (publicPath !== undefined) {
    if (
      !/^(\/[\w-]+)+$/.test(publicPath) ||
      [normalizePath(expectedPath), serverCardPath, metricsPath].includes(publicPath) ||
      [normalizePath(expectedPath), metricsPath].includes(publicCardPath)
    ) {
      throw new Error('publicPath must be a distinct absolute path.')
    }
    if (typeof checkPublicRateLimit !== 'function') {
      throw new Error('publicPath requires checkPublicRateLimit.')
    }
    assertRequestBodyLimit(publicMaxRequestBodyBytes, 'publicMaxRequestBodyBytes')
    if ((publicMaxRequestBodyBytes ?? maxPublicBodyBytes) > maxPublicBodyBytes) {
      throw new Error('publicMaxRequestBodyBytes must be at most 128 KiB.')
    }
  }
  const publicServerOptions = {
    publicOnly: true,
    publicDocsSearch: options.publicDocsSearch,
    logger: options.logger,
    serverName: options.serverName,
    serverVersion: options.serverVersion,
  }

  const serverCardJson = JSON.stringify(
    buildServerCard(expectedPath, {
      authKey: options.authKey,
      authSecret: options.authSecret,
      resourceMetadataUrl: options.resourceMetadataUrl,
    }),
  )
  const publicCardJson =
    publicPath === undefined
      ? undefined
      : JSON.stringify(buildServerCard(publicPath, publicServerOptions))

  const handler = (async (req, res) => {
    const pathname = normalizePath(parsePathname(req.url, expectedPath))
    const publicRequest = pathname === publicPath

    if (pathname === serverCardPath || pathname === publicCardPath) {
      const publicCard = pathname === publicCardPath
      const cors = publicCard ? applyPublicCorsHeaders : applyCorsHeaders
      if (!cors(req, res, options.allowedOrigins)) {
        return
      }
      res.setHeader('Access-Control-Allow-Methods', 'GET,HEAD,OPTIONS')
      if (req.method === 'OPTIONS') {
        res.statusCode = 204
        res.end()
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405
        res.end('Method Not Allowed')
        return
      }
      res.statusCode = 200
      res.setHeader('Content-Type', 'application/json; charset=utf-8')
      res.setHeader('Cache-Control', 'public, max-age=3600')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      const body = publicCard ? publicCardJson : serverCardJson
      res.end(req.method === 'HEAD' ? undefined : body)
      return
    }

    if (metricsPath && pathname === metricsPath) {
      if (metricsAuth && !isBasicAuthorized(req, metricsAuth)) {
        res.statusCode = 401
        res.setHeader('WWW-Authenticate', 'Basic realm="metrics"')
        res.end('Unauthorized')
        return
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        res.statusCode = 405
        res.end('Method Not Allowed')
        return
      }

      res.statusCode = 200
      res.setHeader('Content-Type', getMetricsContentType())
      if (req.method === 'HEAD') {
        res.end()
        return
      }
      res.end(await getMetrics())
      return
    }

    if (!publicRequest && pathname !== normalizePath(expectedPath)) {
      res.statusCode = 404
      res.end('Not Found')
      return
    }

    const cors = publicRequest ? applyPublicCorsHeaders : applyCorsHeaders
    if (!cors(req, res, publicRequest ? options.allowedOrigins : allowedOrigins)) {
      return
    }
    if (publicRequest) {
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS')
      res.setHeader('Access-Control-Expose-Headers', 'Retry-After')
    }

    if (req.method === 'OPTIONS') {
      res.statusCode = 204
      res.end()
      return
    }

    if (!publicRequest && rejectMissingMcpToken(req, res, options.mcpToken)) {
      return
    }

    if (!publicRequest && rejectMissingBearerToken(req, res, options.resourceMetadataUrl)) {
      return
    }

    if (sendServerInfoForBareGet(req, res)) {
      return
    }

    if (req.method !== 'POST') {
      if (publicRequest) res.setHeader('Allow', 'GET, POST, OPTIONS')
      sendRpcError(res, 405, -32000, 'Method not allowed.')
      return
    }

    let publicClosed: Promise<null> | undefined
    if (publicRequest && checkPublicRateLimit) {
      if (publicClosing) {
        res.setHeader('Connection', 'close')
        sendRpcError(res, 503, -32000, publicUnavailable)
        return
      }
      publicResponses.add(res)
      publicClosed = new Promise((resolve) => {
        res.once('close', () => {
          publicResponses.delete(res)
          resolve(null)
        })
      })
      if (!(await admitPublicPost(req, res, checkPublicRateLimit, pendingChecks, logger))) return
    }
    if (res.destroyed || res.writableEnded) return
    const maxBytes = publicRequest
      ? (publicMaxRequestBodyBytes ?? maxPublicBodyBytes)
      : resolveMaxRequestBodyBytes(options)
    const body = readBodyWithinLimit(req, maxBytes).catch((error: unknown) => {
      if (publicRequest && req.destroyed && !req.complete) return null
      throw error
    })
    const rawBody = publicClosed ? await Promise.race([body, publicClosed]) : await body
    if (rawBody === null || res.destroyed || res.writableEnded) return
    if (rawBody === undefined) {
      sendBodyTooLarge(res, maxBytes)
      return
    }
    const parsedBody = parseJson(rawBody)
    if (publicRequest && Array.isArray(parsedBody)) {
      sendRpcError(res, 400, -32600, 'Batch requests are not supported.')
      return
    }
    const { transport, handle } = createRequestTransport({
      ...options,
      publicOnly: publicRequest,
    })
    const server = createTransloaditMcpServer(publicRequest ? publicServerOptions : options)
    const activeRequest = { transport, server }
    activeRequests.add(activeRequest)
    const cleanupActiveRequest = () => {
      activeRequests.delete(activeRequest)
      void transport.close()
      void server.close()
    }
    res.on('close', cleanupActiveRequest)
    try {
      await server.connect(transport)
      if (!res.destroyed && !res.writableEnded) {
        const handling = handle(req, res, parsedBody)
        // The SDK's JSON transport can drop its response resolver on close.
        if (publicClosed) await Promise.race([handling, publicClosed])
        else await handling
      }
    } catch {
      if (!res.destroyed && !res.headersSent) {
        res.statusCode = 500
        res.end('Internal Server Error')
      }
    } finally {
      activeRequests.delete(activeRequest)
    }
  }) as TransloaditMcpHttpHandler

  handler.close = async () => {
    publicClosing = true
    for (const check of pendingChecks) check.abort()
    for (const response of publicResponses) {
      if (response.destroyed || response.writableEnded) continue
      if (response.headersSent) {
        response.destroy()
      } else {
        response.setHeader('Connection', 'close')
        sendRpcError(response, 503, -32000, publicUnavailable)
      }
    }
    await Promise.all(
      Array.from(activeRequests, async (activeRequest) => {
        activeRequests.delete(activeRequest)
        const { transport, server } = activeRequest
        await Promise.all([transport.close(), server.close()])
      }),
    )
  }

  return handler
}
