import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const { appendFile, run } = vi.hoisted(() => ({ appendFile: vi.fn(), run: vi.fn() }))
vi.mock('node:child_process', () => ({ execFileSync: run }))
vi.mock('node:fs/promises', () => ({ appendFile }))
vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn() }))

const current = '17110125681\tfalse\n'
const previous = '17109935380\tfalse\n'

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
  run.mockReturnValueOnce('').mockReturnValueOnce(current)
  await import('./wait-for-pages-artifact.ts')
  expect(run).toHaveBeenCalledTimes(2)
  expect(appendFile).toHaveBeenCalledWith('/workflow-output', 'name=github-pages-2\n')
})

test('a rerun queries only the artifact from its own upload attempt', async () => {
  run.mockReturnValueOnce(current)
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
  ['stale', previous],
  ['ambiguous', `${previous}${current}`],
])('refuses a %s Pages upload', async (_, stdout) => {
  run.mockReturnValue(stdout)
  await expect(import('./wait-for-pages-artifact.ts')).rejects.toThrow('Expected only artifact')
  expect(appendFile).not.toHaveBeenCalled()
})

test('an expired upload needs a new build even when the ID matches', async () => {
  run.mockReturnValue('17110125681\ttrue\n')
  await expect(import('./wait-for-pages-artifact.ts')).rejects.toThrow('Rerun E2E tests')
  expect(appendFile).not.toHaveBeenCalled()
})

function unavailable(): never {
  throw new Error('GitHub unavailable')
}

test('a timeout after successful empty lookups drops earlier API errors', async () => {
  run.mockImplementationOnce(unavailable).mockReturnValue('')
  await expect(import('./wait-for-pages-artifact.ts')).rejects.toMatchObject({
    message: expect.stringContaining('Timed out'),
    cause: undefined,
  })
  expect(appendFile).not.toHaveBeenCalled()
})

test('recovers when the first lookup fails temporarily', async () => {
  run.mockImplementationOnce(unavailable).mockReturnValueOnce(current)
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
