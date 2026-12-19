/** Canonical onboarding defaults shared by the CLI, docs, and agent skills. */
export const ONBOARDING_DEFAULTS = {
  cliCommand: 'npx -y transloadit onboard init',
  headlessCliCommand: 'transloadit onboard init --headless --json',
  storageRobot: '/transloadit/store',
  defaultStoragePrefix: 'onboard/',
  envVars: ['TRANSLOADIT_KEY', 'TRANSLOADIT_SECRET', 'TRANSLOADIT_WORKSPACE'],
  recommendedSkills: [
    'transloadit',
    'docs-transloadit-robots',
    'integrate-asset-delivery-with-transloadit-smartcdn-in-nextjs',
    'integrate-uppy-transloadit-s3-uploading-to-nextjs',
  ],
  recommendedCommands: [
    'transloadit onboard init --headless --json',
    'transloadit storage store <file> <prefix/> --hashed --json',
    'transloadit docs robots get /transloadit/store --json',
    'transloadit assemblies create --steps <file> --input <file>',
  ],
  viewerPackage: '@transloadit/viewer',
  mediaRoute: '/api/transloadit/media',
  skillsManifestFile: '.agents/transloadit-onboarding.json',
} as const

export interface OnboardingQuickstartFile {
  readonly path: string
  readonly language: 'ts' | 'tsx'
  readonly code: string
}

/**
 * Minimal Next.js App Router + `/transloadit/store` + `@transloadit/viewer` recipe.
 * Kept intentionally tiny (<=42 non-empty lines across all three files).
 */
export const ONBOARDING_NEXTJS_QUICKSTART_FILES: readonly [
  OnboardingQuickstartFile,
  OnboardingQuickstartFile,
  OnboardingQuickstartFile,
] = [
  {
    path: 'lib/transloadit.ts',
    language: 'ts',
    code: [
      "import { Transloadit } from '@transloadit/node'",
      '',
      'const reqEnv = (name: string) => {',
      '  const value = process.env[name]',
      '  if (!value) throw new Error(`Missing required server env var: ${name}`)',
      '  return value',
      '}',
      'export const transloaditConfig = {',
      "  authKey: reqEnv('TRANSLOADIT_KEY'),",
      "  authSecret: reqEnv('TRANSLOADIT_SECRET'),",
      "  workspace: reqEnv('TRANSLOADIT_WORKSPACE'),",
      '}',
      'const transloadit = new Transloadit(transloaditConfig)',
      '',
      'export async function uploadResizedWebp(userId: string, file: File) {',
      '  const upload = transloadit.createAssembly({',
      '    uploads: { file: new Uint8Array(await file.arrayBuffer()) },',
      '    waitForCompletion: true,',
      '    params: {',
      '      steps: {',
      "        resized: { robot: '/image/resize', use: ':original', width: 640, format: 'webp' },",
      "        stored: { robot: '/transloadit/store', use: 'resized', path: `uploads/${userId}/${crypto.randomUUID()}.webp` },",
      '      },',
      '    },',
      '  })',
      '  await upload',
      '  const [stored] = await transloadit.getStoredAssemblyResults({ assemblyId: upload.assemblyId, workspace: transloaditConfig.workspace })',
      '  return stored?.asset ?? null',
      '}',
    ].join('\n'),
  },
  {
    path: 'app/api/transloadit/media/route.ts',
    language: 'ts',
    code: [
      "import { createStorageRoute } from '@transloadit/viewer/server'",
      "import { transloaditConfig } from '@/lib/transloadit'",
      '',
      'export const { GET, HEAD } = createStorageRoute({',
      '  ...transloaditConfig,',
      '  // Replace with your session + DB lookup for (request, asset_id, version_id, action).',
      "  // Return the user's saved StorageAssetReceipt, or null to deny with 404.",
      '  authorizeAsset: async ({ request: _request, asset_id: _assetId, version_id: _versionId, action: _action }) => null,',
      '})',
    ].join('\n'),
  },
  {
    path: 'components/UploadedImage.tsx',
    language: 'tsx',
    code: [
      "import type { StorageAssetReceipt } from '@transloadit/viewer/react'",
      "import { getStorageAssetHref } from '@transloadit/viewer/react'",
      "import { Viewer } from '@transloadit/viewer/react/viewer'",
      '',
      'export function UploadedImage({ asset, alt }: { asset: StorageAssetReceipt; alt: string }) {',
      '  return <Viewer kind="image" src={getStorageAssetHref(asset, { action: \'original\' })} alt={alt} />',
      '}',
    ].join('\n'),
  },
] as const

