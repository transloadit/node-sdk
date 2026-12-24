import type { Client } from '@modelcontextprotocol/sdk/client'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { createMcpClient } from '../e2e/mcp-client.ts'

describe('mcp-server robots (unit)', { timeout: 20000 }, () => {
  let client: Client

  beforeAll(async () => {
    client = await createMcpClient()
    // The client only validates results against output schemas it has listed.
    await client.listTools()
  })

  afterAll(async () => {
    await client?.close()
  })

  const httpImportHelp = {
    name: '/http/import',
    summary: expect.any(String),
    required_params: expect.any(Array),
    optional_params: expect.any(Array),
    examples: expect.arrayContaining([expect.objectContaining({ snippet: expect.any(Object) })]),
  }

  it('returns full help for a single Robot even with the legacy summary option', async () => {
    const result = await client.callTool({
      name: 'transloadit_get_robot_help',
      arguments: { robot_name: '/http/import', detail_level: 'summary' },
    })

    expect(result.structuredContent).toMatchObject({ status: 'ok', robot: httpImportHelp })
  })

  it('returns full docs for multiple robots and identifies unknown names', async () => {
    const helpResult = await client.callTool({
      name: 'transloadit_get_robot_help',
      arguments: {
        robot_names: ['/http/import', '/unknown/robot', '/image/resize'],
      },
    })

    expect(helpResult.structuredContent).toMatchObject({
      status: 'ok',
      robots: [httpImportHelp, { name: '/image/resize' }],
      not_found: ['/unknown/robot'],
    })
  })

  it('returns an actionable error for a single unknown Robot', async () => {
    const result = await client.callTool({
      name: 'transloadit_get_robot_help',
      arguments: { robot_name: '/unknown/robot' },
    })

    expect(result.isError).toBe(true)
    expect(result.structuredContent).toEqual({
      status: 'error',
      errors: [
        {
          code: 'mcp_robot_not_found',
          message: 'Robot not found: /unknown/robot',
          hint: expect.stringContaining('transloadit_list_robots'),
        },
      ],
    })
  })

  it('returns an empty list and the unknown names when no Robot in a list is known', async () => {
    const result = await client.callTool({
      name: 'transloadit_get_robot_help',
      arguments: { robot_names: ['/unknown/robot', '/unknown/other'] },
    })

    expect(result.structuredContent).toEqual({
      status: 'ok',
      robots: [],
      not_found: ['/unknown/robot', '/unknown/other'],
    })
  })

  it('returns a schema-valid error when no Robot name is given', async () => {
    const result = await client.callTool({ name: 'transloadit_get_robot_help', arguments: {} })

    expect(result.isError).toBe(true)
    expect(result.structuredContent).toMatchObject({
      status: 'error',
      errors: [{ code: 'mcp_missing_args' }],
    })
  })
})
