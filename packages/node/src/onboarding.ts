import { ONBOARDING_SNIPPETS } from './generated/onboarding.ts'

export { ONBOARDING_SNIPPETS, type OnboardingSnippetId } from './generated/onboarding.ts'

export const ONBOARDING_DEFAULTS = {
  storageRobot: '/transloadit/store',
  probeStoragePrefix: 'onboard/',
  appStoragePrefix: 'uploads/',
  imageWidth: 640,
  imageFormat: 'webp',
  videoPreset: 'web/mp4/720p',
  videoFormat: 'mp4',
  mediaRoute: '/api/transloadit/media',
  fullStackExampleUrl: 'https://github.com/transloadit/convex/tree/main/example',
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
} as const

export type OnboardingFrameworkId = 'nextjs' | 'node'
export type OnboardingUseCaseId = 'image' | 'video' | 'document' | 'audio' | 'ai-bgremove'
export type OnboardingUploaderId = 'native' | 'uppy-dashboard'

export type OnboardingGuideRequest =
  | {
      readonly framework: 'nextjs'
      readonly useCase: 'image' | 'video'
      readonly uploader?: OnboardingUploaderId
    }
  | {
      readonly framework: 'nextjs'
      readonly useCase: 'document' | 'audio' | 'ai-bgremove'
      readonly uploader?: 'uppy-dashboard'
    }
  | {
      readonly framework: 'node'
      readonly useCase: 'image' | 'video'
      readonly uploader?: never
    }

export interface OnboardingGuideFile {
  readonly path: string
  readonly language: 'ts' | 'tsx' | 'css'
  readonly content: string
}

export interface OnboardingGuide {
  readonly id: string
  readonly framework: OnboardingFrameworkId
  readonly useCase: OnboardingUseCaseId
  readonly uploader: OnboardingUploaderId | null
  readonly title: string
  readonly summary: string
  readonly dependencies: readonly string[]
  readonly installCommand: string
  readonly envVars: readonly string[]
  readonly files: readonly OnboardingGuideFile[]
  readonly runSnippet?: string
  readonly guardrails: readonly string[]
}

const ENV_VARS = ['TRANSLOADIT_KEY', 'TRANSLOADIT_SECRET', 'TRANSLOADIT_WORKSPACE'] as const

const ENV_BLOCK = [
  'TRANSLOADIT_KEY=your-auth-key',
  'TRANSLOADIT_SECRET=your-auth-secret',
  'TRANSLOADIT_WORKSPACE=your-workspace-slug',
].join('\n')

const NEXTJS_GUARDRAILS = [
  `**Zero-config Storage:** \`${ONBOARDING_DEFAULTS.storageRobot}\` stores outputs in Transloadit Storage out of the box—no AWS, S3 bucket, or IAM policy setup is needed.`,
  '**Owner-bound authorization:** Authenticate the current user in `getSessionUserId` before signing upload options, registering verified receipts under `uploads/<userId>/`, or authorizing media reads.',
  '**Serverless persistence:** The in-memory `Map` in `lib/receiptStore.ts` is for single-process local development only. Persist receipts in a database (Postgres, SQLite, Convex, etc.) before deploying to serverless or multi-instance hosting.',
  '**Browser-direct uploads:** Sign Assembly instructions on the server and upload directly from Uppy to Transloadit. Never proxy or buffer uploaded bytes through a Next.js API route.',
  '**Secretless builds:** Read `TRANSLOADIT_KEY`, `TRANSLOADIT_SECRET`, and `TRANSLOADIT_WORKSPACE` lazily inside request handlers (and use `createNextStorageRoute`) so `next build` succeeds without secrets.',
  '**Server-verified receipts:** Always call `client.getStoredAssemblyResults` on the server after completion instead of trusting client-submitted asset metadata.',
  "**Polished UI & UX states:** Keep all five states visible (idle, uploading with progress, processing/verifying, framed result preview, and readable error with retry) and adapt `Uploader.module.css` to match your app's design system (e.g. Tailwind).",
  `**Full-stack reference app:** See the Wedding Gallery example at ${ONBOARDING_DEFAULTS.fullStackExampleUrl}.`,
] as const

