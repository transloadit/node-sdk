import type {
  CreateDocumentShareOptions,
  DocumentShareCreated,
  DocumentShareRevoked,
  RevokeDocumentShareOptions,
} from '../../src/Transloadit.ts'

import { once } from 'node:events'
import { createServer } from 'node:http'
import { inspect } from 'node:util'

import { signParamsSync } from '@transloadit/utils/node'
import debug from 'debug'
import nock from 'nock'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { ZodError } from 'zod'

import { tryCatch } from '../../src/alphalib/tryCatch.ts'
import {
  ApiError,
  InconsistentResponseError,
  RequestError,
  TimeoutError,
  Transloadit,
} from '../../src/Transloadit.ts'

const endpoint = 'http://127.0.0.1:9'
const path = '/file-library/document-shares'
const credentials = { authKey: 'key', authSecret: 'secret', endpoint }
const client = new Transloadit(credentials)
const version = {
  asset_id: 'AQEBAQEBAQEBAQEBAQEBAQ',
  version_id: 'AgICAgICAgICAgICAgICAg',
} satisfies CreateDocumentShareOptions
const target = {
  ...version,
  share_id: 'AwMDAwMDAwMDAwMDAwMDAw',
} satisfies RevokeDocumentShareOptions
const token = 's'.repeat(43)
const url = `https://sample-school.tlcdn.com/d/${token}/`
const created = {
  ...target,
  ok: 'DOCUMENT_SHARE_CREATED',
  message: 'Document share created.',
  url,
  rendition: 'original',
  expires_at: null,
  allow_download: false,
} satisfies DocumentShareCreated
const revoked = {
  ok: 'DOCUMENT_SHARE_REVOKED',
  message: 'Document share revoked.',
} satisfies DocumentShareRevoked

beforeEach(() => nock.disableNetConnect())
afterEach(() => {
  nock.cleanAll()
  nock.enableNetConnect()
  vi.restoreAllMocks()
})

function checkForm(body: unknown, method: 'POST' | 'DELETE', fields: object): void {
  const parts = [...String(body).matchAll(/name="([^"]+)"\r\n\r\n([^\r\n]*)/gu)]
  expect(parts.map((part) => part[1])).toEqual(['params', 'signature'])
  const params = parts[0][2]
  expect(parts[1][2]).toBe(signParamsSync(params, credentials.authSecret))
  expect(JSON.parse(params)).toStrictEqual({
    ...fields,
    auth: { key: credentials.authKey, expires: expect.any(String), method, path },
  })
}

test('creates a link for one version with signed defaults and keeps the signal off the wire', async () => {
  let sent: unknown
  nock(endpoint)
    .post(path, (body) => {
      sent = body
      return true
    })
    .reply(200, created)

  const result = await client.createDocumentShare({
    ...version,
    signal: new AbortController().signal,
  })
  expect(result).toEqual(created)
  checkForm(sent, 'POST', { ...version, title: null, expires_at: null, allow_download: false })
})

test('sends an optional Unicode title, expiry and download setting and accepts a PDF rendition', async () => {
  const expires_at = Date.now() + 60_000
  const options = { ...version, title: ` ${'📚'.repeat(255)} \n`, expires_at, allow_download: true }
  const response = { ...created, expires_at, allow_download: true, rendition: 'pdf' }
  let sent: unknown
  nock(endpoint)
    .post(path, (body) => {
      sent = body
      return true
    })
    .reply(200, response)

  await expect(client.createDocumentShare(options)).resolves.toEqual(response)
  checkForm(sent, 'POST', options)
})

test('signs the expiry from an options getter instead of defaulting to a permanent link', async () => {
  const expiry = Date.now() + 60_000
  class ShareOptions {
    asset_id = version.asset_id
    version_id = version.version_id
    get expires_at(): number {
      return expiry
    }
  }
  let sent: unknown
  nock(endpoint)
    .post(path, (body) => {
      sent = body
      return true
    })
    .reply(200, { ...created, expires_at: expiry })
  await expect(client.createDocumentShare(new ShareOptions())).resolves.toMatchObject({
    expires_at: expiry,
  })
  checkForm(sent, 'POST', { ...version, title: null, expires_at: expiry, allow_download: false })
})

test('revokes repeatedly with only the three IDs and a signed DELETE', async () => {
  const sent: unknown[] = []
  const requests = nock(endpoint)
    .delete(path, (body) => {
      sent.push(body)
      return true
    })
    .twice()
    .reply(200, revoked)

  await expect(
    client.revokeDocumentShare({ ...target, signal: new AbortController().signal }),
  ).resolves.toEqual(revoked)
  await expect(client.revokeDocumentShare(target)).resolves.toEqual(revoked)
  expect(requests.isDone()).toBe(true)
  checkForm(sent[0], 'DELETE', target)
  checkForm(sent[1], 'DELETE', target)
})

