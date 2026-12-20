import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const { appendFile, run } = vi.hoisted(() => ({ appendFile: vi.fn(), run: vi.fn() }))
vi.mock('node:child_process', () => ({ execFileSync: run }))
vi.mock('node:fs/promises', () => ({ appendFile }))
vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn() }))

beforeEach(() => {
  vi.stubEnv('GITHUB_OUTPUT', '/workflow-output')
  vi.stubEnv('GITHUB_REPOSITORY', 'transloadit/node-sdk')
  vi.stubEnv('GITHUB_RUN_ID', '50040582105')
  vi.stubEnv('PAGES_ARTIFACT', 'github-pages-2')
  vi.stubEnv('PAGES_ARTIFACT_ID', '17110125681')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.resetModules()
  vi.resetAllMocks()
})

test('waits for the new upload to appear before handing its name to Pages', async () => {
  run.mockReturnValueOnce('').mockReturnValueOnce('17110125681\n')
  await import('./wait-for-pages-artifact.ts')
  expect(run).toHaveBeenCalledTimes(2)
  expect(appendFile).toHaveBeenCalledWith('/workflow-output', 'name=github-pages-2\n')
})

test('a rerun queries only the artifact from its own upload attempt', async () => {
  run.mockReturnValueOnce('17110125681\n')
  await import('./wait-for-pages-artifact.ts')
  expect(run).toHaveBeenCalledWith(
    'gh',
    expect.arrayContaining([
      'repos/transloadit/node-sdk/actions/runs/50040582105/artifacts?name=github-pages-2',
    ]),
    expect.anything(),
  )
  expect(appendFile).toHaveBeenCalledWith('/workflow-output', 'name=github-pages-2\n')
})

test.each([
  ['stale', '17109935380'],
  ['ambiguous', '17109935380\n17110125681'],
])('refuses a %s Pages upload', async (_, stdout) => {
  run.mockReturnValue(stdout)
  await expect(import('./wait-for-pages-artifact.ts')).rejects.toThrow('Expected only artifact')
  expect(appendFile).not.toHaveBeenCalled()
})

test('gives up if the upload never appears', async () => {
  run.mockReturnValue('')
  await expect(import('./wait-for-pages-artifact.ts')).rejects.toThrow('Timed out')
  expect(appendFile).not.toHaveBeenCalled()
})

function unavailable(): never {
  throw new Error('GitHub unavailable')
}

test('recovers when the first lookup fails temporarily', async () => {
  run.mockImplementationOnce(unavailable).mockReturnValueOnce('17110125681\n')
  await import('./wait-for-pages-artifact.ts')
  expect(appendFile).toHaveBeenCalledWith('/workflow-output', 'name=github-pages-2\n')
})

test('surfaces a persistent lookup failure without handing off an artifact', async () => {
  run.mockImplementation(unavailable)
  await expect(import('./wait-for-pages-artifact.ts')).rejects.toMatchObject({
    cause: new Error('GitHub unavailable'),
  })
  expect(appendFile).not.toHaveBeenCalled()
})