const NODE_GUARDRAILS = [
  `**Zero-config Storage:** \`${ONBOARDING_DEFAULTS.storageRobot}\` stores outputs in Transloadit Storage out of the box—no AWS, S3 bucket, or IAM policy setup is needed.`,
  '**Server-verified receipts:** Always call `client.getStoredAssemblyResults` after Assembly completion and sign delivery URLs with `client.getStoredAssetUrl`.',
  '**Keep secrets server-side:** Load `TRANSLOADIT_KEY`, `TRANSLOADIT_SECRET`, and `TRANSLOADIT_WORKSPACE` from environment variables only.',
] as const

function codeBlock(language: string, code: string): string {
  return `\`\`\`${language}\n${code}\n\`\`\``
}

interface NextjsRecipeSpec {
  readonly assemblyOptions: string
  readonly uploader: string
  readonly page: string
  readonly title: string
  readonly summary: string
}

function getNextjsRecipeSpec(
  useCase: OnboardingUseCaseId,
  uploader: OnboardingUploaderId,
): NextjsRecipeSpec {
  const isUppy = uploader === 'uppy-dashboard'
  switch (useCase) {
    case 'image':
      return {
        assemblyOptions: ONBOARDING_SNIPPETS.nextjsAssemblyOptionsRoute,
        uploader: isUppy
          ? ONBOARDING_SNIPPETS.nextjsUppyUploader
          : ONBOARDING_SNIPPETS.nextjsUploader,
        page: ONBOARDING_SNIPPETS.nextjsPage,
        title: isUppy
          ? 'Transloadit Next.js App Router + Uppy Dashboard Quickstart'
          : 'Transloadit Next.js App Router Quickstart',
        summary: `Upload files directly from the browser to Transloadit, store outputs in zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\` (no AWS, S3, or IAM setup required), and serve authorized private assets through \`${ONBOARDING_DEFAULTS.mediaRoute}\`.`,
      }
    case 'video':
      return {
        assemblyOptions: ONBOARDING_SNIPPETS.nextjsVideoAssemblyOptionsRoute,
        uploader: isUppy
          ? ONBOARDING_SNIPPETS.nextjsUppyVideoUploader
          : ONBOARDING_SNIPPETS.nextjsVideoUploader,
        page: ONBOARDING_SNIPPETS.nextjsVideoPage,
        title: `Transloadit ${isUppy ? 'Uppy Dashboard' : 'Next.js App Router'} Video Quickstart`,
        summary: `Upload videos directly from the browser to Transloadit, encode web-playable MP4s with \`/video/encode\` (\`${ONBOARDING_DEFAULTS.videoPreset}\`), store outputs in zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\` (no AWS, S3, or IAM setup required), and play authorized private videos through \`${ONBOARDING_DEFAULTS.mediaRoute}\`.`,
      }
    case 'document':
      return {
        assemblyOptions: ONBOARDING_SNIPPETS.nextjsDocumentAssemblyOptionsRoute,
        uploader: ONBOARDING_SNIPPETS.nextjsUppyDocumentUploader,
        page: ONBOARDING_SNIPPETS.nextjsDocumentPage,
        title: 'Transloadit Uppy Dashboard PDF Page Previews Quickstart',
        summary: `Upload PDF documents directly from the browser to Transloadit, render up to 6 PNG page thumbnails with \`/document/thumbs\`, store them in zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\` (no AWS, S3, or IAM setup required), and display authorized previews through \`${ONBOARDING_DEFAULTS.mediaRoute}\`.`,
      }
    case 'audio':
      return {
        assemblyOptions: ONBOARDING_SNIPPETS.nextjsAudioAssemblyOptionsRoute,
        uploader: ONBOARDING_SNIPPETS.nextjsUppyAudioUploader,
        page: ONBOARDING_SNIPPETS.nextjsAudioPage,
        title: 'Transloadit Uppy Dashboard Audio & Waveform Quickstart',
        summary: `Upload audio directly from the browser to Transloadit, encode an MP3 with \`/audio/encode\` and generate a waveform PNG with \`/audio/waveform\` in a single Assembly, store both in zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\`, and serve them privately through \`${ONBOARDING_DEFAULTS.mediaRoute}\`.`,
      }
    case 'ai-bgremove':
      return {
        assemblyOptions: ONBOARDING_SNIPPETS.nextjsBgRemoveAssemblyOptionsRoute,
        uploader: ONBOARDING_SNIPPETS.nextjsUppyBgRemoveUploader,
        page: ONBOARDING_SNIPPETS.nextjsBgRemovePage,
        title: 'Transloadit Uppy Dashboard AI Background Removal Quickstart',
        summary: `Upload photos directly from the browser to Transloadit, remove backgrounds into transparent PNG cutouts with \`/image/bgremove\`, store results in zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\` (no AWS, S3, or IAM setup required), and serve them privately through \`${ONBOARDING_DEFAULTS.mediaRoute}\`.`,
      }
  }
}