test.each([
  { asset_id: 'invalid' },
  { version_id: `${'A'.repeat(21)}B` },
  { workspace: 'other' },
  { workspace_id: 'other' },
  { origin: 'https://example.com' },
  { auth: { key: 'other' } },
  { token },
  { url },
  { bearer: token },
])('rejects invalid IDs and untrusted fields before either request (%#)', async (extra) => {
  await expect(client.createDocumentShare({ ...version, ...extra })).rejects.toBeInstanceOf(
    ZodError,
  )
  await expect(client.revokeDocumentShare({ ...target, ...extra })).rejects.toBeInstanceOf(ZodError)
})

test('requires a version for creation and a valid share ID for revocation', async () => {
  // @ts-expect-error JavaScript callers can omit the version.
  await expect(client.createDocumentShare({ asset_id: version.asset_id })).rejects.toBeInstanceOf(
    ZodError,
  )
  // @ts-expect-error JavaScript callers can omit the share ID.
  await expect(client.revokeDocumentShare(version)).rejects.toBeInstanceOf(ZodError)
  await expect(client.revokeDocumentShare({ ...version, share_id: 'bad' })).rejects.toBeInstanceOf(
    ZodError,
  )
})

test.each([
  { title: ' \n ' },
  { title: '📚'.repeat(256) },
  { expires_at: Date.now() - 1 },
  { expires_at: 253402300799001 },
  { expires_at: 253402300798999.5 },
  { allow_download: 'yes' },
])('rejects invalid share options (%#)', async (extra) => {
  // @ts-expect-error Includes an invalid flag from an untyped caller.
  await expect(client.createDocumentShare({ ...version, ...extra })).rejects.toBeInstanceOf(
    ZodError,
  )
})

test('requires an Auth Key and secret and refuses delegated bearer credentials', async () => {
  const bearer = new Transloadit({ endpoint, authToken: 'delegated' })
  await expect(bearer.createDocumentShare(version)).rejects.toThrow(/authKey and authSecret/)
  await expect(bearer.revokeDocumentShare(target)).rejects.toThrow(/authKey and authSecret/)
})

test.each([
  { ok: 'WRONG' },
  { message: '' },
  { asset_id: target.share_id },
  { version_id: target.share_id },
  { share_id: 'bad' },
  { url: 'javascript:alert(1)' },
  { url: `https://example.com/d/${token}/` },
  { rendition: 'other' },
  { expires_at: -1 },
  { expires_at: Date.now() + 60_000 },
  { allow_download: true },
  { allow_download: 'false' },
])('refuses malformed or mismatched creation responses (%#)', async (override) => {
  nock(endpoint)
    .post(path)
    .reply(200, { ...created, ...override })
  await expect(client.createDocumentShare(version)).rejects.toBeInstanceOf(
    InconsistentResponseError,
  )
})

test.each([
  { ok: 'WRONG' },
  { message: '' },
])('validates revocation responses (%#)', async (override) => {
  nock(endpoint)
    .delete(path)
    .reply(200, { ...revoked, ...override })
  await expect(client.revokeDocumentShare(target)).rejects.toBeInstanceOf(InconsistentResponseError)
})

test('drops response fields this version does not know instead of losing the one-time URL', async () => {
  nock(endpoint)
    .post(path)
    .reply(200, { ...created, added_later: true })
    .delete(path)
    .reply(200, { ...revoked, added_later: true })
  await expect(client.createDocumentShare(version)).resolves.toStrictEqual(created)
  await expect(client.revokeDocumentShare(target)).resolves.toStrictEqual(revoked)
})

test.each([
  [400, 'DOCUMENT_SHARE_INVALID'],
  [403, 'INSUFFICIENT_AUTH_SCOPE'],
  [404, 'DOCUMENT_SHARE_NOT_FOUND'],
  [422, 'DOCUMENT_SHARE_UNSUPPORTED'],
  [503, 'DOCUMENT_SHARE_UNAVAILABLE'],
])('returns ApiError with the status and code for HTTP %i', async (status, code) => {
  const body = { error: code, message: 'Request failed.' }
  nock(endpoint).post(path).reply(status, body).delete(path).reply(status, body)
  const [createError] = await tryCatch(client.createDocumentShare(version))
  const [revokeError] = await tryCatch(client.revokeDocumentShare(target))
  for (const error of [createError, revokeError]) {
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ code, statusCode: status })
    expect(error?.message).toContain(`HTTP ${status}`)
  }
})

