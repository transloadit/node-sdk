import { once } from 'node:events'
import { createServer } from 'node:http'

import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'

import { createTransloaditMcpHttpHandler } from '../../src/http.ts'

const cleanInstructions = {
  steps: {
    ':original': { robot: '/upload/handle' },
    resized: { robot: '/image/resize', use: ':original', width: 100 },
    stored: { robot: '/transloadit/store', use: ['resized', ':original'] },
  },
}

const lintCall = (instructions: unknown, returnFixed = false, id = 1) => ({
  jsonrpc: '2.0',
  id,
  method: 'tools/call',
  params: {
    name: 'transloadit_lint_assembly_instructions',
    arguments: { instructions, return_fixed: returnFixed, strict: true },
  },
})

describe('hosted lint over HTTP', () => {
  const handler = createTransloaditMcpHttpHandler({
    resourceMetadataUrl: 'https://example.test/.well-known/oauth-protected-resource',
    upstreamSecret: 'test-secret',
    metricsPath: false,
  })
  const server = createServer((req, res) => void handler(req, res))
  let url: URL

  beforeAll(async () => {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    const address = server.address()
    if (!address || typeof address === 'string') throw new Error('Expected a TCP address')
    url = new URL(`http://127.0.0.1:${address.port}/mcp`)
  })

  afterAll(async () => {
    await handler.close()
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    )
  })

  const post = (body: string): Promise<Response> =>
    fetch(url, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer test-token',
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
      },
      body,
    })

  async function lint(instructions: unknown, returnFixed = false) {
    const response = await post(JSON.stringify(lintCall(instructions, returnFixed)))
    expect(response.status).toBe(200)
    return (await response.json()).result
  }

  function expectLimit(result: unknown) {
    expect(result).toMatchObject({
      isError: true,
      structuredContent: {
        status: 'error',
        linting_issues: [
          { path: 'instructions', severity: 'error', message: expect.stringMatching(/limit/i) },
        ],
      },
    })
  }

  it.each([
    cleanInstructions,
    JSON.stringify(cleanInstructions),
  ])('keeps the normal lint result', async (instructions) => {
    expect((await lint(instructions)).structuredContent).toEqual({
      status: 'ok',
      linting_issues: [],
      next_steps: ['transloadit_create_assembly'],
    })
  })

  it('preserves the ordinary syntax diagnostic captured on main', async () => {
    const instructions = '{"steps": {"input": {"robot": "/upload/handle",}}}'
    const mainResult = {
      status: 'error',
      linting_issues: [
        {
          path: 'instructions',
          message: 'Unexpected token <}> at 1:48',
          severity: 'error',
          hint: "The _Assembly Instructions_ are written using JSON syntax, but the input above is not in a valid notation. Please consult the error on the editor's left hand side for more details.",
        },
      ],
    }
    expect(await lint(instructions)).toEqual({
      content: [{ type: 'text', text: JSON.stringify(mainResult) }],
      structuredContent: mainResult,
    })
  })

  it('reports a syntax diagnostic for an unescaped newline in JSON text', async () => {
    const instructions = JSON.stringify({
      ...cleanInstructions,
      fields: { title: 'first\nsecond' },
    }).replace('first\\nsecond', 'first\nsecond')
    const result = await lint(instructions)
    expect(result.isError).toBeUndefined()
    expect(result.structuredContent).toMatchObject({
      status: 'error',
      linting_issues: [
        { path: 'instructions', severity: 'error', hint: expect.stringContaining('JSON syntax') },
      ],
    })
    expect(result.structuredContent.next_steps).toBeUndefined()
  })

  it('preserves Step names in a steps-only object when returning fixes', async () => {
    const instructions = {
      ':original': { robot: '/upload/handle' },
      ['__proto__']: { robot: '/transloadit/store', use: ':original' },
    }
    const { structuredContent } = await lint(instructions, true)
    expect(structuredContent).toEqual({
      status: 'ok',
      linting_issues: [],
      normalized_instructions: instructions,
      next_steps: ['transloadit_create_assembly'],
    })
  })

  it('normalizes CRLF Steps without changing the lint result', async () => {
    const instructions = JSON.stringify(cleanInstructions.steps, null, 2).replaceAll('\n', '\r\n')
    expect((await lint(instructions, true)).structuredContent).toEqual({
      status: 'ok',
      linting_issues: [],
      normalized_instructions: cleanInstructions.steps,
      next_steps: ['transloadit_create_assembly'],
    })
  })

  it.each(['object', 'text'])('returns a limit response for deeply nested %s', async (format) => {
    let nested: unknown = 'example'
    for (let level = 0; level < 33; level += 1) nested = [nested]
    const instructions = { ...cleanInstructions, fields: { nested } }
    expectLimit(await lint(format === 'text' ? JSON.stringify(instructions) : instructions))
  })

  it('limits the number of Steps in full and steps-only Instructions', async () => {
    const steps = Object.fromEntries(
      Array.from({ length: 161 }, (_, index) => [`step_${index}`, {}]),
    )
    expectLimit(await lint({ steps }))
    expectLimit(await lint(JSON.stringify(steps)))
  })

  it('limits structural work in Instructions within the byte limit', async () => {
    const steps = Object.fromEntries(
      Array.from({ length: 150 }, (_, index) => [`step_${index}`, {}]),
    )
    expectLimit(await lint({ steps, fields: { numbers: Array(5000).fill(0) } }))
  })

  it('returns a lint limit response for a 1 MiB request within the HTTP body limit', async () => {
    const bodyFor = (text: string) =>
      JSON.stringify(lintCall({ ...cleanInstructions, fields: { text } }))
    const body = bodyFor('x'.repeat(1024 * 1024 - Buffer.byteLength(bodyFor(''))))
    expect(Buffer.byteLength(body)).toBe(1024 * 1024)

    const response = await post(body)

    expect(response.status).toBe(200)
    expectLimit((await response.json()).result)
    expect((await lint(cleanInstructions)).structuredContent.status).toBe('ok')
  })

  it('refuses an oversized batch', async () => {
    const calls = Array.from({ length: 9 }, (_, id) => ({ jsonrpc: '2.0', method: 'ping', id }))
    const response = await post(JSON.stringify(calls))
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: { code: -32600, message: 'A hosted MCP batch can contain at most 8 messages.' },
    })
  })

  it('allows one lint call in a small batch', async () => {
    const response = await post(
      JSON.stringify([lintCall(cleanInstructions), { jsonrpc: '2.0', method: 'ping', id: 2 }]),
    )
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 1,
          result: expect.objectContaining({
            structuredContent: {
              status: 'ok',
              linting_issues: [],
              next_steps: ['transloadit_create_assembly'],
            },
          }),
        }),
        { jsonrpc: '2.0', id: 2, result: {} },
      ]),
    )
  })

  it('refuses a small batch with multiple lint calls', async () => {
    const response = await post(
      JSON.stringify([lintCall(cleanInstructions), lintCall(cleanInstructions, false, 2)]),
    )
    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: { code: -32600, message: 'Send at most one hosted lint call per MCP batch.' },
    })
  })

  it('caps the number of short diagnostics and preserves the lint verdict', async () => {
    const steps = Object.fromEntries(
      Array.from({ length: 70 }, (_, index) => [
        `step_${index}`,
        {
          robot: '/image/resize',
          use: 'missing',
          width: 100,
        },
      ]),
    )
    const { structuredContent } = await lint({ steps: { ...cleanInstructions.steps, ...steps } })
    expect(structuredContent.status).toBe('error')
    expect(structuredContent.linting_issues).toHaveLength(50)
    expect(structuredContent.linting_issues_truncated).toBe(true)
    expect(structuredContent.next_steps).toBeUndefined()
  })

  it('caps the bytes of verbose diagnostics', async () => {
    const steps = Object.fromEntries(
      Array.from({ length: 45 }, (_, index) => [`step_${index}`, { width: 100 }]),
    )
    const { structuredContent } = await lint({ steps })
    expect(structuredContent.linting_issues_truncated).toBe(true)
    expect(structuredContent.linting_issues.length).toBeLessThan(45)
    expect(Buffer.byteLength(JSON.stringify(structuredContent.linting_issues))).toBeLessThanOrEqual(
      32 * 1024,
    )
  })

  it('reports invalid reference names alongside other Step errors', async () => {
    const { structuredContent } = await lint({
      steps: {
        ...cleanInstructions.steps,
        resized: { ...cleanInstructions.steps.resized, use: [{ name: 27 }] },
        stored: { ...cleanInstructions.steps.stored, use: 'missing' },
      },
    })
    expect(structuredContent.status).toBe('error')
    expect(structuredContent.linting_issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: 'steps.resized',
          severity: 'error',
          message: expect.stringMatching(/name.*string/i),
        }),
        expect.objectContaining({ path: 'steps.stored', severity: 'error' }),
      ]),
    )
  })

  it('retains unrelated schema diagnostics for a null reference name', async () => {
    const { structuredContent } = await lint({
      steps: {
        ...cleanInstructions.steps,
        resized: { ...cleanInstructions.steps.resized, use: [{ name: null }] },
      },
      notify_url: 14,
    })
    expect(structuredContent.status).toBe('error')
    expect(structuredContent.linting_issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          severity: 'error',
          message: expect.stringContaining('notify_url'),
        }),
      ]),
    )
  })

  it('accepts a large Template with joined and chained dependencies', async () => {
    const resizeSteps = Object.fromEntries(
      Array.from({ length: 79 }, (_, index) => {
        let use: string | string[] = ':original'
        if (index === 30) use = Array.from({ length: 23 }, (_, input) => `resize_${input}`)
        if (index >= 61 && index <= 75) use = `resize_${index - 1}`
        return [`resize_${index}`, { robot: '/image/resize', use, width: 100 + index }]
      }),
    )
    const { structuredContent } = await lint({
      fields: { description: 'x'.repeat(12_000) },
      steps: {
        ':original': cleanInstructions.steps[':original'],
        ...resizeSteps,
        stored: { robot: '/transloadit/store', use: ['resize_75', ':original'] },
      },
    })
    expect(structuredContent.status).toBe('ok')
    expect(structuredContent.linting_issues).toEqual([])
  })

  it('fixes many Steps in one call while keeping the result ready to run', async () => {
    const resizeSteps = Object.fromEntries(
      Array.from({ length: 79 }, (_, index) => [
        `resize_${index}`,
        {
          robot: '/image/resize',
          width: 100 + index,
        },
      ]),
    )
    const instructions = {
      fields: { description: 'x'.repeat(10_000) },
      steps: {
        ':original': { robot: '/upload/handle' },
        ...resizeSteps,
        stored: { robot: '/transloadit/store', use: ':original' },
      },
    }

    const parse = vi.spyOn(JSON, 'parse')
    const { result, documentParses } = await lint(instructions, true)
      .then((result) => ({
        result,
        documentParses: parse.mock.calls.filter(([source]) => source.includes('"resize_78"'))
          .length,
      }))
      .finally(() => parse.mockRestore())

    expect(documentParses).toBeLessThan(12)
    expect(result.structuredContent).toEqual({
      status: 'ok',
      linting_issues: [],
      normalized_instructions: {
        ...instructions,
        steps: {
          ...instructions.steps,
          ...Object.fromEntries(
            Object.entries(resizeSteps).map(([name, step]) => [
              name,
              { ...step, use: ':original' },
            ]),
          ),
        },
      },
      next_steps: ['transloadit_create_assembly'],
    })
  })
})
