import { partialDeepStrictEqual } from 'node:assert/strict'
import { appendFile } from 'node:fs/promises'

import packageJson from '../packages/mcp-server/package.json' with { type: 'json' }
import server from '../packages/mcp-server/server.json' with { type: 'json' }

async function main(): Promise<void> {
  const output = process.env.GITHUB_OUTPUT
  if (!output) throw new Error('Run this script in the release workflow')

  const { name, version } = server
  const npmPackage = server.packages.find(
    (entry) => entry.registryType === 'npm' && entry.identifier === packageJson.name,
  )
  if (
    name !== packageJson.mcpName ||
    version !== packageJson.version ||
    npmPackage?.version !== version
  ) {
    throw new Error('MCP server.json and package.json disagree on the server name or version')
  }

  // An older version can already exist even when a newer one is listed as latest.
  const registry = 'https://registry.modelcontextprotocol.io/v0.1/servers'
  const url = `${registry}/${encodeURIComponent(name)}/versions/${encodeURIComponent(version)}`
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(30_000) })
  if (response.status === 404) {
    await appendFile(output, 'publish=true\n')
    return
  }
  if (!response.ok) {
    throw new Error(
      `MCP Registry lookup for ${name}@${version} failed with HTTP ${response.status}`,
    )
  }

  partialDeepStrictEqual(
    await response.json(),
    { server: { name, version } },
    new Error(`Unexpected MCP Registry response for ${name}@${version}`),
  )
  console.log(`${name}@${version} is already in the MCP Registry, skipping publication`)
  await appendFile(output, 'publish=false\n')
}

await main()
