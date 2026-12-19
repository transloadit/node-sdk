import { ONBOARDING_SNIPPETS } from './generated/onboarding.ts'

export { ONBOARDING_SNIPPETS, type OnboardingSnippetId } from './generated/onboarding.ts'

export const ONBOARDING_DEFAULTS = {
  storageRobot: '/transloadit/store',
  probeStoragePrefix: 'onboard/',
  appStoragePrefix: 'uploads/',
  imageWidth: 640,
  imageFormat: 'webp',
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

function codeBlock(language: string, code: string): string {
  return `\`\`\`${language}\n${code}\n\`\`\``
}

function renderNextjsFilesMarkdown(): string[] {
  return [
    '### `lib/receiptStore.ts`',
    '',
    codeBlock('ts', ONBOARDING_SNIPPETS.nextjsReceiptStore),
    '',
    '### `app/api/transloadit/assembly-options/route.ts`',
    '',
    codeBlock('ts', ONBOARDING_SNIPPETS.nextjsAssemblyOptionsRoute),
    '',
    '### `app/api/transloadit/receipts/route.ts`',
    '',
    codeBlock('ts', ONBOARDING_SNIPPETS.nextjsReceiptsRoute),
    '',
    '### `app/api/transloadit/media/route.ts`',
    '',
    codeBlock('ts', ONBOARDING_SNIPPETS.nextjsMediaRoute),
    '',
    '### `app/components/Uploader.tsx`',
    '',
    codeBlock('tsx', ONBOARDING_SNIPPETS.nextjsUploader),
    '',
    '### `app/page.tsx`',
    '',
    codeBlock('tsx', ONBOARDING_SNIPPETS.nextjsPage),
  ]
}

/** Concise Next.js App Router quickstart: browser-direct upload, /transloadit/store, and Viewer delivery. */
export function renderOnboardingNextjsMarkdown(): string {
  return [
    '# Transloadit Next.js App Router Quickstart',
    '',
    `Upload files directly from the browser to Transloadit, store outputs in zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\` (no AWS, S3, or IAM setup required), and serve authorized private assets through \`${ONBOARDING_DEFAULTS.mediaRoute}\`.`,
    '',
    '## 1. Authenticate and verify Storage',
    '',
    codeBlock('bash', 'npx -y transloadit onboard init'),
    '',
    '## 2. Install packages and configure environment variables',
    '',
    codeBlock(
      'bash',
      'npm install @transloadit/node @transloadit/viewer @uppy/core @uppy/transloadit',
    ),
    '',
    'Set these server-only environment variables (never expose `TRANSLOADIT_SECRET` to the browser):',
    '',
    codeBlock(
      'env',
      [
        'TRANSLOADIT_KEY=your-auth-key',
        'TRANSLOADIT_SECRET=your-auth-secret',
        'TRANSLOADIT_WORKSPACE=your-workspace-slug',
      ].join('\n'),
    ),
    '',
    '## 3. Add the App Router files',
    '',
    ...renderNextjsFilesMarkdown(),
    '',
    '## 4. Key guardrails',
    '',
    `- **Zero-config Storage:** \`${ONBOARDING_DEFAULTS.storageRobot}\` stores outputs in Transloadit Storage out of the box—no AWS, S3 bucket, or IAM policy setup is needed.`,
    '- **Owner-bound authorization:** Authenticate the current user in `getSessionUserId` before signing upload options, registering verified receipts under `uploads/<userId>/`, or authorizing media reads.',
    '- **Serverless persistence:** The in-memory `Map` in `lib/receiptStore.ts` is for single-process local development only. Persist receipts in a database (Postgres, SQLite, Convex, etc.) before deploying to serverless or multi-instance hosting.',
    '- **Browser-direct uploads:** Sign Assembly instructions on the server and upload directly from Uppy to Transloadit. Never proxy or buffer uploaded bytes through a Next.js API route.',
    '- **Secretless builds:** Read `TRANSLOADIT_KEY`, `TRANSLOADIT_SECRET`, and `TRANSLOADIT_WORKSPACE` lazily inside request handlers (and use `createNextStorageRoute`) so `next build` succeeds without secrets.',
    '- **Server-verified receipts:** Always call `client.getStoredAssemblyResults` on the server after completion instead of trusting client-submitted asset metadata.',
    `- **Full-stack reference app:** See the Wedding Gallery example at ${ONBOARDING_DEFAULTS.fullStackExampleUrl}.`,
  ].join('\n')
}

/** Concise Node.js server, CLI, or agent script quickstart using @transloadit/node. */
export function renderOnboardingServerMarkdown(): string {
  return [
    '# Transloadit Node.js Server / CLI Quickstart',
    '',
    `Resize and store an image in zero-config \`${ONBOARDING_DEFAULTS.storageRobot}\` (no AWS, S3, or IAM setup required), verify the stored receipt with \`getStoredAssemblyResults\`, and sign a delivery URL with \`getStoredAssetUrl\`.`,
    '',
    '## 1. Authenticate and verify Storage',
    '',
    codeBlock('bash', 'npx -y transloadit onboard init'),
    '',
    '## 2. Install `@transloadit/node` and set environment variables',
    '',
    codeBlock('bash', 'npm install @transloadit/node'),
    '',
    codeBlock(
      'env',
      [
        'TRANSLOADIT_KEY=your-auth-key',
        'TRANSLOADIT_SECRET=your-auth-secret',
        'TRANSLOADIT_WORKSPACE=your-workspace-slug',
      ].join('\n'),
    ),
    '',
    '## 3. Upload, store, and sign a delivery URL',
    '',
    codeBlock('ts', ONBOARDING_SNIPPETS.serverUpload),
    '',
    'Invoke the helper with a local image path:',
    '',
    codeBlock('ts', "const { asset, url } = await uploadAndStoreImage('./photo.jpg')"),
  ].join('\n')
}

/** Compact unified quickstart suitable for llms.txt and agent prompts. */
export function renderOnboardingQuickstartMarkdown(): string {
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
    ...renderNextjsFilesMarkdown(),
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
