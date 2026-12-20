import type { OnboardingSnippetId } from '../../src/onboarding.ts'

import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { describe, expect, it } from 'vitest'

import {
  getOnboardingGuide,
  ONBOARDING_DEFAULTS,
  ONBOARDING_GUIDES,
  ONBOARDING_SNIPPETS,
  renderOnboardingGuideMarkdown,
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
    expect(ONBOARDING_DEFAULTS.videoPreset).toBe('web/mp4/720p')
    expect(ONBOARDING_DEFAULTS.videoFormat).toBe('mp4')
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
      'serverVideoUpload',
      'nextjsReceiptStore',
      'nextjsAssemblyOptionsRoute',
      'nextjsVideoAssemblyOptionsRoute',
      'nextjsDocumentAssemblyOptionsRoute',
      'nextjsAudioAssemblyOptionsRoute',
      'nextjsBgRemoveAssemblyOptionsRoute',
      'nextjsReceiptsRoute',
      'nextjsMediaRoute',
      'nextjsUploader',
      'nextjsUppyUploader',
      'nextjsVideoUploader',
      'nextjsUppyVideoUploader',
      'nextjsUppyDocumentUploader',
      'nextjsUppyAudioUploader',
      'nextjsUppyBgRemoveUploader',
      'nextjsUploaderStyles',
      'nextjsPage',
      'nextjsVideoPage',
      'nextjsDocumentPage',
      'nextjsAudioPage',
      'nextjsBgRemovePage',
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
    expect(ONBOARDING_SNIPPETS.serverVideoUpload).toContain("robot: '/video/encode'")
    expect(ONBOARDING_SNIPPETS.serverVideoUpload).toContain("preset: 'web/mp4/720p'")
    expect(ONBOARDING_SNIPPETS.nextjsReceiptStore).toContain('getSessionUserId')
    expect(ONBOARDING_SNIPPETS.nextjsReceiptStore).toContain('serverless')
    expect(ONBOARDING_SNIPPETS.nextjsAssemblyOptionsRoute).toContain('getSessionUserId')
    expect(ONBOARDING_SNIPPETS.nextjsVideoAssemblyOptionsRoute).toContain("robot: '/video/encode'")
    expect(ONBOARDING_SNIPPETS.nextjsDocumentAssemblyOptionsRoute).toContain(
      "robot: '/document/thumbs'",
    )
    expect(ONBOARDING_SNIPPETS.nextjsAudioAssemblyOptionsRoute).toContain("robot: '/audio/encode'")
    expect(ONBOARDING_SNIPPETS.nextjsAudioAssemblyOptionsRoute).toContain(
      "robot: '/audio/waveform'",
    )
    expect(ONBOARDING_SNIPPETS.nextjsBgRemoveAssemblyOptionsRoute).toContain(
      "robot: '/image/bgremove'",
    )
    expect(ONBOARDING_SNIPPETS.nextjsReceiptsRoute).toContain('getStoredAssemblyResults')
    expect(ONBOARDING_SNIPPETS.nextjsReceiptsRoute).toContain('userUploadPrefix')
    expect(ONBOARDING_SNIPPETS.nextjsMediaRoute).toContain('createNextStorageRoute')
    expect(ONBOARDING_SNIPPETS.nextjsMediaRoute).toContain('getSessionUserId')

    for (const uploader of [
      ONBOARDING_SNIPPETS.nextjsUploader,
      ONBOARDING_SNIPPETS.nextjsUppyUploader,
      ONBOARDING_SNIPPETS.nextjsVideoUploader,
      ONBOARDING_SNIPPETS.nextjsUppyVideoUploader,
      ONBOARDING_SNIPPETS.nextjsUppyDocumentUploader,
      ONBOARDING_SNIPPETS.nextjsUppyAudioUploader,
      ONBOARDING_SNIPPETS.nextjsUppyBgRemoveUploader,
    ]) {
      expect(uploader).toContain("'@uppy/transloadit'")
      expect(uploader).toContain("assembly.ok !== 'ASSEMBLY_COMPLETED'")
      expect(uploader).toContain('data.assets.length === 0')
      expect(uploader).toContain("'upload-error'")
    }

    expect(ONBOARDING_SNIPPETS.nextjsUploader).toContain("'@transloadit/viewer/react/viewer'")
    expect(ONBOARDING_SNIPPETS.nextjsUppyUploader).toContain("'@uppy/dashboard'")
    expect(ONBOARDING_SNIPPETS.nextjsUppyUploader).toContain("'@uppy/dashboard/css/style.min.css'")
    expect(ONBOARDING_SNIPPETS.nextjsVideoUploader).toContain("'@transloadit/viewer/react/video'")
    expect(ONBOARDING_SNIPPETS.nextjsVideoUploader).toContain('<Video')
    expect(ONBOARDING_SNIPPETS.nextjsUppyVideoUploader).toContain(
      "'@transloadit/viewer/react/video'",
    )
    expect(ONBOARDING_SNIPPETS.nextjsUppyVideoUploader).toContain('<Video')
    expect(ONBOARDING_SNIPPETS.nextjsUppyDocumentUploader).toContain('thumbGrid')
    expect(ONBOARDING_SNIPPETS.nextjsUppyAudioUploader).toContain('kind="audio"')
    expect(ONBOARDING_SNIPPETS.nextjsUppyAudioUploader).toContain('mediaWaveform')
    expect(ONBOARDING_SNIPPETS.nextjsUppyBgRemoveUploader).toContain('checkerboard')
    expect(ONBOARDING_SNIPPETS.nextjsPage).toContain('<Uploader />')
    expect(ONBOARDING_SNIPPETS.nextjsVideoPage).toContain('Upload a video')
    expect(ONBOARDING_SNIPPETS.nextjsDocumentPage).toContain('Generate PDF page previews')
    expect(ONBOARDING_SNIPPETS.nextjsAudioPage).toContain('Encode audio with waveform')
    expect(ONBOARDING_SNIPPETS.nextjsBgRemovePage).toContain('Remove image background')
    expect(ONBOARDING_SNIPPETS.nextjsUploaderStyles).toContain('.resultCard')
    expect(ONBOARDING_SNIPPETS.nextjsUploaderStyles).toContain('.thumbGrid')
    expect(ONBOARDING_SNIPPETS.nextjsUploaderStyles).toContain('.checkerboard')
  })

  it('exposes the structured nine-guide onboarding catalog and renders catalog entries directly', () => {
    expect(ONBOARDING_GUIDES.map((guide) => guide.id)).toEqual([
      'nextjs-image-native',
      'nextjs-image-uppy-dashboard',
      'nextjs-video-native',
      'nextjs-video-uppy-dashboard',
      'nextjs-document-uppy-dashboard',
      'nextjs-audio-uppy-dashboard',
      'nextjs-ai-bgremove-uppy-dashboard',
      'node-image',
      'node-video',
    ])

    // Catalog entries can be passed directly to renderOnboardingGuideMarkdown without type adaptation.
    const renderedAll = ONBOARDING_GUIDES.map((guide) => renderOnboardingGuideMarkdown(guide))
    expect(renderedAll).toHaveLength(9)
    for (const doc of renderedAll) {
      expect(doc).toContain('/transloadit/store')
      expect(doc).toContain('npx -y transloadit onboard init')
      expect(doc).toContain('getStoredAssemblyResults')
    }

    const defaultNextjs = getOnboardingGuide({ framework: 'nextjs', useCase: 'image' })
    expect(defaultNextjs.id).toBe('nextjs-image-native')
    expect(defaultNextjs.uploader).toBe('native')
    expect(defaultNextjs.files.map((file) => file.path)).toEqual([
      'lib/receiptStore.ts',
      'app/api/transloadit/assembly-options/route.ts',
      'app/api/transloadit/receipts/route.ts',
      'app/api/transloadit/media/route.ts',
      'app/components/Uploader.tsx',
      'app/components/Uploader.module.css',
      'app/page.tsx',
    ])

    const defaultDocument = getOnboardingGuide({ framework: 'nextjs', useCase: 'document' })
    expect(defaultDocument.id).toBe('nextjs-document-uppy-dashboard')
    expect(defaultDocument.uploader).toBe('uppy-dashboard')
    expect(defaultDocument.dependencies).toContain('@uppy/dashboard')

    const defaultAudio = getOnboardingGuide({ framework: 'nextjs', useCase: 'audio' })
    expect(defaultAudio.id).toBe('nextjs-audio-uppy-dashboard')
    expect(defaultAudio.uploader).toBe('uppy-dashboard')

    const defaultBgRemove = getOnboardingGuide({ framework: 'nextjs', useCase: 'ai-bgremove' })
    expect(defaultBgRemove.id).toBe('nextjs-ai-bgremove-uppy-dashboard')
    expect(defaultBgRemove.uploader).toBe('uppy-dashboard')

    // Runtime validation rejects unsupported combinations from untyped JS callers.
    expect(() =>
      getOnboardingGuide({ framework: 'node', useCase: 'audio' } as unknown as Parameters<
        typeof getOnboardingGuide
      >[0]),
    ).toThrow(RangeError)
    expect(() =>
      getOnboardingGuide({
        framework: 'nextjs',
        useCase: 'document',
        uploader: 'native',
      } as unknown as Parameters<typeof getOnboardingGuide>[0]),
    ).toThrow(RangeError)
    expect(() =>
      getOnboardingGuide({
        framework: 'nextjs',
        useCase: 'audio',
        uploader: 'native',
      } as unknown as Parameters<typeof getOnboardingGuide>[0]),
    ).toThrow(RangeError)
    expect(() =>
      getOnboardingGuide({
        framework: 'nextjs',
        useCase: 'ai-bgremove',
        uploader: 'native',
      } as unknown as Parameters<typeof getOnboardingGuide>[0]),
    ).toThrow(RangeError)

    for (const singleFileUploader of [
      ONBOARDING_SNIPPETS.nextjsUppyDocumentUploader,
      ONBOARDING_SNIPPETS.nextjsUppyAudioUploader,
      ONBOARDING_SNIPPETS.nextjsUppyBgRemoveUploader,
    ]) {
      expect(singleFileUploader).toContain('maxNumberOfFiles: 1')
      expect(singleFileUploader).toContain("'cancel-all'")
      expect(singleFileUploader).toContain('requestIdRef')
    }
    expect(ONBOARDING_SNIPPETS.nextjsUppyAudioUploader).toContain('if (!audio || !waveform)')

    const uppyVideo = getOnboardingGuide({
      framework: 'nextjs',
      useCase: 'video',
      uploader: 'uppy-dashboard',
    })
    expect(uppyVideo.dependencies).toContain('@uppy/dashboard')
    expect(uppyVideo.installCommand).toContain('@uppy/dashboard')

    const uppyVideoByPath = new Map(uppyVideo.files.map((file) => [file.path, file.content]))
    expect(uppyVideoByPath.get('lib/receiptStore.ts')).toBe(ONBOARDING_SNIPPETS.nextjsReceiptStore)
    expect(uppyVideoByPath.get('app/api/transloadit/receipts/route.ts')).toBe(
      ONBOARDING_SNIPPETS.nextjsReceiptsRoute,
    )
    expect(uppyVideoByPath.get('app/api/transloadit/media/route.ts')).toBe(
      ONBOARDING_SNIPPETS.nextjsMediaRoute,
    )
    expect(uppyVideoByPath.get('app/api/transloadit/assembly-options/route.ts')).toBe(
      ONBOARDING_SNIPPETS.nextjsVideoAssemblyOptionsRoute,
    )
    expect(uppyVideoByPath.get('app/components/Uploader.tsx')).toBe(
      ONBOARDING_SNIPPETS.nextjsUppyVideoUploader,
    )
    expect(uppyVideoByPath.get('app/page.tsx')).toBe(ONBOARDING_SNIPPETS.nextjsVideoPage)

    const nodeVideo = getOnboardingGuide({ framework: 'node', useCase: 'video' })
    expect(nodeVideo.uploader).toBeNull()
    expect(nodeVideo.runSnippet).toBe(
      "const { asset, url } = await uploadAndStoreVideo('./clip.mp4')",
    )
    expect(nodeVideo.files[0]?.content).toBe(ONBOARDING_SNIPPETS.serverVideoUpload)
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
