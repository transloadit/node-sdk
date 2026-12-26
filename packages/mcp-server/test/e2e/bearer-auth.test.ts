import type { Client } from '@modelcontextprotocol/sdk/client'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { fetchBearerToken } from './bearer-token.ts'
import { createHttpClient, startHttpServer } from './http-server.ts'
import { parseToolPayload } from './mcp-client.ts'

const shouldRun = !!process.env.TRANSLOADIT_KEY?.trim() && !!process.env.TRANSLOADIT_SECRET?.trim()
const maybeDescribe = shouldRun ? describe : describe.skip

maybeDescribe('mcp-server bearer auth (http)', { timeout: 60000 }, () => {
  let client: Client
  let closeServer: (() => Promise<void>) | undefined

  beforeAll(async () => {
    const authKey = process.env.TRANSLOADIT_KEY
    const authSecret = process.env.TRANSLOADIT_SECRET
    if (authKey == null || authSecret == null) {
      throw new Error('TRANSLOADIT_KEY and TRANSLOADIT_SECRET must be set.')
    }
    const { url, close } = await startHttpServer({ authKey, authSecret })
    closeServer = close
    const token = await fetchBearerToken({ authKey, authSecret })
    const clientInfo = await createHttpClient(url, {
      Authorization: `Bearer ${token}`,
    })
    client = clientInfo.client
  })

  afterAll(async () => {
    await client?.close()
    await closeServer?.()
  })

  it('creates an assembly using a bearer token', async () => {
    const pixelPng =
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGNgYAAAAAMAASsJTYQAAAAASUVORK5CYII='

    const result = await client.callTool({
      name: 'transloadit_create_assembly',
      arguments: {
        instructions: {
          steps: {
            ':original': {
              robot: '/upload/handle',
            },
            resized: {
              robot: '/image/resize',
              use: ':original',
              width: 1,
              height: 1,
              result: true,
            },
          },
        },
        files: [
          {
            kind: 'base64',
            field: 'file',
            filename: 'pixel.png',
            base64: pixelPng,
          },
        ],
        wait_for_completion: true,
      },
    })

    const payload = parseToolPayload(result)
    expect(payload.status).toBe('ok')
  })
})
