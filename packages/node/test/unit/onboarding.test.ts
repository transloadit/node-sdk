import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { describe, expect, test } from 'vitest'

import {
  ONBOARDING_DEFAULTS,
  ONBOARDING_NEXTJS_QUICKSTART_FILES,
  ONBOARDING_NEXTJS_QUICKSTART_SNIPPET,
  renderOnboardingQuickstartHash,
  renderOnboardingQuickstartMarkdown,
} from '../../src/onboarding.ts'

const execFileAsync = promisify(execFile)
const currentDir = dirname(fileURLToPath(import.meta.url))
const nodePkgRoot = resolve(currentDir, '../..')
const repoRoot = resolve(nodePkgRoot, '../..')

describe('@transloadit/node/onboarding', () => {
  test('is 100% dependency-free with zero runtime imports or requires', async () => {
    const source = await readFile(join(nodePkgRoot, 'src/onboarding.ts'), 'utf8')
    expect(source).not.toMatch(/^\s*import\b/m)
    expect(source).not.toMatch(/^\s*export\b[^\n]*\bfrom\s+['"]/m)
    expect(source).not.toMatch(/\brequire\s*\(/)
    expect(source).not.toMatch(/\bimport\s*\(/)

    const pkg = JSON.parse(await readFile(join(nodePkgRoot, 'package.json'), 'utf8')) as {
      exports?: Record<string, unknown>
    }
    expect(pkg.exports?.['./onboarding']).toEqual({
      types: './dist/onboarding.d.ts',
      default: './dist/onboarding.js',
    })
  })

  test('exposes canonical defaults, compact (<35 LoC) quickstart, and deterministic drift hash', () => {
    expect(ONBOARDING_DEFAULTS).toMatchObject({
      cliCommand: 'npx -y transloadit onboard init',
      storageRobot: '/transloadit/store',
      envVars: ['TRANSLOADIT_KEY', 'TRANSLOADIT_SECRET', 'TRANSLOADIT_WORKSPACE'],
      viewerPackage: '@transloadit/viewer',
      mediaRoute: '/api/transloadit/media',
    })

    const nonEmptyCodeLines = ONBOARDING_NEXTJS_QUICKSTART_FILES.flatMap((file) =>
      file.code.split('\n').filter((line) => line.trim() !== ''),
    )
    expect(nonEmptyCodeLines.length).toBeLessThan(35)

    for (const file of ONBOARDING_NEXTJS_QUICKSTART_FILES) {
      expect(ONBOARDING_NEXTJS_QUICKSTART_SNIPPET).toContain(`// ${file.path}\n${file.code}`)
    }

    const markdown = renderOnboardingQuickstartMarkdown()
    for (const file of ONBOARDING_NEXTJS_QUICKSTART_FILES) {
      expect(markdown).toContain(file.code)
    }
    expect(markdown).toContain('Zero AWS/S3/IAM setup required')
    expect(markdown).toContain('TRANSLOADIT_SECRET')
    expect(markdown).toContain('strictly server-side')
    expect(markdown).toContain('ssl_url')
    expect(markdown).toContain('`null`')
    expect(markdown).toContain('getStoredAssemblyResults')
    expect(markdown).toContain('createStorageRoute')
    expect(markdown).toContain('authorizeAsset')
    expect(markdown).toContain('getStorageAssetHref')
    expect(markdown).toContain('<Viewer')

    const hash = renderOnboardingQuickstartHash()
    expect(hash).toMatch(/^fnv1a64:[0-9a-f]{16}$/)
    expect(renderOnboardingQuickstartHash(markdown)).toBe(hash)
    expect(renderOnboardingQuickstartHash(`${markdown}\n`)).not.toBe(hash)
  })

  test('quickstart imports exist in package exports and typecheck strictly against @transloadit/node and @transloadit/viewer', async () => {
    const nodePkg = JSON.parse(await readFile(join(nodePkgRoot, 'package.json'), 'utf8')) as {
      exports: Record<string, unknown>
    }
    const viewerPkg = JSON.parse(
      await readFile(join(repoRoot, 'packages/img/package.json'), 'utf8'),
    ) as {
      name: string
      exports: Record<string, unknown>
    }

    expect(viewerPkg.name).toBe(ONBOARDING_DEFAULTS.viewerPackage)
    expect(nodePkg.exports).toHaveProperty('.')
    expect(nodePkg.exports).toHaveProperty('./onboarding')
    expect(viewerPkg.exports).toHaveProperty('./server')
    expect(viewerPkg.exports).toHaveProperty('./react')
    expect(viewerPkg.exports).toHaveProperty('./react/viewer')

    const tempDir = await mkdtemp(join(tmpdir(), 'transloadit-onboarding-tsc-'))
    try {
      for (const file of ONBOARDING_NEXTJS_QUICKSTART_FILES) {
        const dest = join(tempDir, file.path)
        await mkdir(dirname(dest), { recursive: true })
        await writeFile(dest, `${file.code}\n`, 'utf8')
      }

      const stubAssetsPath = join(tempDir, 'lib/assets.ts')
      await mkdir(dirname(stubAssetsPath), { recursive: true })
      await writeFile(
        stubAssetsPath,
        [
          "import type { StorageAction, StorageAssetReceipt } from '@transloadit/viewer/server'",
          '',
          'export async function findAuthorizedAsset(',
          '  _request: Request,',
          '  _query: { asset_id: string; version_id: string; action: StorageAction },',
          '): Promise<StorageAssetReceipt | null> {',
          '  return null',
          '}',
          '',
        ].join('\n'),
        'utf8',
      )

      const glueCheckPath = join(tempDir, 'app/verify-end-to-end.tsx')
      await writeFile(
        glueCheckPath,
        [
          "import { GET, HEAD } from './api/transloadit/media/route'",
          "import { UploadedImage } from './components/UploadedImage'",
          "import { uploadResizedWebp } from './lib/upload'",
          '',
          'export async function verifyEndToEndTypes(userId: string, file: File, request: Request) {',
          '  const asset = await uploadResizedWebp(userId, file)',
          '  const getResponse: Promise<Response> = GET(request)',
          '  const headResponse: Promise<Response> = HEAD(request)',
          '  void getResponse',
          '  void headResponse',
          '  return asset ? <UploadedImage asset={asset} alt="Uploaded" /> : null',
          '}',
          '',
        ].join('\n'),
        'utf8',
      )

      const tsconfigPath = join(tempDir, 'tsconfig.json')
      await writeFile(
        tsconfigPath,
        JSON.stringify(
          {
            compilerOptions: {
              strict: true,
              noEmit: true,
              target: 'ES2022',
              lib: ['ES2022', 'DOM'],
              module: 'ESNext',
              moduleResolution: 'Bundler',
              jsx: 'react-jsx',
              skipLibCheck: true,
              allowImportingTsExtensions: true,
              typeRoots: [join(repoRoot, 'node_modules/@types')],
              paths: {
                '@/*': ['./*'],
                '@transloadit/node': [join(nodePkgRoot, 'src/Transloadit.ts')],
                '@transloadit/node/onboarding': [join(nodePkgRoot, 'src/onboarding.ts')],
                '@transloadit/viewer/server': [join(repoRoot, 'packages/img/src/server.ts')],
                '@transloadit/viewer/react': [join(repoRoot, 'packages/img/src/react.tsx')],
                '@transloadit/viewer/react/viewer': [join(repoRoot, 'packages/img/src/viewer.tsx')],
                react: [join(repoRoot, 'node_modules/@types/react/index.d.ts')],
                'react/jsx-runtime': [join(repoRoot, 'node_modules/@types/react/jsx-runtime.d.ts')],
              },
            },
            include: [
              'app/**/*',
              'lib/**/*',
              join(nodePkgRoot, 'src/alphalib/typings/json-to-ast.d.ts'),
            ],
          },
          null,
          2,
        ),
        'utf8',
      )

      const tscBin = join(repoRoot, 'node_modules/typescript/bin/tsc')
      try {
        await execFileAsync(process.execPath, [tscBin, '--noEmit', '-p', tsconfigPath], {
          cwd: tempDir,
        })
      } catch (error: unknown) {
        const execError = error as { stdout?: string; stderr?: string; message?: string }
        throw new Error(
          `Quickstart failed TypeScript check:\n${execError.stdout ?? ''}\n${execError.stderr ?? ''}`,
          { cause: error },
        )
      }
    } finally {
      await rm(tempDir, { recursive: true, force: true })
    }
  }, 30_000)
})
