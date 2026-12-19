import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import nock from 'nock'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import OutputCtl from '../../../src/cli/OutputCtl.ts'
import { main } from '../../../src/cli.ts'
import {
  ONBOARDING_DEFAULTS,
  ONBOARDING_NEXTJS_QUICKSTART_SNIPPET,
  renderOnboardingQuickstartHash,
  renderOnboardingQuickstartMarkdown,
} from '../../../src/onboarding.ts'
import { Transloadit } from '../../../src/Transloadit.ts'

const { waits, userHome } = vi.hoisted(() => {
  const waits: number[] = []
  return { waits, userHome: vi.fn<() => string>() }
})

vi.mock('node:os', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:os')>()),
  homedir: userHome,
}))
vi.mock('execa', () => ({
  execa: vi.fn(() => Object.assign(Promise.resolve(undefined), { unref: vi.fn() })),
}))
vi.mock('node:timers/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('node:timers/promises')>()
  return {
    ...original,
    setTimeout: vi.fn((ms: number, value: undefined, options: { signal?: AbortSignal }) => {
      waits.push(ms)
      return original.setTimeout(1, value, options)
    }),
  }
})

const origin = 'http://127.0.0.1:3044'
const originalCwd = process.cwd()
const stdoutListeners = process.stdout.listeners('error')
const stderrListeners = process.stderr.listeners('error')
let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'transloadit-onboard-'))
  userHome.mockReturnValue(directory)
  process.chdir(directory)
  vi.stubEnv('TRANSLOADIT_CREDENTIALS_FILE', join(directory, 'credentials'))
  for (const name of [
    'TRANSLOADIT_KEY',
    'TRANSLOADIT_SECRET',
    'TRANSLOADIT_AUTH_KEY',
    'TRANSLOADIT_AUTH_SECRET',
    'TRANSLOADIT_AUTH_TOKEN',
    'TRANSLOADIT_WORKSPACE',
    'TRANSLOADIT_ENDPOINT',
  ]) {
    vi.stubEnv(name, '')
  }
  vi.spyOn(OutputCtl.prototype, 'print').mockImplementation(() => {})
  vi.spyOn(OutputCtl.prototype, 'error').mockImplementation(() => {})
  vi.spyOn(OutputCtl.prototype, 'warn').mockImplementation(() => {})
  vi.spyOn(OutputCtl.prototype, 'notice').mockImplementation(() => {})
  waits.length = 0
  nock.disableNetConnect()
})

afterEach(async () => {
  process.chdir(originalCwd)
  process.exitCode = undefined
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  nock.cleanAll()
  nock.enableNetConnect()
  for (const listener of process.stdout.listeners('error')) {
    if (!stdoutListeners.includes(listener)) process.stdout.off('error', listener)
  }
  for (const listener of process.stderr.listeners('error')) {
    if (!stderrListeners.includes(listener)) process.stderr.off('error', listener)
  }
  await rm(directory, { recursive: true, force: true })
})

function stubVerifiedApi(workspace = 'onboard-demo'): void {
  vi.spyOn(Transloadit.prototype, 'listTemplates').mockResolvedValue({
    items: [],
    count: 0,
  })
  vi.spyOn(Transloadit.prototype, 'listPublicStoragePrefixes').mockResolvedValue({
    ok: 'STORAGE_PUBLIC_PREFIXES_LISTED',
    public_prefixes: [],
  })
  vi.spyOn(Transloadit.prototype, 'listStoredAssets').mockResolvedValue({
    ok: 'DAM_ASSETS_LISTED',
    workspace,
    assets: [],
    next_cursor: null,
  })
  vi.spyOn(Transloadit.prototype, 'storeAsset').mockImplementation(async (filePath, options) => {
    const bytes = await readFile(filePath)
    return {
      workspace,
      asset_id: 'A'.repeat(22),
      version_id: `${'B'.repeat(21)}A`,
      path: options.path,
      size: bytes.length,
      md5hash: createHash('md5').update(bytes).digest('hex'),
      mime: 'image/png',
      width: 1,
      height: 1,
    }
  })
}

