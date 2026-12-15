import { afterEach, expect, test, vi } from 'vitest'

import server from '../packages/mcp-server/server.json' with { type: 'json' }

const appendFile = vi.hoisted(() => vi.fn())
vi.mock('node:fs/promises', () => ({ appendFile }))

function registry(response: Response): void {
  vi.stubEnv('GITHUB_OUTPUT', '/workflow-output')
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response))
}

afterEach(() => {
  vi.doUnmock('../packages/mcp-server/server.json')
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.resetModules()
  vi.resetAllMocks()
})

test('the MCP postpublish hook reports a successful npm publish to Changesets', async () => {
  vi.stubEnv('GITHUB_OUTPUT', '/workflow-output')
  vi.stubEnv('npm_command', 'publish')
  vi.stubEnv('npm_config_dry_run', undefined)
  await import('./record-mcp-publish.ts')
  expect(appendFile).toHaveBeenCalledWith('/workflow-output', 'mcp_published=true\n')
})

test.each([
  { command: 'publish', dryRun: 'true' },
  { command: 'run-script', dryRun: undefined },
])('npm $command with dry-run=$dryRun cannot signal a release', async ({ command, dryRun }) => {
  vi.stubEnv('GITHUB_OUTPUT', '/workflow-output')
  vi.stubEnv('npm_command', command)
  vi.stubEnv('npm_config_dry_run', dryRun)
  await import('./record-mcp-publish.ts')
  expect(appendFile).not.toHaveBeenCalled()
})

test.each([
  ['server version', { version: 'another-version' }],
  ['npm version', { packages: [{ ...server.packages[0], version: 'another-version' }] }],
  ['npm identifier', { packages: [{ ...server.packages[0], identifier: '@transloadit/node' }] }],
])('a stale %s blocks publication before the registry lookup', async (_, patch) => {
  vi.doMock('../packages/mcp-server/server.json', () => ({ default: { ...server, ...patch } }))
  registry(new Response(null, { status: 404 }))
  await expect(import('./check-mcp-registry.ts')).rejects.toThrow('disagree')
  expect(fetch).not.toHaveBeenCalled()
  expect(appendFile).not.toHaveBeenCalled()
})

test('a missing version allows publication of the exact server.json version', async () => {
  registry(new Response(null, { status: 404 }))
  await import('./check-mcp-registry.ts')
  expect(fetch).toHaveBeenCalledWith(
    `https://registry.modelcontextprotocol.io/v0.1/servers/io.github.transloadit%2Fmcp-server/versions/${server.version}`,
    expect.anything(),
  )
  expect(appendFile).toHaveBeenCalledWith('/workflow-output', 'publish=true\n')
})

test('an existing version skips publication even if it is no longer the latest', async () => {
  registry(
    Response.json({
      server,
      _meta: { 'io.modelcontextprotocol.registry/official': { isLatest: false } },
    }),
  )
  await import('./check-mcp-registry.ts')
  expect(appendFile).toHaveBeenCalledWith('/workflow-output', 'publish=false\n')
})

test.each([403, 429, 503])('HTTP %i stops the release without publishing', async (status) => {
  registry(new Response(null, { status }))
  await expect(import('./check-mcp-registry.ts')).rejects.toThrow(`HTTP ${status}`)
  expect(appendFile).not.toHaveBeenCalled()
})

test('a response for another version cannot silently skip publication', async () => {
  registry(Response.json({ server: { ...server, version: 'another-version' } }))
  await expect(import('./check-mcp-registry.ts')).rejects.toThrow(
    'Unexpected MCP Registry response',
  )
  expect(appendFile).not.toHaveBeenCalled()
})