test('waits and retries a rate-limited creation with a fresh signed form', async () => {
  let sent: unknown
  const requests = nock(endpoint)
    .post(path)
    .reply(429, { error: 'RATE_LIMIT_REACHED' }, { 'Retry-After': '0.01' })
    .post(path, (body) => {
      sent = body
      return true
    })
    .reply(200, created)
  await expect(client.createDocumentShare(version)).resolves.toEqual(created)
  expect(requests.isDone()).toBe(true)
  checkForm(sent, 'POST', { ...version, title: null, expires_at: null, allow_download: false })
})

test('rebuilds the signed DELETE on 429 without exposing private responses to gotRetry', async () => {
  const calculateDelay = vi.fn(() => 0)
  const sdk = new Transloadit({ ...credentials, gotRetry: { methods: ['DELETE'], calculateDelay } })
  let sent: unknown
  nock(endpoint)
    .delete(path)
    .reply(429, { error: 'RATE_LIMIT_REACHED', info: { retryIn: 0.01 } })
    .delete(path, (body) => {
      sent = body
      return true
    })
    .reply(503, { error: 'DOCUMENT_SHARE_UNAVAILABLE', message: url })
  await expect(sdk.revokeDocumentShare(target)).rejects.toMatchObject({ statusCode: 503 })
  checkForm(sent, 'DELETE', target)
  expect(calculateDelay).not.toHaveBeenCalled()
})

test.each([
  'abort',
  'timeout',
])('preserves got errors on %s during rate-limit backoff', async (mode) => {
  const controller = new AbortController()
  const first = nock(endpoint)
    .post(path)
    .reply(429, { info: { retryIn: 1 } })
  first.on('replied', () => {
    setTimeout(
      () =>
        controller.abort(
          mode === 'timeout' ? new DOMException('Timed out', 'TimeoutError') : undefined,
        ),
      20,
    )
  })
  const duplicate = nock(endpoint).post(path).reply(200, created)
  const [error] = await tryCatch(
    client.createDocumentShare({ ...version, signal: controller.signal }),
  )
  expect(error).toBeInstanceOf(RequestError)
  if (mode === 'timeout') expect(error).toBeInstanceOf(TimeoutError)
  else expect(error).toMatchObject({ name: 'AbortError', code: 'ERR_ABORTED' })
  expect(duplicate.isDone()).toBe(false)
})

test.each([
  ['connection reset', 'ECONNRESET'],
  ['timeout', 'ETIMEDOUT'],
  ['503', 'DOCUMENT_SHARE_UNAVAILABLE'],
  ['413', 'RATE_LIMIT_REACHED'],
])('never retries creation after %s, even with POST retries enabled', async (failure, code) => {
  const calculateDelay = vi.fn(() => 1)
  const retrying = new Transloadit({
    ...credentials,
    timeout: failure === 'timeout' ? 100 : 2000,
    gotRetry: { methods: ['POST'], limit: 1, calculateDelay },
  })
  const first = nock(endpoint).post(path)
  if (failure === 'connection reset') {
    first.replyWithError(Object.assign(new Error('Connection reset'), { code: 'ECONNRESET' }))
  } else if (failure === 'timeout') {
    first.delay(300).reply(200, created)
  } else {
    first.reply(Number(failure), { error: code, info: { retryIn: 0.01 } })
  }
  const duplicate = nock(endpoint).post(path).reply(200, created)
  const [error] = await tryCatch(retrying.createDocumentShare(version))
  expect(error).toMatchObject({ code })
  expect(calculateDelay).not.toHaveBeenCalled()
  expect(duplicate.isDone()).toBe(false)
})

test('does not forward the creation form on a redirect', async () => {
  nock(endpoint).post(path).reply(307, created, { Location: '/another-route' })
  const duplicate = nock(endpoint).post('/another-route').reply(200, created)
  await expect(client.createDocumentShare(version)).rejects.toBeInstanceOf(
    InconsistentResponseError,
  )
  expect(duplicate.isDone()).toBe(false)
})

test.each([
  [303, true],
  [307, false],
])('never accepts a redirect as revocation (HTTP %i)', async (status, followRedirects) => {
  const sdk = new Transloadit({ ...credentials, followRedirects })
  nock(endpoint).delete(path).reply(status, revoked, { Location: '/another-route' })
  const redirected = nock(endpoint).get('/another-route').reply(200, revoked)
  await expect(sdk.revokeDocumentShare(target)).rejects.toBeInstanceOf(InconsistentResponseError)
  expect(redirected.isDone()).toBe(false)
})

