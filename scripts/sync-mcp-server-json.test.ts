import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { expect, it } from 'vitest'

import packageJson from '../packages/mcp-server/package.json' with { type: 'json' }

const execFileAsync = promisify(execFile)
const script = new URL('./sync-mcp-server-json.ts', import.meta.url)
const packageDir = new URL('../packages/mcp-server/', import.meta.url)
const manifests = [
  'server.json',
  'plugin.json',
  '.codex-plugin/plugin.json',
  '.cursor-plugin/plugin.json',
]

it('carries the package version into the registry and plugin manifests without reformatting them', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mcp-server-json-'))
  try {
    for (const file of manifests) {
      const target = join(directory, file)
      await mkdir(dirname(target), { recursive: true })
      await copyFile(new URL(file, packageDir), target)
    }
    const nextPackage = { ...packageJson, version: '9.8.7' }
    await writeFile(join(directory, 'package.json'), JSON.stringify(nextPackage))

    await execFileAsync(process.execPath, [fileURLToPath(script), directory])

    for (const file of manifests) {
      const before = await readFile(new URL(file, packageDir), 'utf8')
      const after = await readFile(join(directory, file), 'utf8')
      expect(JSON.parse(before).version, file).toBe(packageJson.version)
      expect(JSON.parse(after).version, file).toBe(nextPackage.version)
      expect(after, file).toBe(
        before.replaceAll(
          `"version": "${packageJson.version}"`,
          `"version": "${nextPackage.version}"`,
        ),
      )
    }
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