test('headless onboarding uses shell credentials, verifies /transloadit/store Assembly, and writes optional skills manifest', async () => {
  vi.stubEnv('TRANSLOADIT_KEY', 'headless-key')
  vi.stubEnv('TRANSLOADIT_SECRET', 'headless-secret-never-printed')
  vi.stubEnv('TRANSLOADIT_WORKSPACE', 'ci-workspace')
  stubVerifiedApi('ci-workspace')

  await main(['onboard', 'init', '--headless', '--endpoint', origin, '--skills', '--json'])

  const expectedMarkdown = renderOnboardingQuickstartMarkdown()
  const expectedHash = renderOnboardingQuickstartHash(expectedMarkdown)

  expect(process.exitCode).toBeUndefined()
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(
    expect.stringContaining(expectedMarkdown),
    expect.objectContaining({
      ok: true,
      authMode: 'env',
      endpoint: origin,
      defaultStorageRobot: ONBOARDING_DEFAULTS.storageRobot,
      storagePolicyAccess: true,
      quickstartHash: expectedHash,
      workspace: 'ci-workspace',
      verifiedAssembly: expect.objectContaining({
        storageRobot: ONBOARDING_DEFAULTS.storageRobot,
        workspace: 'ci-workspace',
        asset_id: 'A'.repeat(22),
        path: expect.stringMatching(/^onboard\/probe-\d+-[0-9a-f-]{36}\.png$/),
        smartCdnUrl: expect.stringContaining(`${origin}/file/ci-workspace/`),
      }),
      skillsManifestPath: join(directory, '.agents', 'transloadit-onboarding.json'),
    }),
  )

  const manifestText = await readFile(
    join(directory, '.agents', 'transloadit-onboarding.json'),
    'utf8',
  )
  expect(manifestText).not.toContain('headless-secret-never-printed')
  expect(JSON.parse(manifestText)).toMatchObject({
    schemaVersion: 1,
    defaultStorageRobot: ONBOARDING_DEFAULTS.storageRobot,
    workspace: 'ci-workspace',
    envVars: [...ONBOARDING_DEFAULTS.envVars],
    viewerPackage: ONBOARDING_DEFAULTS.viewerPackage,
    mediaRoute: ONBOARDING_DEFAULTS.mediaRoute,
    recommendedCommands: [...ONBOARDING_DEFAULTS.recommendedCommands],
    skills: [...ONBOARDING_DEFAULTS.recommendedSkills],
    quickstart: {
      hash: expectedHash,
      snippet: ONBOARDING_NEXTJS_QUICKSTART_SNIPPET,
      markdown: expectedMarkdown,
    },
  })
})

test('headless onboarding fails cleanly when no credentials are configured', async () => {
  await main(['onboard', 'init', '--headless', '--endpoint', origin])

  expect(process.exitCode).toBe(1)
  expect(OutputCtl.prototype.error).toHaveBeenCalledWith(
    expect.stringContaining('Headless onboarding requires TRANSLOADIT_KEY + TRANSLOADIT_SECRET'),
  )
})

test('mocked browser device login onboarding saves 0600 credentials and runs verified Assembly', async () => {
  stubVerifiedApi('device-ws')
  nock(origin)
    .post('/cli/device_authorizations')
    .reply(200, {
      ok: 'CLI_DEVICE_AUTHORIZATION_CREATED',
      device_code: 'dev-code-1',
      user_code: 'BCDF-GHJK',
      verification_url: `${origin}/c/cli-auth?code=BCDF-GHJK`,
      expires_in: 600,
      interval: 1,
    })
    .post('/cli/device_authorizations/token')
    .reply(200, {
      ok: 'CLI_DEVICE_AUTHORIZED',
      workspace: 'device-ws',
      auth_key: 'device-key',
      auth_secret: 'device-secret',
      signature_algo: 'sha256',
    })

  await main(['onboard', 'init', '--no-browser', '--endpoint', origin, '--json'])

  expect(process.exitCode).toBeUndefined()
  const credentialsFile = join(directory, 'credentials')
  expect((await stat(credentialsFile)).mode & 0o777).toBe(0o600)
  const saved = await readFile(credentialsFile, 'utf8')
  expect(saved).toContain("TRANSLOADIT_KEY='device-key'")
  expect(saved).toContain("TRANSLOADIT_WORKSPACE='device-ws'")
  expect(saved).toContain("TRANSLOADIT_LOGIN_METHOD='device'")
  expect(OutputCtl.prototype.print).toHaveBeenCalledTimes(1)
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(
    expect.stringContaining('Onboarded via device-no-browser'),
    expect.objectContaining({
      ok: true,
      authMode: 'device-no-browser',
      workspace: 'device-ws',
      savedCredentialsFile: credentialsFile,
    }),
  )
  expect(OutputCtl.prototype.notice).toHaveBeenCalledWith(
    `Enter code BCDF-GHJK at ${origin}/c/cli-auth?code=BCDF-GHJK`,
  )
})

