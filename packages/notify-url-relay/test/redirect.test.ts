import { createServer } from 'node:http'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { TransloaditNotifyUrlProxy } from '../src/index.ts'
import { closeServer, json, listen, startRelay, waitFor } from './helpers.ts'

describe('redirects of outgoing calls', () => {
  let port: number
  let redirectedPath: string
  let requests: string[]
  let messages: string[]
  let relay: TransloaditNotifyUrlProxy
  let createAssembly: () => Promise<void>

  const server = createServer((request, response) => {
    const path = request.url?.replace(/\?.*$/, '') ?? ''
    requests.push(path)
    if (path === redirectedPath) {
      response.writeHead(307, { location: `http://127.0.0.1:${port}/moved?value=abc` })
      response.end()
    } else if (path === '/assemblies') {
      json(response, 200, { assembly_url: `http://127.0.0.1:${port}/assembly/1?value=abc` })
    } else {
      json(response, 200, { ok: 'ASSEMBLY_COMPLETED' })
    }
  })

  beforeEach(async () => {
    requests = []
    messages = []
    port = await listen(server)
    relay = new TransloaditNotifyUrlProxy('secret', `http://127.0.0.1:${port}/notify?value=abc`, {
      logLevel: 0,
      onLog: ({ level, message }) => {
        if (level === 'warn' || level === 'err' || level === 'notice') {
          messages.push(message)
        }
      },
    })
    const relayPort = await startRelay(relay, {
      target: `http://127.0.0.1:${port}`,
      pollIntervalMs: 5,
      maxPollAttempts: 2,
      notifyIntervalMs: 5,
      notifyMaxAttempts: 2,
    })
    messages = []
    redirectedPath = ''
    createAssembly = async () => {
      await fetch(`http://127.0.0.1:${relayPort}/assemblies`, { method: 'POST' })
      await waitFor(
        () => messages.some((message) => /^(No attempts left|Notify payload sent)/.test(message)),
        2_000,
      )
    }
  })

  afterEach(async () => {
    relay.close()
    await closeServer(server)
  })

  it('retries a redirected Assembly status request without following it', async () => {
    redirectedPath = '/assembly/1'
    await createAssembly()

    expect(requests).toEqual(['/assemblies', '/assembly/1', '/assembly/1'])
    const error = 'Assembly poll returned HTTP 307. Redirects are not followed.'
    expect(messages).toEqual([
      `Attempt 1/2 failed for http://127.0.0.1:${port}/assembly/1: ${error}`,
      `No attempts left for http://127.0.0.1:${port}/assembly/1: ${error}`,
    ])
  })

  it('retries a redirected notification without following it', async () => {
    redirectedPath = '/notify'
    await createAssembly()

    expect(requests).toEqual(['/assemblies', '/assembly/1', '/notify', '/notify'])
    const error = 'Notify URL returned HTTP 307. Redirects are not followed.'
    expect(messages).toEqual([
      `Notify retry 1/2 failed: ${error}`,
      `No attempts left for http://127.0.0.1:${port}/assembly/1: ${error}`,
    ])
  })
})