test('honors an aborted signal for creation and revocation', async () => {
  const signal = AbortSignal.abort()
  const requests = nock(endpoint).post(path).reply(200, created).delete(path).reply(200, revoked)
  await expect(client.createDocumentShare({ ...version, signal })).rejects.toMatchObject({
    name: 'AbortError',
  })
  await expect(client.revokeDocumentShare({ ...target, signal })).rejects.toMatchObject({
    name: 'AbortError',
  })
  expect(requests.pendingMocks()).toHaveLength(2)
})

test.each([
  ['AbortError', 'ERR_ABORTED'],
  ['TimeoutError', 'ETIMEDOUT'],
  ['ReadError', 'ECONNRESET'],
  ['RequestError', 'HPE_INVALID_HEADER_TOKEN'],
])('preserves %s without retaining headers or partial response bytes', async (name, code) => {
  // Nock buffers responses. A loopback stub can stop after sending sensitive headers and bytes.
  nock.restore()
  const controller = new AbortController()
  const server = createServer((request, response) => {
    request.resume()
    if (name === 'RequestError') {
      request.socket.end(`HTTP/1.1 200 OK\r\nLocation: ${url}\r\nInvalid Header: value\r\n\r\n`)
      return
    }
    response.writeHead(200, { 'Content-Type': 'application/json', Location: url })
    response.write(`{"url":"${url}`)
    if (name === 'AbortError') setTimeout(() => controller.abort(), 50)
    if (name === 'ReadError') setTimeout(() => response.destroy(), 50)
  })
  onTestFinished(async () => {
    const closed = once(server, 'close')
    server.close()
    server.closeAllConnections()
    await closed
    nock.activate()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Expected a local port')
  const sdk = new Transloadit({
    ...credentials,
    extraHeaders: { 'X-Private': 'configured-secret' },
    endpoint: `http://127.0.0.1:${address.port}`,
    timeout: name === 'TimeoutError' ? 250 : 3000,
  })
  const [error] = await tryCatch(sdk.createDocumentShare({ ...version, signal: controller.signal }))
  expect(error).toBeInstanceOf(RequestError)
  if (name === 'TimeoutError') expect(error).toBeInstanceOf(TimeoutError)
  expect(error).toMatchObject({ name, code })
  expect(error?.cause).toBeUndefined()
  const details = inspect(error, { depth: null, showHidden: true })
  expect(details).not.toContain(token)
  expect(details).not.toContain('configured-secret')
})

test('keeps bearer URLs and tokens out of logs, errors and HTTP metadata', async () => {
  const previous = debug.disable()
  debug.enable('transloadit*')
  const log = vi.spyOn(debug, 'log').mockImplementation(() => {})
  try {
    const failure = { error: 'DOCUMENT_SHARE_UNAVAILABLE', message: url, reason: token, url }
    nock(endpoint)
      .post(path)
      .reply(200, created)
      .post(path)
      .reply(200, { ...created, rendition: url })
      .post(path)
      .reply(200, `${url} is not JSON`)
      .post(path)
      .reply(200, failure)
      .post(path)
      .reply(503, failure, { Location: url })
      .delete(path)
      .reply(404, { error: url, message: token })
    await expect(client.createDocumentShare(version)).resolves.toEqual(created)
    const [invalid] = await tryCatch(client.createDocumentShare(version))
    const [malformed] = await tryCatch(client.createDocumentShare(version))
    const [okError] = await tryCatch(client.createDocumentShare(version))
    const [serverError] = await tryCatch(client.createDocumentShare(version))
    const [revokeError] = await tryCatch(client.revokeDocumentShare(target))
    expect(invalid).toBeInstanceOf(InconsistentResponseError)
    expect(malformed).toBeInstanceOf(InconsistentResponseError)
    expect(okError).toBeInstanceOf(ApiError)
    expect(serverError).toBeInstanceOf(ApiError)
    expect(revokeError).toBeInstanceOf(ApiError)
    expect(log).toHaveBeenCalled()
    const diagnostics = inspect(
      [log.mock.calls, invalid, malformed, okError, serverError, revokeError],
      { depth: null },
    )
    expect(diagnostics).not.toContain(url)
    expect(diagnostics).not.toContain(token)
    expect(inspect(serverError, { depth: null, showHidden: true })).not.toContain(token)
    expect(serverError?.cause).toBeUndefined()
    expect(revokeError?.cause).toBeUndefined()
  } finally {
    debug.enable(previous)
  }
})