function buildNextjsGuide(
  useCase: OnboardingUseCaseId,
  uploader: OnboardingUploaderId,
): OnboardingGuide {
  const isUppy = uploader === 'uppy-dashboard'
  const dependencies = isUppy
    ? [
        '@transloadit/node',
        '@transloadit/viewer',
        '@uppy/core',
        '@uppy/dashboard',
        '@uppy/transloadit',
      ]
    : ['@transloadit/node', '@transloadit/viewer', '@uppy/core', '@uppy/transloadit']
  const recipe = getNextjsRecipeSpec(useCase, uploader)

  return {
    id: `nextjs-${useCase}-${uploader}`,
    framework: 'nextjs',
    useCase,
    uploader,
    title: recipe.title,
    summary: recipe.summary,
    dependencies,
    installCommand: `npm install ${dependencies.join(' ')}`,
    envVars: ENV_VARS,
    files: [
      {
        path: 'lib/receiptStore.ts',
        language: 'ts',
        content: ONBOARDING_SNIPPETS.nextjsReceiptStore,
      },
      {
        path: 'app/api/transloadit/assembly-options/route.ts',
        language: 'ts',
        content: recipe.assemblyOptions,
      },
      {
        path: 'app/api/transloadit/receipts/route.ts',
        language: 'ts',
        content: ONBOARDING_SNIPPETS.nextjsReceiptsRoute,
      },
      {
        path: 'app/api/transloadit/media/route.ts',
        language: 'ts',
        content: ONBOARDING_SNIPPETS.nextjsMediaRoute,
      },
      { path: 'app/components/Uploader.tsx', language: 'tsx', content: recipe.uploader },
      {
        path: 'app/components/Uploader.module.css',
        language: 'css',
        content: ONBOARDING_SNIPPETS.nextjsUploaderStyles,
      },
      { path: 'app/page.tsx', language: 'tsx', content: recipe.page },
    ],
    guardrails: NEXTJS_GUARDRAILS,
  }
}

function buildNodeGuide(useCase: 'image' | 'video'): OnboardingGuide {
  const isVideo = useCase === 'video'
  const dependencies = ['@transloadit/node']
  const serverCode = isVideo
    ? ONBOARDING_SNIPPETS.serverVideoUpload
    : ONBOARDING_SNIPPETS.serverUpload

  return {
    id: `node-${useCase}`,
    framework: 'node',
    useCase,
    uploader: null,
    title: isVideo
      ? 'Transloadit Node.js Server / CLI Video Quickstart'
      : 'Transloadit Node.js Server / CLI Quickstart',
    summary: isVideo
      ? `Encode a local video to web MP4 (\`${ONBOARDING_DEFAULTS.videoPreset}\`) and store it in zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\` (no AWS, S3, or IAM setup required), verify the stored receipt with \`getStoredAssemblyResults\`, and sign a delivery URL with \`getStoredAssetUrl\`.`
      : `Resize and store an image in zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\` (no AWS, S3, or IAM setup required), verify the stored receipt with \`getStoredAssemblyResults\`, and sign a delivery URL with \`getStoredAssetUrl\`.`,
    dependencies,
    installCommand: `npm install ${dependencies.join(' ')}`,
    envVars: ENV_VARS,
    files: [{ path: 'upload.ts', language: 'ts', content: serverCode }],
    runSnippet: isVideo
      ? "const { asset, url } = await uploadAndStoreVideo('./clip.mp4')"
      : "const { asset, url } = await uploadAndStoreImage('./photo.jpg')",
    guardrails: NODE_GUARDRAILS,
  }
}

