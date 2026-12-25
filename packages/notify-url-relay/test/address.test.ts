import type { ProxySettings } from '../src/index.ts'

import { once } from 'node:events'
import { createServer, Server } from 'node:http'
import { connect } from 'node:net'
import { text } from 'node:stream/consumers'

import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest'

import { TransloaditNotifyUrlProxy } from '../src/index.ts'
import { closeServer, listen, startRelay } from './helpers.ts'

async function sendRaw(port: number, requestUrl: string, host = 'localhost'): Promise<string> {
  const socket = connect(port, '127.0.0.1')
  await once(socket, 'connect')
  socket.write(`GET ${requestUrl} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`)
  return await text(socket)
}

describe('request address', () => {
  let targetUrls: (string | undefined)[]
  let otherHits: number
  let otherPort: number
  let targetPort: number
  let relayPort: number
  let relay: TransloaditNotifyUrlProxy

  const targetServer = createServer((request, response) => {
    targetUrls.push(request.url)
    if (request.url === '/redirect') {
      response.writeHead(307, { location: `http://127.0.0.1:${otherPort}/x` })
    }
    response.end('target')
  })
  const otherServer = createServer((_, response) => {
    otherHits += 1
    response.end('other')
  })

  beforeEach(async () => {
    targetUrls = []
    otherHits = 0
    targetPort = await listen(targetServer)
    otherPort = await listen(otherServer)
    relay = new TransloaditNotifyUrlProxy('secret', undefined, { logLevel: 0 })
    relayPort = await startRelay(relay, { target: `http://127.0.0.1:${targetPort}` })
  })

  afterEach(async () => {
    relay.close()
    await closeServer(targetServer)
    await closeServer(otherServer)
  })

  it.each([
    ['double slash', '//HOST/x'],
    ['double slash and parent segment', '//../x'],
    ['slash, backslash and parent segment', '/\\../x'],
    ['slash, dot segment and double slash', '/.//HOST/x'],
    ['slash and backslash', '/\\HOST/x'],
    ['two slashes and backslash', '//\\HOST/x'],
    ['slash, tab and slash', '/\t/HOST/x'],
    ['slash, tab and backslash', '/\t\\HOST/x'],
    ['user info', '/\\user@HOST/x'],
    ['invalid port', '//127.0.0.1:99999/x'],
    ['absolute form', 'http://HOST/x'],
    ['absolute form in upper case', 'HTTP://HOST/x'],
    ['absolute form with another scheme', 'ftp://HOST/x'],
    ['asterisk form', '*'],
  ])('answers 400 without forwarding: %s', async (_name, requestUrl) => {
    const response = await sendRaw(relayPort, requestUrl.replace('HOST', `127.0.0.1:${otherPort}`))

    expect(response).toMatch(/^HTTP\/1\.1 400 /)
    expect(otherHits).toBe(0)
    expect(targetUrls).toEqual([])
  })

  it.each([
    ['newline', '/\n/HOST/x'],
    ['carriage return and newline', '/\r\n/HOST/x'],
  ])('never reaches another host: %s', async (_name, requestUrl) => {
    await sendRaw(relayPort, requestUrl.replace('HOST', `127.0.0.1:${otherPort}`))

    expect(otherHits).toBe(0)
  })

  it('answers and logs a fixed message for a refused request URL', async () => {
    const messages: string[] = []
    const loggingRelay = new TransloaditNotifyUrlProxy('secret', undefined, {
      logLevel: 0,
      onLog: (event) => messages.push(event.message),
    })
    const port = await startRelay(loggingRelay, { target: `http://127.0.0.1:${targetPort}` })
    try {
      const response = await sendRaw(port, '//example.com/x?value=abc')

      expect(response).toContain('x-notify-proxy-error-code: FORWARD_INVALID_REQUEST_URL')
      expect(response).toContain('Request URL must be a path that starts with a single slash.')
      expect(response).not.toContain('example.com')
      expect(messages.at(-1)).toBe(
        'Forward request failed with FORWARD_INVALID_REQUEST_URL: Request URL must be a path that starts with a single slash.',
      )
    } finally {
      loggingRelay.close()
    }
  })

  it.each([
    ['/assemblies/1?a=1&b=//example.com/', '/assemblies/1?a=1&b=//example.com/'],
    ['/a//b', '/a//b'],
    ['/@example.com/x', '/@example.com/x'],
    ['/:80/x', '/:80/x'],
    ['/http://example.com/x', '/http://example.com/x'],
    ['/%2F%2Fexample.com/%5Cx', '/%2F%2Fexample.com/%5Cx'],
  ])('forwards %s to the target', async (requestUrl, expected) => {
    const response = await sendRaw(relayPort, requestUrl)

    expect(response).toMatch(/^HTTP\/1\.1 200 /)
    expect(targetUrls).toEqual([expected])
  })

  it('ignores the Host header when choosing the target', async () => {
    await sendRaw(relayPort, '/x', `127.0.0.1:${otherPort}`)

    expect(targetUrls).toEqual(['/x'])
    expect(otherHits).toBe(0)
  })

  it('passes a redirect to another host without following it', async () => {
    const response = await sendRaw(relayPort, '/redirect')

    expect(response).toMatch(/^HTTP\/1\.1 307 /)
    expect(response).toContain(`location: http://127.0.0.1:${otherPort}/x`)
    expect(otherHits).toBe(0)
  })
})

