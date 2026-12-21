import { execFileSync } from 'node:child_process'
import { mkdir, readFile, realpath, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { diff } from 'jest-diff'

export const ONBOARDING_SNIPPET_SOURCES = {
  serverUpload: 'examples/onboarding/server.ts',
  serverVideoUpload: 'examples/onboarding/server-video.ts',
  nextjsReceiptStore: 'examples/onboarding/nextjs/lib/receiptStore.ts',
  nextjsAssemblyOptionsRoute:
    'examples/onboarding/nextjs/app/api/transloadit/assembly-options/route.ts',
  nextjsVideoAssemblyOptionsRoute:
    'examples/onboarding/nextjs/app/api/transloadit/video-assembly-options/route.ts',
  nextjsDocumentAssemblyOptionsRoute:
    'examples/onboarding/nextjs/app/api/transloadit/document-assembly-options/route.ts',
  nextjsAudioAssemblyOptionsRoute:
    'examples/onboarding/nextjs/app/api/transloadit/audio-assembly-options/route.ts',
  nextjsBgRemoveAssemblyOptionsRoute:
    'examples/onboarding/nextjs/app/api/transloadit/bgremove-assembly-options/route.ts',
  nextjsReceiptsRoute: 'examples/onboarding/nextjs/app/api/transloadit/receipts/route.ts',
  nextjsMediaRoute: 'examples/onboarding/nextjs/app/api/transloadit/media/route.ts',
  nextjsUploader: 'examples/onboarding/nextjs/app/components/Uploader.tsx',
  nextjsUppyUploader: 'examples/onboarding/nextjs/app/components/UppyUploader.tsx',
  nextjsVideoUploader: 'examples/onboarding/nextjs/app/components/VideoUploader.tsx',
  nextjsUppyVideoUploader: 'examples/onboarding/nextjs/app/components/UppyVideoUploader.tsx',
  nextjsUppyDocumentUploader: 'examples/onboarding/nextjs/app/components/UppyDocumentUploader.tsx',
  nextjsUppyAudioUploader: 'examples/onboarding/nextjs/app/components/UppyAudioUploader.tsx',
  nextjsUppyBgRemoveUploader: 'examples/onboarding/nextjs/app/components/UppyBgRemoveUploader.tsx',
  nextjsUploaderStyles: 'examples/onboarding/nextjs/app/components/Uploader.module.css',
  nextjsPage: 'examples/onboarding/nextjs/app/page.tsx',
  nextjsVideoPage: 'examples/onboarding/nextjs/app/video/page.tsx',
  nextjsDocumentPage: 'examples/onboarding/nextjs/app/document/page.tsx',
  nextjsAudioPage: 'examples/onboarding/nextjs/app/audio/page.tsx',
  nextjsBgRemovePage: 'examples/onboarding/nextjs/app/bgremove/page.tsx',
} as const

export type OnboardingSnippetKey = keyof typeof ONBOARDING_SNIPPET_SOURCES

export const GENERATED_ONBOARDING_RELATIVE_PATH = 'packages/node/src/generated/onboarding.ts'

const scriptPath = fileURLToPath(import.meta.url)
const defaultRepoRoot = resolve(dirname(scriptPath), '..')

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function extractRegion(source: string, regionId: string, filePath: string): string {
  const lines = source.replace(/\r\n/g, '\n').split('\n')
  const startPattern = new RegExp(
    `^\\s*(?://\\s*#region\\s+${escapeRegExp(regionId)}|/\\*\\s*#region\\s+${escapeRegExp(regionId)}\\s*\\*/)\\s*$`,
  )
  const endPattern = new RegExp(
    `^\\s*(?://\\s*#endregion\\s+${escapeRegExp(regionId)}|/\\*\\s*#endregion\\s+${escapeRegExp(regionId)}\\s*\\*/)\\s*$`,
  )

  const startIndexes: number[] = []
  const endIndexes: number[] = []
  for (const [index, line] of lines.entries()) {
    if (startPattern.test(line)) startIndexes.push(index)
    if (endPattern.test(line)) endIndexes.push(index)
  }

  if (startIndexes.length !== 1 || endIndexes.length !== 1) {
    throw new Error(
      `Expected exactly one #region/${regionId} and #endregion/${regionId} in ${filePath} (found ${startIndexes.length} starts, ${endIndexes.length} ends)`,
    )
  }

  const startIndex = startIndexes[0]
  const endIndex = endIndexes[0]
  if (startIndex === undefined || endIndex === undefined || endIndex <= startIndex) {
    throw new Error(`Invalid #region/${regionId} marker ordering in ${filePath}`)
  }

  const bodyLines = lines.slice(startIndex + 1, endIndex).map((line) => line.replace(/[ \t]+$/, ''))
  while (bodyLines[0] === '') bodyLines.shift()
  while (bodyLines.at(-1) === '') bodyLines.pop()

  const indents = bodyLines
    .filter((line) => line.length > 0)
    .map((line) => /^([ \t]*)/.exec(line)?.[1]?.length ?? 0)
  const minIndent = indents.length > 0 ? Math.min(...indents) : 0

  const dedented = bodyLines
    .map((line) => (line.length > 0 ? line.slice(minIndent) : ''))
    .join('\n')
    .trim()

  if (dedented.length === 0) {
    throw new Error(`Extracted empty #region/${regionId} in ${filePath}`)
  }

  return dedented
}

function formatWithBiome(source: string, targetPath: string): string {
  return execFileSync(
    process.execPath,
    [
      createRequire(import.meta.url).resolve('@biomejs/biome/bin/biome'),
      'format',
      '--stdin-file-path',
      targetPath,
    ],
    { input: source, encoding: 'utf8' },
  )
}

export async function buildOnboardingModule(repoRoot = defaultRepoRoot): Promise<string> {
  const entries: Array<[OnboardingSnippetKey, string]> = []
  for (const [regionId, relativeSourcePath] of Object.entries(ONBOARDING_SNIPPET_SOURCES) as Array<
    [OnboardingSnippetKey, string]
  >) {
    const fullSourcePath = resolve(repoRoot, relativeSourcePath)
    const content = await readFile(fullSourcePath, 'utf8')
    const snippet = extractRegion(content, regionId, relativeSourcePath)
    entries.push([regionId, snippet])
  }

  const properties = entries.map(([key, value]) => `  ${key}: ${JSON.stringify(value)},`).join('\n')

  const raw = [
    '// AUTO-GENERATED by scripts/sync-onboarding.ts — DO NOT EDIT DIRECTLY.',
    'export const ONBOARDING_SNIPPETS = {',
    properties,
    '} as const',
    '',
    'export type OnboardingSnippetId = keyof typeof ONBOARDING_SNIPPETS',
    '',
  ].join('\n')

  const targetPath = resolve(repoRoot, GENERATED_ONBOARDING_RELATIVE_PATH)
  return formatWithBiome(raw, targetPath)
}

export async function syncOnboarding(options?: { repoRoot?: string; check?: boolean }): Promise<{
  changed: boolean
  targetPath: string
  expected: string
  actual: string | null
}> {
  const repoRoot = options?.repoRoot ?? defaultRepoRoot
  const check = options?.check ?? false
  const targetPath = resolve(repoRoot, GENERATED_ONBOARDING_RELATIVE_PATH)
  const expected = await buildOnboardingModule(repoRoot)
  const actual = await readFile(targetPath, 'utf8').catch(() => null)
  const changed = actual !== expected

  if (!check && changed) {
    await mkdir(dirname(targetPath), { recursive: true })
    await writeFile(targetPath, expected, 'utf8')
  }

  return { changed, targetPath, expected, actual }
}

if (
  process.argv[1] !== undefined &&
  (await realpath(process.argv[1])) === (await realpath(scriptPath))
) {
  const check = process.argv.includes('--check')
  const result = await syncOnboarding({ check })
  if (check && result.changed) {
    console.error(
      `${GENERATED_ONBOARDING_RELATIVE_PATH} is out of date with examples/onboarding/. Run: node scripts/sync-onboarding.ts`,
    )
    const diffOutput = diff(result.actual ?? '', result.expected, { expand: false })
    if (diffOutput) console.error(diffOutput)
    process.exit(1)
  }
}