test('supports --no-verify-assembly to skip probe upload and rejects unsafe endpoints', async () => {
  vi.stubEnv('TRANSLOADIT_KEY', 'headless-key')
  vi.stubEnv('TRANSLOADIT_SECRET', 'headless-secret')
  stubVerifiedApi('skip-ws')
  const storeSpy = vi.spyOn(Transloadit.prototype, 'storeAsset')

  await main([
    'onboard',
    'init',
    '--headless',
    '--no-verify-assembly',
    '--endpoint',
    origin,
    '--json',
  ])

  expect(process.exitCode).toBeUndefined()
  expect(storeSpy).not.toHaveBeenCalled()

  await main(['onboard', 'init', '--headless', '--endpoint', 'http://example.com'])
  expect(process.exitCode).toBe(1)
  expect(OutputCtl.prototype.error).toHaveBeenCalledWith(
    expect.stringContaining('Login endpoint must be an HTTPS API origin'),
  )
})

test('headless --stdin onboarding reads dotenv credentials, saves 0600 file, and runs verified Assembly', async () => {
  stubVerifiedApi('stdin-ws')
  const { Readable } = await import('node:stream')
  const originalStdin = process.stdin
  const fakeStdin = Object.assign(
    Readable.from([
      'TRANSLOADIT_KEY=stdin-key\nTRANSLOADIT_SECRET=stdin-secret\nTRANSLOADIT_WORKSPACE=stdin-ws\n',
    ]),
    { isTTY: false },
  )
  Object.defineProperty(process, 'stdin', { value: fakeStdin, configurable: true })
  try {
    await main(['onboard', 'init', '--headless', '--stdin', '--endpoint', origin, '--json'])
  } finally {
    Object.defineProperty(process, 'stdin', { value: originalStdin, configurable: true })
  }

  expect(process.exitCode).toBeUndefined()
  const credentialsFile = join(directory, 'credentials')
  expect((await stat(credentialsFile)).mode & 0o777).toBe(0o600)
  const saved = await readFile(credentialsFile, 'utf8')
  expect(saved).toContain("TRANSLOADIT_KEY='stdin-key'")
  expect(saved).toContain("TRANSLOADIT_LOGIN_METHOD='stdin'")
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(
    expect.stringContaining('Onboarded via stdin'),
    expect.objectContaining({
      ok: true,
      authMode: 'stdin',
      workspace: 'stdin-ws',
      savedCredentialsFile: credentialsFile,
    }),
  )
})

test('fails closed before probe upload when --workspace mismatches credentials workspace and uses unique non-overwriting probe paths', async () => {
  vi.stubEnv('TRANSLOADIT_KEY', 'headless-key')
  vi.stubEnv('TRANSLOADIT_SECRET', 'headless-secret')
  stubVerifiedApi('owner-ws')
  const storeSpy = vi.spyOn(Transloadit.prototype, 'storeAsset')

  await main([
    'onboard',
    'init',
    '--headless',
    '--endpoint',
    origin,
    '--workspace',
    'different-slug',
    '--json',
  ])

  expect(process.exitCode).toBe(1)
  expect(storeSpy).not.toHaveBeenCalled()
  expect(OutputCtl.prototype.error).toHaveBeenCalledWith(
    expect.stringContaining('Selected credentials belong to owner-ws, not different-slug'),
  )

  // Two valid runs never pass overwrite:true and emit unique probe paths.
  process.exitCode = undefined
  await main(['onboard', 'init', '--headless', '--endpoint', origin, '--json'])
  await main(['onboard', 'init', '--headless', '--endpoint', origin, '--json'])

  expect(storeSpy).toHaveBeenCalledTimes(2)
  const firstOptions = storeSpy.mock.calls[0]?.[1]
  const secondOptions = storeSpy.mock.calls[1]?.[1]
  expect(firstOptions?.overwrite).not.toBe(true)
  expect(secondOptions?.overwrite).not.toBe(true)
  expect(firstOptions?.path).toMatch(/^onboard\/probe-\d+-[0-9a-f-]{36}\.png$/)
  expect(secondOptions?.path).toMatch(/^onboard\/probe-\d+-[0-9a-f-]{36}\.png$/)
  expect(firstOptions?.path).not.toBe(secondOptions?.path)
})

test('uses credentialsEndpoint instead of bearer-token endpoint when both sources exist', async () => {
  const savedOrigin = 'http://127.0.0.1:3055'
  const tokenOrigin = 'http://127.0.0.1:3099'
  const credentialsFile = join(directory, 'credentials')
  await writeFile(
    join(directory, '.env'),
    `TRANSLOADIT_AUTH_TOKEN=bearer-token\nTRANSLOADIT_ENDPOINT=${tokenOrigin}\n`,
  )
  await writeFile(
    credentialsFile,
    [
      "TRANSLOADIT_KEY='saved-key'",
      "TRANSLOADIT_SECRET='saved-secret'",
      "TRANSLOADIT_WORKSPACE='saved-ws'",
      "TRANSLOADIT_WORKSPACE_VERIFIED='true'",
      `TRANSLOADIT_ENDPOINT='${savedOrigin}'`,
      '',
    ].join('\n'),
    { mode: 0o600 },
  )
  stubVerifiedApi('saved-ws')

  await main(['onboard', 'init', '--headless', '--json'])

  expect(process.exitCode).toBeUndefined()
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(
    expect.stringContaining(`Onboarded via saved against ${savedOrigin}.`),
    expect.objectContaining({
      ok: true,
      authMode: 'saved',
      endpoint: savedOrigin,
      workspace: 'saved-ws',
    }),
  )
})

