import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  buildOnboardingModule,
  extractRegion,
  GENERATED_ONBOARDING_RELATIVE_PATH,
} from './sync-onboarding.ts'

const mockState = vi.hoisted(() => ({
  getSessionUserIdOverride: null as ((request: Request) => string | null) | null,
  receiptStorePromise: null as Promise<
    typeof import('../examples/onboarding/nextjs/lib/receiptStore.ts')
  > | null,
}))

vi.mock('@/lib/receiptStore', async () => {
  mockState.receiptStorePromise ??= import('../examples/onboarding/nextjs/lib/receiptStore.ts')
  const actual = await mockState.receiptStorePromise
  return {
    ...actual,
    getSessionUserId(request: Request): string | null {
      if (mockState.getSessionUserIdOverride !== null) {
        return mockState.getSessionUserIdOverride(request)
      }
      return actual.getSessionUserId(request)
    },
  }
})

vi.mock('@/app/components/Uploader', async () => {
  return await import('../examples/onboarding/nextjs/app/components/Uploader.tsx')
})

const execFileAsync = promisify(execFile)
const scriptDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(scriptDir, '..')

const sampleUserAAsset = {
  workspace: 'demo-workspace',
  asset_id: `${'A'.repeat(21)}A`,
  version_id: `${'B'.repeat(21)}A`,
  path: 'uploads/user-a/photo-123.webp',
  size: 12345,
  mime: 'image/webp',
  width: 640,
  height: 480,
}

beforeAll(async () => {
  const tscBin = resolve(repoRoot, 'node_modules/typescript/bin/tsc')
  const projects: string[] = []
  if (!existsSync(resolve(repoRoot, 'packages/utils/dist/utils/src/index.js'))) {
    projects.push('packages/utils/tsconfig.build.json')
  }
  if (
    !existsSync(resolve(repoRoot, 'packages/node/dist/onboarding.js')) ||
    !existsSync(resolve(repoRoot, 'packages/node/dist/Transloadit.js'))
  ) {
    projects.push('packages/node/tsconfig.build.json')
  }
  if (!existsSync(resolve(repoRoot, 'packages/img/dist/next/index.js'))) {
    projects.push('packages/img/tsconfig.build.json')
  }
  if (projects.length > 0) {
    await execFileAsync(process.execPath, [tscBin, '-b', '--force', ...projects], {
      cwd: repoRoot,
    })
  }
}, 120_000)

beforeEach(async () => {
  vi.resetModules()
  mockState.getSessionUserIdOverride = null
  if (mockState.receiptStorePromise !== null) {
    const store = await mockState.receiptStorePromise
    store.clearReceipts()
  }
  for (const envName of ['TRANSLOADIT_KEY', 'TRANSLOADIT_SECRET', 'TRANSLOADIT_WORKSPACE']) {
    vi.stubEnv(envName, '')
  }
})

