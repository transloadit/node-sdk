import type { OnboardingSnippetId } from '../../src/onboarding.ts'

import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  ONBOARDING_DEFAULTS,
  ONBOARDING_SNIPPETS,
  renderOnboardingNextjsMarkdown,
  renderOnboardingQuickstartMarkdown,
  renderOnboardingServerMarkdown,
} from '../../src/onboarding.ts'

describe('@transloadit/node/onboarding', () => {
  it('exports ONBOARDING_DEFAULTS with zero-config /transloadit/store settings', () => {
    expect(ONBOARDING_DEFAULTS.storageRobot).toBe('/transloadit/store')
    expect(ONBOARDING_DEFAULTS.probeStoragePrefix).toBe('onboard/')
    expect(ONBOARDING_DEFAULTS.appStoragePrefix).toBe('uploads/')
    expect(ONBOARDING_DEFAULTS.imageWidth).toBe(640)
    expect(ONBOARDING_DEFAULTS.imageFormat).toBe('webp')
    expect(ONBOARDING_DEFAULTS.mediaRoute).toBe('/api/transloadit/media')
    expect(ONBOARDING_DEFAULTS.fullStackExampleUrl).toBe(
      'https://github.com/transloadit/convex/tree/main/example',
    )
    expect(ONBOARDING_DEFAULTS.recommendedSkills).toContain('transloadit')
    expect(ONBOARDING_DEFAULTS.recommendedCommands).toContain(
      'transloadit onboard init --headless --json',
    )
  })

  it('exports all compiled onboarding snippets without banned patterns', () => {
    const expectedIds: OnboardingSnippetId[] = [
      'serverUpload',
      'nextjsReceiptStore',
      'nextjsAssemblyOptionsRoute',
      'nextjsReceiptsRoute',
      'nextjsMediaRoute',
      'nextjsUploader',
      'nextjsPage',
    ]
    expect(Object.keys(ONBOARDING_SNIPPETS)).toEqual(expectedIds)

    for (const snippet of Object.values(ONBOARDING_SNIPPETS)) {
      expect(snippet.trim().length).toBeGreaterThan(0)
      expect(snippet).not.toContain('file.arrayBuffer()')
      expect(snippet).not.toContain('() => null')
    }

    expect(ONBOARDING_SNIPPETS.serverUpload).toContain("from '@transloadit/node'")
    expect(ONBOARDING_SNIPPETS.serverUpload).toContain('/transloadit/store')
    expect(ONBOARDING_SNIPPETS.serverUpload).toContain('getStoredAssemblyResults')
    expect(ONBOARDING_SNIPPETS.serverUpload).toContain('getStoredAssetUrl')
    expect(ONBOARDING_SNIPPETS.nextjsReceiptStore).toContain('getSessionUserId')
    expect(ONBOARDING_SNIPPETS.nextjsReceiptStore).toContain('serverless')
    expect(ONBOARDING_SNIPPETS.nextjsAssemblyOptionsRoute).toContain('getSessionUserId')
    expect(ONBOARDING_SNIPPETS.nextjsReceiptsRoute).toContain('getStoredAssemblyResults')
    expect(ONBOARDING_SNIPPETS.nextjsReceiptsRoute).toContain('userUploadPrefix')
    expect(ONBOARDING_SNIPPETS.nextjsMediaRoute).toContain('createNextStorageRoute')
    expect(ONBOARDING_SNIPPETS.nextjsMediaRoute).toContain('getSessionUserId')
    expect(ONBOARDING_SNIPPETS.nextjsUploader).toContain("'@uppy/transloadit'")
    expect(ONBOARDING_SNIPPETS.nextjsUploader).toContain("'@transloadit/viewer/react/viewer'")
    expect(ONBOARDING_SNIPPETS.nextjsUploader).toContain("'upload-error'")
    expect(ONBOARDING_SNIPPETS.nextjsPage).toContain('<Uploader />')
  })

  it('renders Next.js, Server, and unified quickstart markdown without broken stubs', () => {
    const nextjs = renderOnboardingNextjsMarkdown()
    const server = renderOnboardingServerMarkdown()
    const quickstart = renderOnboardingQuickstartMarkdown()

    for (const doc of [nextjs, server, quickstart]) {
      expect(doc).not.toContain('file.arrayBuffer()')
      expect(doc).not.toContain('() => null')
      expect(doc).toContain('/transloadit/store')
      expect(doc).toContain('getStoredAssemblyResults')
      expect(doc).toContain('npx -y transloadit onboard init')
    }

    for (const doc of [nextjs, quickstart]) {
      expect(doc).toContain('createNextStorageRoute')
      expect(doc).toContain('https://github.com/transloadit/convex/tree/main/example')
      expect(doc).toContain('serverless')
      expect(doc).toContain(ONBOARDING_SNIPPETS.nextjsMediaRoute)
      expect(doc).toContain(ONBOARDING_SNIPPETS.nextjsUploader)
      expect(doc).toContain(ONBOARDING_SNIPPETS.nextjsPage)
    }

    expect(server).toContain(ONBOARDING_SNIPPETS.serverUpload)
    expect(server).toContain("await uploadAndStoreImage('./photo.jpg')")
    expect(server).toContain('getStoredAssetUrl')
    expect(quickstart).toContain(ONBOARDING_SNIPPETS.serverUpload)
  })

  it('keeps onboarding runtime modules dependency-free and Node 20 compatible', async () => {
    const srcDir = resolve(import.meta.dirname, '../../src')
    const files = ['onboarding.ts', 'generated/onboarding.ts']

    for (const file of files) {
      const source = await readFile(resolve(srcDir, file), 'utf8')
      const importLines = source
        .split('\n')
        .filter((line) => /^\s*(?:import|export)\b.+\bfrom\s+['"]/.test(line))

      for (const line of importLines) {
        expect(line).not.toMatch(/['"](?:next|react|@uppy|@transloadit\/viewer|node:fs)/)
      }

      expect(source).not.toContain('import.meta.dirname')
      expect(source).not.toContain('import.meta.filename')
      expect(source).not.toContain('process.getBuiltinModule')
      expect(source).not.toContain('RegExp.escape')
    }
  })
})
