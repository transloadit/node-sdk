import type { IncomingMessage, Server, ServerResponse } from 'node:http'

import { once } from 'node:events'
import { createServer } from 'node:http'
import { text } from 'node:stream/consumers'
import { format, inspect } from 'node:util'

import debug from 'debug'
import { Options } from 'got'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import { trimRequestError } from '../../src/requestErrors.ts'
import {
  ApiError,
  HTTPError,
  ParseError,
  RequestError,
  TimeoutError,
  Transloadit,
} from '../../src/Transloadit.ts'

const authSecret = 'c0ffee00c0ffee00c0ffee00c0ffee00c0ffee00'
const authToken = 'token-0123456789abcdef'
const relayValue = 'relay-0123456789abcdef'
const id = '0123456789abcdef0123456789abcdef'

const apiErrorBody = {
  error: 'INVALID_FORM_DATA',
  message: 'The form contained bad data.',
  reason: 'Bad value',
  assembly_id: id,
  assembly_ssl_url: `https://api2.transloadit.com/assemblies/${id}`,
}

type Respond = (req: IncomingMessage, res: ServerResponse, body: string) => void

const sendApiError: Respond = (_req, res) => {
  res.writeHead(400, { 'Content-Type': 'application/json', 'X-Request': '7' })
  res.end(JSON.stringify(apiErrorBody))
}

/** Everything that logging tools can read from an error or a client. */
function dump(value: unknown): string {
  const shown = [
    String(value),
    inspect(value),
    inspect(value, { depth: Number.POSITIVE_INFINITY, maxStringLength: null, showHidden: true }),
    JSON.stringify(value),
  ]
  if (value instanceof Error) shown.push(value.stack ?? '', value.message, dump(value.cause))
  if (value instanceof RequestError) shown.push(dump(value.response), dump(value.request))
  return shown.join('\n')
}