test('--skills-file refuses to overwrite existing files or follow symlinks', async () => {
  vi.stubEnv('TRANSLOADIT_KEY', 'headless-key')
  vi.stubEnv('TRANSLOADIT_SECRET', 'headless-secret')
  stubVerifiedApi('skills-ws')

  const existingFile = join(directory, 'existing-manifest.json')
  await writeFile(existingFile, '{"keep":true}\n')

  await main([
    'onboard',
    'init',
    '--headless',
    '--no-verify-assembly',
    '--endpoint',
    origin,
    '--skills',
    '--skills-file',
    existingFile,
  ])

  expect(process.exitCode).toBe(1)
  expect(await readFile(existingFile, 'utf8')).toBe('{"keep":true}\n')
  expect(OutputCtl.prototype.error).toHaveBeenCalledWith(
    expect.stringContaining('already exists or is a symlink; refusing to overwrite'),
  )

  // Dangling symlink destination must also be rejected without creating target.
  process.exitCode = undefined
  const symlinkTarget = join(directory, 'outside-target.json')
  const symlinkPath = join(directory, 'manifest-link.json')
  await symlink(symlinkTarget, symlinkPath)

  await main([
    'onboard',
    'init',
    '--headless',
    '--no-verify-assembly',
    '--endpoint',
    origin,
    '--skills',
    '--skills-file',
    symlinkPath,
  ])

  expect(process.exitCode).toBe(1)
  await expect(stat(symlinkTarget)).rejects.toThrow()
  expect(OutputCtl.prototype.error).toHaveBeenCalledWith(
    expect.stringContaining('already exists or is a symlink; refusing to overwrite'),
  )

  // Symlinked parent directory must also be rejected.
  process.exitCode = undefined
  const realDir = join(directory, 'real-dir')
  const linkDir = join(directory, 'link-dir')
  await writeFile(join(directory, 'placeholder'), '')
  await symlink(realDir, linkDir)

  await main([
    'onboard',
    'init',
    '--headless',
    '--no-verify-assembly',
    '--endpoint',
    origin,
    '--skills',
    '--skills-file',
    join(linkDir, 'manifest.json'),
  ])

  expect(process.exitCode).toBe(1)
  expect(OutputCtl.prototype.error).toHaveBeenCalledWith(
    expect.stringContaining('must not be a symlink; refusing to write'),
  )
})

test('emits strictly one JSON object on stdout and sends approval prompt to stderr in --json device login mode', async () => {
  vi.mocked(OutputCtl.prototype.print).mockRestore()
  vi.mocked(OutputCtl.prototype.notice).mockRestore()
  const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {})
  const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {})

  stubVerifiedApi('json-pure-ws')
  nock(origin)
    .post('/cli/device_authorizations')
    .reply(200, {
      ok: 'CLI_DEVICE_AUTHORIZATION_CREATED',
      device_code: 'dev-code-pure',
      user_code: 'BCDF-GHJK',
      verification_url: `${origin}/c/cli-auth?code=BCDF-GHJK`,
      expires_in: 600,
      interval: 1,
    })
    .post('/cli/device_authorizations/token')
    .reply(200, {
      ok: 'CLI_DEVICE_AUTHORIZED',
      workspace: 'json-pure-ws',
      auth_key: 'device-key',
      auth_secret: 'device-secret',
      signature_algo: 'sha256',
    })

  await main(['onboard', 'init', '--no-browser', '--endpoint', origin, '--json'])

  expect(process.exitCode).toBeUndefined()
  expect(logSpy).toHaveBeenCalledTimes(1)
  const parsed = JSON.parse(String(logSpy.mock.calls[0]?.[0]))
  expect(parsed).toMatchObject({
    ok: true,
    authMode: 'device-no-browser',
    workspace: 'json-pure-ws',
  })
  expect(errSpy).toHaveBeenCalledWith(
    'notice ',
    `Enter code BCDF-GHJK at ${origin}/c/cli-auth?code=BCDF-GHJK`,
  )
})