describe('listen address', () => {
  async function getListenAddress(settings: Partial<ProxySettings>): Promise<string> {
    const listenSpy = vi.spyOn(Server.prototype, 'listen')
    const relay = new TransloaditNotifyUrlProxy('secret', undefined, { logLevel: 0 })
    try {
      await startRelay(relay, settings)
      const server = listenSpy.mock.contexts[0]
      if (!(server instanceof Server)) {
        throw new Error('Could not find the relay server')
      }
      const address = server.address()
      if (address === null || typeof address === 'string') {
        throw new Error('Could not resolve server address')
      }
      return address.address
    } finally {
      relay.close()
      listenSpy.mockRestore()
    }
  }

  it.each([
    ['no host', {}],
    ['an undefined host', { host: undefined }],
    ['an empty host', { host: '' }],
    ['a blank host', { host: ' ' }],
    ['spaces around the host', { host: ' 127.0.0.1 ' }],
  ])('uses 127.0.0.1 with %s', async (_name, settings) => {
    expect(await getListenAddress(settings)).toBe('127.0.0.1')
  })

  it('uses the configured host', async () => {
    expect(await getListenAddress({ host: '0.0.0.0' })).toBe('0.0.0.0')
  })

  it.each(['::1', '[::1]', ' [::1] '])('listens on ::1 with host "%s"', async (host) => {
    expect(await getListenAddress({ host })).toBe('::1')
  })

  it.each(['127.0.0.1 ::1', '[]', '[ ]', '[::1'])('refuses host "%s"', (host) => {
    const relay = new TransloaditNotifyUrlProxy('secret', undefined, { logLevel: 0 })
    try {
      expect(() => relay.run({ host, port: 0 })).toThrow('Invalid host')
    } finally {
      relay.close()
    }
  })

  it('has an optional host in the settings type', () => {
    expectTypeOf<Omit<ProxySettings, 'host'>>().toExtend<ProxySettings>()
  })

  it('rejects all waiters when close() interrupts the start', async () => {
    const relay = new TransloaditNotifyUrlProxy('secret', undefined, { logLevel: 0 })
    relay.run({ port: 0 })
    const waiters = Promise.allSettled([relay.waitForListenPort(), relay.waitForListenPort()])
    relay.close()

    const results = await waiters
    expect(results).toMatchObject([
      {
        status: 'rejected',
        reason: { message: 'Proxy server was closed before it was listening.' },
      },
      {
        status: 'rejected',
        reason: { message: 'Proxy server was closed before it was listening.' },
      },
    ])
  }, 2_000)

  it('rejects waiters of the first start when run() is called again', async () => {
    const relay = new TransloaditNotifyUrlProxy('secret', undefined, { logLevel: 0 })
    try {
      relay.run({ port: 0 })
      const firstStart = expect(relay.waitForListenPort()).rejects.toThrow(
        'Proxy server was closed before it was listening.',
      )
      relay.run({ port: 0 })

      await firstStart
      expect(await relay.waitForListenPort()).toBeGreaterThan(0)
    } finally {
      relay.close()
    }
  }, 2_000)

  it('accepts clients that use localhost', async () => {
    const relay = new TransloaditNotifyUrlProxy('secret', undefined, { logLevel: 0 })
    const port = await startRelay(relay)
    try {
      // The relay itself answers this path, so a response shows that the connection works.
      const response = await fetch(`http://localhost:${port}//x`)
      expect(response.status).toBe(400)
    } finally {
      relay.close()
    }
  })
})