/** Return the structured, compiled onboarding guide for a framework and use-case selection. */
export function getOnboardingGuide(request: OnboardingGuideRequest): OnboardingGuide {
  const { framework, useCase } = request
  if (framework === 'node') {
    if (useCase !== 'image' && useCase !== 'video') {
      throw new RangeError(
        `Unsupported onboarding guide combination: framework="node", useCase="${String(useCase)}"`,
      )
    }
    return buildNodeGuide(useCase)
  }
  if (framework !== 'nextjs') {
    throw new RangeError(`Unsupported onboarding framework: "${String(framework)}"`)
  }
  const supportsNative = useCase === 'image' || useCase === 'video'
  const uploader: OnboardingUploaderId =
    request.uploader ?? (supportsNative ? 'native' : 'uppy-dashboard')
  if (
    useCase !== 'image' &&
    useCase !== 'video' &&
    useCase !== 'document' &&
    useCase !== 'audio' &&
    useCase !== 'ai-bgremove'
  ) {
    throw new RangeError(`Unsupported onboarding useCase: "${String(useCase)}"`)
  }
  if (uploader !== 'native' && uploader !== 'uppy-dashboard') {
    throw new RangeError(`Unsupported onboarding uploader: "${String(uploader)}"`)
  }
  if (!supportsNative && uploader !== 'uppy-dashboard') {
    throw new RangeError(
      `Unsupported onboarding guide combination: framework="nextjs", useCase="${useCase}", uploader="${uploader}" (requires "uppy-dashboard")`,
    )
  }
  return buildNextjsGuide(useCase, uploader)
}

/** All nine compiled onboarding guide combinations in deterministic order. */
export const ONBOARDING_GUIDES: readonly OnboardingGuide[] = [
  getOnboardingGuide({ framework: 'nextjs', useCase: 'image', uploader: 'native' }),
  getOnboardingGuide({ framework: 'nextjs', useCase: 'image', uploader: 'uppy-dashboard' }),
  getOnboardingGuide({ framework: 'nextjs', useCase: 'video', uploader: 'native' }),
  getOnboardingGuide({ framework: 'nextjs', useCase: 'video', uploader: 'uppy-dashboard' }),
  getOnboardingGuide({ framework: 'nextjs', useCase: 'document', uploader: 'uppy-dashboard' }),
  getOnboardingGuide({ framework: 'nextjs', useCase: 'audio', uploader: 'uppy-dashboard' }),
  getOnboardingGuide({ framework: 'nextjs', useCase: 'ai-bgremove', uploader: 'uppy-dashboard' }),
  getOnboardingGuide({ framework: 'node', useCase: 'image' }),
  getOnboardingGuide({ framework: 'node', useCase: 'video' }),
]

function isOnboardingGuide(
  input: OnboardingGuide | OnboardingGuideRequest,
): input is OnboardingGuide {
  return 'files' in input
}

function renderFilesMarkdown(files: readonly OnboardingGuideFile[]): string[] {
  const lines: string[] = []
  for (const [index, file] of files.entries()) {
    if (index > 0) lines.push('')
    lines.push(`### \`${file.path}\``, '', codeBlock(file.language, file.content))
  }
  return lines
}

