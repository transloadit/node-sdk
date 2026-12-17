import { readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

interface PackageJson {
  name: string
  version: string
}

interface Manifest {
  version: string
  packages?: { registryType: string; identifier: string; version: string }[]
}

const manifests = [
  'server.json',
  'plugin.json',
  '.codex-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
]
const versionField = /("version":\s*)"[^"]*"/

/**
 * Changesets only bumps package.json. The registry must name the npm version it installs,
 * and Cursor checks that plugin manifests in the same directory agree on their version.
 */
async function main(): Promise<void> {
  const { positionals } = parseArgs({ allowPositionals: true })
  const packageDir = resolve(positionals[0] ?? 'packages/mcp-server')
  const { name, version }: PackageJson = JSON.parse(
    await readFile(join(packageDir, 'package.json'), 'utf8'),
  )
  for (const file of manifests) {
    const path = join(packageDir, file)
    // Preserve formatting. Only server.json also carries the version in a nested npm entry.
    const pattern = file === 'server.json' ? new RegExp(versionField, 'g') : versionField
    const synced = (await readFile(path, 'utf8')).replace(
      pattern,
      (_match, key: string) => `${key}${JSON.stringify(version)}`,
    )
    const manifest: Manifest = JSON.parse(synced)
    const npmPackage = manifest.packages?.find(
      (entry) => entry.registryType === 'npm' && entry.identifier === name,
    )
    if (
      typeof version !== 'string' ||
      manifest.version !== version ||
      (file === 'server.json' && npmPackage?.version !== version)
    ) {
      throw new Error(`Could not set ${path} to ${name}@${version}`)
    }
    await writeFile(path, synced)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
