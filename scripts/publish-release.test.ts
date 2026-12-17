import { readFile } from 'node:fs/promises'

import { afterEach, expect, test, vi } from 'vitest'

import viewer from '../packages/img/package.json' with { type: 'json' }

const run = vi.hoisted(() => vi.fn())
vi.mock('execa', () => ({ execa: run }))

afterEach(() => {
  vi.resetModules()
  vi.resetAllMocks()
})

test('Changesets publishes every package before announcing Git tags once', async () => {
  run.mockResolvedValue({ exitCode: 0, stdout: JSON.stringify(viewer.version) })
  await import('./publish-release.ts')
  expect(run.mock.calls.map(([command, args]) => [command, args])).toEqual([
    ['corepack', ['yarn', 'changeset', 'publish', '--no-git-tag']],
    ['corepack', ['yarn', 'changeset', 'tag']],
  ])
})

test('a failed publish stops before tagging unpublished packages', async () => {
  run.mockRejectedValueOnce(new Error('publish refused'))
  await expect(import('./publish-release.ts')).rejects.toThrow('publish refused')
  expect(run).toHaveBeenCalledTimes(1)
})

test('Viewer prepack never recursively deletes artifacts used by another publisher', () => {
  expect(viewer.scripts.build).not.toContain('--clean')
})

test('the release workflow uses the Changesets publisher', async () => {
  const workflow = await readFile(
    new URL('../.github/workflows/release.yml', import.meta.url),
    'utf8',
  )
  expect(workflow).toContain('publish: corepack yarn release:publish')
  expect(workflow).toContain('version: corepack yarn changeset:version:release')
  expect(workflow).toContain('commitMode: github-api')
  expect(workflow).toContain('run: node scripts/release-run.ts')
  expect(workflow).toContain("if: steps.release_state.outputs.proceed == 'true'")
  expect(workflow).not.toContain('node scripts/version-release.ts')
  expect(workflow).not.toContain('steps.version.outputs.has_changesets')
  expect(workflow).toContain('queue: max')
})

test('release guidance no longer describes the retired append-only updater', async () => {
  const guide = await readFile(new URL('../CONTRIBUTING.md', import.meta.url), 'utf8')
  expect(guide).not.toContain('The version PR updater restores old generated files')
  expect(guide).not.toContain('blocks\nnon-fast-forward updates')
  expect(guide).toContain('superseded run with changesets skips versioning')
})