/** Render any onboarding guide or guide request as standalone Markdown (shared by docs, skills, and llms.txt). */
export function renderOnboardingGuideMarkdown(
  guideOrRequest: OnboardingGuide | OnboardingGuideRequest,
): string {
  const guide = isOnboardingGuide(guideOrRequest)
    ? guideOrRequest
    : getOnboardingGuide(guideOrRequest)

  if (guide.framework === 'node') {
    const file = guide.files[0]
    return [
      `# ${guide.title}`,
      '',
      guide.summary,
      '',
      '## 1. Authenticate and verify Storage',
      '',
      codeBlock('bash', 'npx -y transloadit onboard init'),
      '',
      '## 2. Install `@transloadit/node` and set environment variables',
      '',
      codeBlock('bash', guide.installCommand),
      '',
      codeBlock('env', ENV_BLOCK),
      '',
      '## 3. Upload, store, and sign a delivery URL',
      '',
      codeBlock(file?.language ?? 'ts', file?.content ?? ''),
      '',
      guide.useCase === 'video'
        ? 'Invoke the helper with a local video path:'
        : 'Invoke the helper with a local image path:',
      '',
      codeBlock('ts', guide.runSnippet ?? ''),
    ].join('\n')
  }

  return [
    `# ${guide.title}`,
    '',
    guide.summary,
    '',
    '## 1. Authenticate and verify Storage',
    '',
    codeBlock('bash', 'npx -y transloadit onboard init'),
    '',
    '## 2. Install packages and configure environment variables',
    '',
    codeBlock('bash', guide.installCommand),
    '',
    'Set these server-only environment variables (never expose `TRANSLOADIT_SECRET` to the browser):',
    '',
    codeBlock('env', ENV_BLOCK),
    '',
    '## 3. Add the App Router files',
    '',
    ...renderFilesMarkdown(guide.files),
    '',
    '## 4. Key guardrails',
    '',
    ...guide.guardrails.map((item) => `- ${item}`),
  ].join('\n')
}

/** Concise Next.js App Router quickstart: browser-direct upload, /transloadit/store, and Viewer delivery. */
export function renderOnboardingNextjsMarkdown(): string {
  return renderOnboardingGuideMarkdown({
    framework: 'nextjs',
    useCase: 'image',
    uploader: 'native',
  })
}

/** Concise Node.js server, CLI, or agent script quickstart using @transloadit/node. */
export function renderOnboardingServerMarkdown(): string {
  return renderOnboardingGuideMarkdown({ framework: 'node', useCase: 'image' })
}

/** Compact unified quickstart suitable for llms.txt and agent prompts. */
export function renderOnboardingQuickstartMarkdown(): string {
  const nextjsGuide = getOnboardingGuide({
    framework: 'nextjs',
    useCase: 'image',
    uploader: 'native',
  })

  return [
    '# Transloadit Onboarding Quickstart',
    '',
    `Start with \`npx -y transloadit onboard init\` to authenticate and verify zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\` Storage (no AWS/S3/IAM credentials needed).`,
    '',
    'Required server environment variables: `TRANSLOADIT_KEY`, `TRANSLOADIT_SECRET`, `TRANSLOADIT_WORKSPACE`.',
    '',
    '## Server / CLI / Agent Script (`@transloadit/node`)',
    '',
    codeBlock('ts', ONBOARDING_SNIPPETS.serverUpload),
    '',
    `## Next.js App Router (\`@uppy/transloadit\` + \`${ONBOARDING_DEFAULTS.storageRobot}\` + \`@transloadit/viewer/next\`)`,
    '',
    ...renderFilesMarkdown(nextjsGuide.files),
    '',
    '## Guardrails & Full-Stack Example',
    '',
    `- Default storage robot: \`${ONBOARDING_DEFAULTS.storageRobot}\` (no AWS/S3/IAM required).`,
    '- Enforce owner-bound session authorization across `assembly-options`, `receipts`, and `media` routes.',
    '- Replace the local single-process `Map` receipt store with a database (Postgres, SQLite, Convex, etc.) in serverless or multi-instance deployments.',
    '- Upload directly from the browser via Uppy; never proxy file bytes through Next.js API routes.',
    '- Resolve credentials lazily inside request handlers and `createNextStorageRoute` so `next build` works without secrets.',
    '- Verify completed Assemblies server-side with `client.getStoredAssemblyResults` before persisting receipts.',
    `- Full-stack Wedding Gallery example: ${ONBOARDING_DEFAULTS.fullStackExampleUrl}`,
  ].join('\n')
}