/** Combined copy-pastable Next.js App Router quickstart snippet. */
export const ONBOARDING_NEXTJS_QUICKSTART_SNIPPET: string = ONBOARDING_NEXTJS_QUICKSTART_FILES.map(
  ({ path, code }) => `// ${path}\n${code}`,
).join('\n\n')

/** Renders the canonical Next.js + `/transloadit/store` + `@transloadit/viewer` quickstart Markdown. */
export function renderOnboardingQuickstartMarkdown(): string {
  const [uploadFile, routeFile, viewerFile] = ONBOARDING_NEXTJS_QUICKSTART_FILES

  return [
    '## Quickstart: Next.js App Router + `/transloadit/store` + `@transloadit/viewer`',
    '',
    'Zero AWS/S3/IAM setup required. Authenticate and verify Storage once:',
    '',
    '```bash',
    ONBOARDING_DEFAULTS.cliCommand,
    `npm install @transloadit/node ${ONBOARDING_DEFAULTS.viewerPackage}`,
    '```',
    '',
    `Set server-only environment variables: ${ONBOARDING_DEFAULTS.envVars.map((name) => `\`${name}\``).join(', ')}.`,
    'Keep `TRANSLOADIT_SECRET` strictly server-side (never expose it in `NEXT_PUBLIC_*` or browser code).',
    '',
    `### 1. Upload, resize, and store (\`${uploadFile.path}\`)`,
    '',
    `Provide an explicit destination \`path\` on \`${ONBOARDING_DEFAULTS.storageRobot}\`, bind the upload to the signed-in user, and persist the verified \`.asset\` receipt returned by \`getStoredAssemblyResults()\` — never store temporary \`ssl_url\` values (they expire and may be \`null\` for private/unsigned assets).`,
    '',
    `\`\`\`${uploadFile.language}`,
    uploadFile.code,
    '```',
    '',
    `### 2. Authorize private delivery (\`${routeFile.path}\`)`,
    '',
    'Export `GET` and `HEAD` from `createStorageRoute`. Return the permitted receipt from `authorizeAsset`, or `null` to deny with `404`; `createStorageRoute` issues short-lived signed Smart CDN `307` redirects automatically.',
    '',
    `\`\`\`${routeFile.language}`,
    routeFile.code,
    '```',
    '',
    `### 3. Render in React (\`${viewerFile.path}\`)`,
    '',
    `\`getStorageAssetHref(asset, { action: 'original' })\` targets \`${ONBOARDING_DEFAULTS.mediaRoute}\` to render the stored WebP unchanged. For responsive previews when receipt \`width\` and \`height\` are saved, \`<Image src={asset} alt={alt} />\` from \`${ONBOARDING_DEFAULTS.viewerPackage}/react\` is even shorter.`,
    '',
    `\`\`\`${viewerFile.language}`,
    viewerFile.code,
    '```',
  ].join('\n')
}

/**
 * Deterministic drift-detection fingerprint for the rendered onboarding quickstart.
 * Uses 64-bit FNV-1a so this module stays 100% dependency-free across Node, edge, and browser runtimes.
 */
export function renderOnboardingQuickstartHash(
  content: string = renderOnboardingQuickstartMarkdown(),
): string {
  let hash = 0xcbf29ce484222325n
  for (const byte of new TextEncoder().encode(content)) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n)
  }
  return `fnv1a64:${hash.toString(16).padStart(16, '0')}`
}