afterEach(() => {
  mockState.getSessionUserIdOverride = null
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('sync-onboarding drift guard', () => {
  it('matches packages/node/src/generated/onboarding.ts byte-for-byte', async () => {
    const expected = await buildOnboardingModule(repoRoot)
    const actual = await readFile(resolve(repoRoot, GENERATED_ONBOARDING_RELATIVE_PATH), 'utf8')
    expect(actual).toBe(expected)
  })

  it('passes CLI --check without errors', async () => {
    const { stdout, stderr } = await execFileAsync(process.execPath, [
      resolve(repoRoot, 'scripts/sync-onboarding.ts'),
      '--check',
    ])
    expect(stdout).toBe('')
    expect(stderr).toBe('')
  })

  it('extracts dedented regions and rejects malformed markers', () => {
    const source = [
      'const ignored = true',
      '  // #region demo',
      '  const a = 1',
      '    const b = 2',
      '  // #endregion demo',
    ].join('\n')
    expect(extractRegion(source, 'demo', 'demo.ts')).toBe('const a = 1\n  const b = 2')

    expect(() => extractRegion('const x = 1', 'missing', 'demo.ts')).toThrow(
      /Expected exactly one #region\/missing/,
    )
    expect(() =>
      extractRegion('// #region empty\n\n// #endregion empty', 'empty', 'demo.ts'),
    ).toThrow(/Extracted empty #region\/empty/)
  })

  it('exposes the public @transloadit/node/onboarding subpath export', async () => {
    const publicModule = await import('@transloadit/node/onboarding')
    const sourceModule = await import('../packages/node/src/onboarding.ts')
    expect(publicModule.ONBOARDING_DEFAULTS).toEqual(sourceModule.ONBOARDING_DEFAULTS)
    expect(publicModule.ONBOARDING_SNIPPETS).toEqual(sourceModule.ONBOARDING_SNIPPETS)
    expect(publicModule.renderOnboardingNextjsMarkdown()).toBe(
      sourceModule.renderOnboardingNextjsMarkdown(),
    )
  })
})

describe('examples/onboarding/server.ts', () => {
  it('does not throw on import without env vars and rejects lazily on call', async () => {
    const mod = await import('../examples/onboarding/server.ts')
    await expect(mod.uploadAndStoreImage('/tmp/photo.jpg')).rejects.toThrow(
      'Set TRANSLOADIT_KEY, TRANSLOADIT_SECRET, and TRANSLOADIT_WORKSPACE.',
    )
  })

  it('creates an assembly, verifies stored results, and signs a delivery URL', async () => {
    vi.stubEnv('TRANSLOADIT_KEY', 'test-key')
    vi.stubEnv('TRANSLOADIT_SECRET', 'test-secret')
    vi.stubEnv('TRANSLOADIT_WORKSPACE', sampleUserAAsset.workspace)

    const { Transloadit } = await import('@transloadit/node')
    const { uploadAndStoreImage } = await import('../examples/onboarding/server.ts')

    const createAssemblySpy = vi.spyOn(Transloadit.prototype, 'createAssembly').mockResolvedValue({
      ok: 'ASSEMBLY_COMPLETED',
      assembly_id: 'assembly_123',
    })
    const getStoredResultsSpy = vi
      .spyOn(Transloadit.prototype, 'getStoredAssemblyResults')
      .mockResolvedValue([
        {
          assembly_id: 'assembly_123',
          step: 'stored',
          result_id: 'result_1',
          asset: sampleUserAAsset,
        },
      ])
    const getStoredUrlSpy = vi
      .spyOn(Transloadit.prototype, 'getStoredAssetUrl')
      .mockReturnValue('https://demo-workspace.tlcdn.com/signed-url')

    const result = await uploadAndStoreImage('/tmp/photo.jpg')

    expect(createAssemblySpy).toHaveBeenCalledWith({
      files: { file: '/tmp/photo.jpg' },
      params: {
        steps: {
          resized: {
            robot: '/image/resize',
            use: ':original',
            width: 640,
            format: 'webp',
            result: true,
          },
          stored: {
            robot: '/transloadit/store',
            use: 'resized',
            path: 'uploads/${file.id}.webp',
            conflict_strategy: 'rename',
            result: true,
          },
        },
      },
      waitForCompletion: true,
    })
    expect(getStoredResultsSpy).toHaveBeenCalledWith({
      assemblyId: 'assembly_123',
      workspace: sampleUserAAsset.workspace,
    })
    expect(getStoredUrlSpy).toHaveBeenCalledWith(sampleUserAAsset)
    expect(result).toEqual({
      asset: sampleUserAAsset,
      url: 'https://demo-workspace.tlcdn.com/signed-url',
    })
  })
})

describe('examples/onboarding/nextjs/', () => {
  it('imports all Next.js App Router route modules without throwing when secrets are unset', async () => {
    const [assemblyOptionsRoute, receiptsRoute, mediaRoute] = await Promise.all([
      import('../examples/onboarding/nextjs/app/api/transloadit/assembly-options/route.ts'),
      import('../examples/onboarding/nextjs/app/api/transloadit/receipts/route.ts'),
      import('../examples/onboarding/nextjs/app/api/transloadit/media/route.ts'),
    ])
    expect(typeof assemblyOptionsRoute.POST).toBe('function')
    expect(typeof receiptsRoute.POST).toBe('function')
    expect(typeof mediaRoute.GET).toBe('function')
    expect(typeof mediaRoute.HEAD).toBe('function')
  })

  it('rejects unsafe owner IDs and fails closed for unauthenticated requests on all 3 routes', async () => {
    const { getStorageAssetHref } = await import('@transloadit/viewer/react')
    const receiptStore = await import('../examples/onboarding/nextjs/lib/receiptStore.ts')
    const { POST: postAssemblyOptions } = await import(
      '../examples/onboarding/nextjs/app/api/transloadit/assembly-options/route.ts'
    )
    const { POST: postReceipts } = await import(
      '../examples/onboarding/nextjs/app/api/transloadit/receipts/route.ts'
    )
    const { GET: getMedia } = await import(
      '../examples/onboarding/nextjs/app/api/transloadit/media/route.ts'
    )

    expect(() => receiptStore.userUploadPrefix('../other')).toThrow(TypeError)
    expect(() => receiptStore.saveReceipt('user/a', sampleUserAAsset)).toThrow(TypeError)

    vi.stubEnv('TRANSLOADIT_KEY', 'next-key')
    vi.stubEnv('TRANSLOADIT_SECRET', 'next-secret')
    vi.stubEnv('TRANSLOADIT_WORKSPACE', sampleUserAAsset.workspace)

    const optionsRes = postAssemblyOptions(
      new Request('https://app.example.test/api/transloadit/assembly-options', { method: 'POST' }),
    )
    expect(optionsRes.status).toBe(401)

    const receiptsRes = await postReceipts(
      new Request('https://app.example.test/api/transloadit/receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assemblyId: 'assembly_456' }),
      }),
    )
    expect(receiptsRes.status).toBe(401)

    const mediaHref = getStorageAssetHref(sampleUserAAsset, { action: 'original' })
    const mediaRes = await getMedia(new Request(`https://app.example.test${mediaHref}`))
    expect(mediaRes.status).toBe(404)
  })

  it('POST /api/transloadit/assembly-options signs user-scoped /image/resize + /transloadit/store params', async () => {
    const { POST } = await import(
      '../examples/onboarding/nextjs/app/api/transloadit/assembly-options/route.ts'
    )
    mockState.getSessionUserIdOverride = () => 'user-a'

    const unconfigured = POST(
      new Request('https://app.example.test/api/transloadit/assembly-options', { method: 'POST' }),
    )
    expect(unconfigured.status).toBe(500)

    vi.stubEnv('TRANSLOADIT_KEY', 'next-key')
    vi.stubEnv('TRANSLOADIT_SECRET', 'next-secret')

    const response = POST(
      new Request('https://app.example.test/api/transloadit/assembly-options', { method: 'POST' }),
    )
    expect(response.status).toBe(200)
    const payload = (await response.json()) as { params: string; signature: string }
    expect(payload.signature).toMatch(/^sha384:[a-f0-9]+$/)
    const parsedParams = JSON.parse(payload.params) as {
      auth: { key: string; expires: string }
      steps: Record<string, Record<string, unknown>>
    }
    expect(parsedParams.auth.key).toBe('next-key')
    expect(parsedParams.steps.resized).toMatchObject({
      robot: '/image/resize',
      use: ':original',
      width: 640,
      format: 'webp',
      result: true,
    })
    expect(parsedParams.steps.stored).toMatchObject({
      robot: '/transloadit/store',
      use: 'resized',
      path: 'uploads/user-a/${file.id}.webp',
      conflict_strategy: 'rename',
      result: true,
    })
  })

  it('enforces owner-bound verification on receipts and owner-bound redirects on media', async () => {
    const { Transloadit } = await import('@transloadit/node')
    const { getStorageAssetHref } = await import('@transloadit/viewer/react')
    const { POST: postReceipts } = await import(
      '../examples/onboarding/nextjs/app/api/transloadit/receipts/route.ts'
    )
    const { GET: getMedia } = await import(
      '../examples/onboarding/nextjs/app/api/transloadit/media/route.ts'
    )

    mockState.getSessionUserIdOverride = () => 'user-a'

    const unconfigured = await postReceipts(
      new Request('https://app.example.test/api/transloadit/receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assemblyId: 'assembly_456' }),
      }),
    )
    expect(unconfigured.status).toBe(500)

    vi.stubEnv('TRANSLOADIT_KEY', 'next-key')
    vi.stubEnv('TRANSLOADIT_SECRET', 'next-secret')
    vi.stubEnv('TRANSLOADIT_WORKSPACE', sampleUserAAsset.workspace)

    const badJsonResponse = await postReceipts(
      new Request('https://app.example.test/api/transloadit/receipts', {
        method: 'POST',
        body: 'not-json',
      }),
    )
    expect(badJsonResponse.status).toBe(400)

    const missingIdResponse = await postReceipts(
      new Request('https://app.example.test/api/transloadit/receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      }),
    )
    expect(missingIdResponse.status).toBe(400)

    const getStoredResultsSpy = vi
      .spyOn(Transloadit.prototype, 'getStoredAssemblyResults')
      .mockResolvedValue([
        {
          assembly_id: 'assembly_456',
          step: 'stored',
          result_id: 'result_1',
          asset: sampleUserAAsset,
        },
      ])

    // Cross-user hijack attempt: user-b tries to claim user-a's Assembly -> 403 and nothing saved.
    mockState.getSessionUserIdOverride = () => 'user-b'
    const hijackResponse = await postReceipts(
      new Request('https://app.example.test/api/transloadit/receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assemblyId: 'assembly_456' }),
      }),
    )
    expect(hijackResponse.status).toBe(403)
    const store = await mockState.receiptStorePromise
    expect(
      store?.getReceipt('user-b', sampleUserAAsset.asset_id, sampleUserAAsset.version_id),
    ).toBe(undefined)

    // Owner user-a registers their own verified Assembly -> 200 and receipt stored.
    mockState.getSessionUserIdOverride = () => 'user-a'
    const receiptResponse = await postReceipts(
      new Request('https://app.example.test/api/transloadit/receipts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ assemblyId: 'assembly_456' }),
      }),
    )
    expect(receiptResponse.status).toBe(200)
    expect(getStoredResultsSpy).toHaveBeenCalledWith({
      assemblyId: 'assembly_456',
      workspace: sampleUserAAsset.workspace,
    })
    expect(await receiptResponse.json()).toEqual({ assets: [sampleUserAAsset] })
    expect(
      store?.getReceipt('user-a', sampleUserAAsset.asset_id, sampleUserAAsset.version_id),
    ).toEqual(sampleUserAAsset)

    const authorizedHref = getStorageAssetHref(sampleUserAAsset, { action: 'original' })

    // Owner user-a receives a 307 signed Smart CDN redirect.
    const authorizedResponse = await getMedia(
      new Request(`https://app.example.test${authorizedHref}`),
    )
    expect(authorizedResponse.status).toBe(307)
    const location = authorizedResponse.headers.get('location')
    expect(location).toContain(sampleUserAAsset.workspace)
    expect(location).toContain(sampleUserAAsset.asset_id)
    expect(location).toContain('sig=')

    // Cross-user read attempt: user-b gets 404 for user-a's asset.
    mockState.getSessionUserIdOverride = () => 'user-b'
    const crossUserReadResponse = await getMedia(
      new Request(`https://app.example.test${authorizedHref}`),
    )
    expect(crossUserReadResponse.status).toBe(404)

    // Unknown asset returns 404 even for user-a.
    mockState.getSessionUserIdOverride = () => 'user-a'
    const unknownHref = getStorageAssetHref(
      {
        ...sampleUserAAsset,
        asset_id: `${'C'.repeat(21)}A`,
      },
      { action: 'original' },
    )
    const unknownResponse = await getMedia(new Request(`https://app.example.test${unknownHref}`))
    expect(unknownResponse.status).toBe(404)
  })

  it('renders Uploader.tsx and app/page.tsx cleanly on the server', async () => {
    const { Uploader } = await import('../examples/onboarding/nextjs/app/components/Uploader.tsx')
    const { default: Page } = await import('../examples/onboarding/nextjs/app/page.tsx')

    const uploaderHtml = renderToStaticMarkup(createElement(Uploader))
    expect(uploaderHtml).toContain('<input type="file" accept="image/*"')

    const pageHtml = renderToStaticMarkup(createElement(Page))
    expect(pageHtml).toContain('<h1>Upload an image</h1>')
    expect(pageHtml).toContain('<input type="file" accept="image/*"')
  })
})