describe('Request errors', () => {
  let server: Server
  let endpoint: string
  let respond: Respond
  let signatures: string[]

  beforeAll(async () => {
    server = createServer(async (req, res) => {
      const body = await text(req)
      signatures.push(
        ...[...`${req.url}\n${body}`.matchAll(/sha384:([0-9a-f]{96})/g)].flatMap(
          ([, digest]) => digest ?? [],
        ),
      )
      respond(req, res, body)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (address === null || typeof address === 'string') throw new Error('Expected a TCP address')
    endpoint = `http://127.0.0.1:${address.port}`
  })

  beforeEach(() => {
    signatures = []
  })

  afterEach(() => {
    debug.disable()
    vi.restoreAllMocks()
  })

  afterAll(() => {
    server.close()
    server.closeAllConnections()
  })

  const clients = {
    key: () => new Transloadit({ authKey: 'key', authSecret, endpoint, timeout: 300 }),
    token: () =>
      new Transloadit({
        authToken,
        endpoint,
        extraHeaders: { 'X-Relay': relayValue },
        timeout: 300,
      }),
  }

  const calls = {
    GET: (client: Transloadit) => client.getAssembly(id),
    POST: (client: Transloadit) => client.createAssembly({ assemblyId: id, timeout: 300 }),
    DELETE: (client: Transloadit) => client.deleteTemplate('a'),
  }

  const answers: Record<string, Respond> = {
    'an API error': sendApiError,
    'an HTML page': (_req, res) => res.end('<html></html>'),
    'an error page that repeats the request': (req, res, body) => {
      res.writeHead(400, { 'X-Request': `${req.url}` })
      res.end(
        `${req.url} ${encodeURIComponent(req.url ?? '')} ${req.headers.authorization} ${body}`,
      )
    },
    'JSON that repeats the request': (req, res, body) => {
      res.writeHead(400).end(
        JSON.stringify({
          error: 'BAD',
          message: `${req.url} ${body}`,
          info: { headers: [req.headers.authorization] },
        }),
      )
    },
    'a closed connection': (req) => req.socket.destroy(),
    'no answer': () => {},
    'a redirect to another host': (req, res) =>
      res.writeHead(303, { Location: `http://localhost:1${req.url}` }).end(),
    'an endless redirect': (req, res) =>
      res.writeHead(303, { Location: `${endpoint}${req.url}` }).end(),
  }

  for (const [auth, createClient] of Object.entries(clients)) {
    for (const [method, call] of Object.entries(calls)) {
      it.each(
        Object.entries(answers),
      )(`describe a ${method} with a ${auth} client without its credentials after %s`, async (name, answer) => {
        respond = answer
        const error: unknown = await call(createClient()).then(
          () => undefined,
          (reason: unknown) => reason,
        )
        expect(error).toBeInstanceOf(Error)
        if (auth === 'key') expect(signatures).not.toHaveLength(0)

        const shown = dump(error)
        for (const value of [authSecret, authToken, ...signatures]) {
          expect(shown.includes(value)).toBe(false)
        }
        // The body of an answer stays as it is, apart from the values above.
        if (!name.includes('repeats')) expect(shown).not.toMatch(/[?&](signature|params)=/)
      })
    }
  }

  it.each<[string, Respond]>([
    ['an API error', sendApiError],
    [
      'an answer that repeats them',
      (req, res) => {
        const value = String(req.headers['x-relay'])
        res.writeHead(400, { 'X-Request': value }).end(JSON.stringify({ message: value }))
      },
    ],
  ])('leave out extraHeaders after %s', async (_name, answer) => {
    respond = answer
    const error: unknown = await calls.GET(clients.token()).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(ApiError)
    expect(dump(error)).not.toContain(relayValue)
  })

  it('keep Assembly fields and error codes that an extra header repeats', async () => {
    respond = (_req, res) => {
      res.writeHead(400, { 'X-Request': id }).end(JSON.stringify(apiErrorBody))
    }
    const client = new Transloadit({
      authToken,
      endpoint,
      extraHeaders: { 'X-Code': 'FORM_DATA', 'X-Request-ID': id },
    })
    const error: unknown = await calls.GET(client).catch((reason: unknown) => reason)
    expect(error).toMatchObject({
      assemblyId: id,
      assemblySslUrl: apiErrorBody.assembly_ssl_url,
      cause: { response: { body: apiErrorBody } },
      code: 'INVALID_FORM_DATA',
    })
  })

  it('leave out a value that starts with a shorter one', async () => {
    const longer = `${authToken}-longer-header`
    respond = (_req, res) => {
      res.writeHead(400).end(JSON.stringify({ error: 'BAD', message: longer }))
    }
    const client = new Transloadit({ authToken, endpoint, extraHeaders: { 'X-Relay': longer } })
    const error: unknown = await calls.GET(client).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(ApiError)
    expect(dump(error)).not.toContain('longer-header')
  })

  it('do not change when a rate limit is retried', async () => {
    let requests = 0
    respond = (req, res, body) => {
      requests += 1
      if (requests > 1) return sendApiError(req, res, body)
      res
        .writeHead(413)
        .end(JSON.stringify({ error: 'RATE_LIMIT_REACHED', info: { retryIn: 0.01 } }))
    }
    const client = new Transloadit({ authToken: 'RATE_LIMIT', endpoint })
    await expect(calls.GET(client)).rejects.toMatchObject({ code: 'INVALID_FORM_DATA' })
    expect(requests).toBe(2)
  })

  it('leave out the repeated query but keep other URLs', async () => {
    const other = 'https://example.com/?params=1'
    respond = (req, res) => {
      res.statusMessage = `Bad ${req.url}`
      res.writeHead(400).end(JSON.stringify({ error: 'BAD', message: `${req.url} ${other}` }))
    }
    const error: unknown = await calls.GET(clients.key()).catch((reason: unknown) => reason)
    if (!(error instanceof ApiError)) throw new Error('Expected an ApiError')
    expect(error.rawMessage).toBe(`/assemblies/${id} ${other}`)
    expect(error.cause?.response).toMatchObject({ statusMessage: `Bad /assemblies/${id}` })
    expect(dump(error)).not.toContain('%22auth%22')
    expect(String(error.cause?.response?.rawBody)).not.toContain('%22auth%22')
  })

  it('can have causes that refer to each other', () => {
    const cause = new Error('Failed with token-1')
    cause.cause = cause
    const error = new RequestError(cause.message, cause, new Options({ url: 'http://localhost' }))
    trimRequestError(error, { headers: {}, values: ['token-1'] })
    expect([error.message, cause.message]).toEqual([
      'Failed with [removed]',
      'Failed with [removed]',
    ])
  })

  it('name the request without its query', async () => {
    respond = sendApiError
    const error: unknown = await calls.POST(clients.key()).catch((reason: unknown) => reason)
    if (!(error instanceof ApiError)) throw new Error('Expected an ApiError')
    expect(error.cause?.message).toMatch(new RegExp(`POST ${endpoint}/assemblies/${id}$`))
    expect(dump(error)).not.toContain('redirect=false')
  })

  it.each(['foo://host', 'ftp://host'])('keep the failure for the endpoint %s', async (url) => {
    const client = new Transloadit({ authKey: 'key', authSecret, endpoint: url })
    const error: unknown = await client.getAssembly(id).catch((reason: unknown) => reason)
    expect(error).toBeInstanceOf(RequestError)
    expect(error).toMatchObject({ code: 'ERR_UNSUPPORTED_PROTOCOL' })
    expect(dump(error)).not.toContain('signature=')
  })

  it('keep their text when the token is empty', async () => {
    respond = sendApiError
    const client = clients.key()
    Object.assign(client, { _authToken: '' })
    await expect(calls.GET(client)).rejects.toThrow(apiErrorBody.message)
    const error: unknown = await calls.GET(client).catch((reason: unknown) => reason)
    expect(dump(error)).not.toContain('[removed]')
  })

  it('keep the fields that describe the failure', async () => {
    respond = sendApiError
    const error: unknown = await calls.GET(clients.key()).catch((reason: unknown) => reason)
    if (!(error instanceof ApiError)) throw new Error('Expected an ApiError')
    expect(error).toMatchObject({
      assemblyId: id,
      assemblySslUrl: apiErrorBody.assembly_ssl_url,
      code: 'INVALID_FORM_DATA',
      rawMessage: apiErrorBody.message,
      reason: 'Bad value',
    })
    const { cause } = error
    if (!(cause instanceof HTTPError)) throw new Error('Expected an HTTPError')
    const url = `${endpoint}/assemblies/${id}`
    expect(cause.code).toBe('ERR_NON_2XX_3XX_RESPONSE')
    expect(cause.message).toContain(`GET ${url}`)
    expect(cause.options.method).toBe('GET')
    expect(cause.options.url).toEqual(new URL(url))
    expect(cause.options.timeout.request).toBe(300)
    expect(cause.options.headers['transloadit-client']).toMatch(/^node-sdk:/)
    expect(cause.response).toMatchObject({
      body: apiErrorBody,
      headers: { 'x-request': '7' },
      rawBody: Buffer.from(JSON.stringify(apiErrorBody)),
      requestUrl: new URL(url),
      statusCode: 400,
      statusMessage: 'Bad Request',
      url,
    })
  })

  it('are preceded by a debug log of the URL without its query', async () => {
    respond = sendApiError
    const write = vi.spyOn(debug, 'log').mockImplementation(() => {})
    debug.enable('transloadit')
    await calls.GET(clients.key()).catch(() => {})
    await calls.POST(clients.key()).catch(() => {})
    const lines = write.mock.calls.map((args) => format(...args))
    expect(lines).toEqual([
      expect.stringMatching(new RegExp(`Sending request get ${endpoint}/assemblies/${id}$`)),
      expect.stringMatching(new RegExp(`Sending request post ${endpoint}/assemblies/${id}$`)),
    ])
  })

  it('keep their classes and codes', async () => {
    const catchError = (answer: Respond): Promise<unknown> => {
      respond = answer
      return calls.GET(clients.key()).catch((reason: unknown) => reason)
    }
    const parseError = await catchError((_req, res) => res.end('<html></html>'))
    expect(parseError).toBeInstanceOf(ParseError)
    expect(parseError).toMatchObject({ response: { body: '<html></html>', statusCode: 200 } })
    expect(await catchError(() => {})).toBeInstanceOf(TimeoutError)
    expect(await catchError((req) => req.socket.destroy())).toMatchObject({ code: 'ECONNRESET' })
  })
})
