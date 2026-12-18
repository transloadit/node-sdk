import type { CreateAssemblyParams } from '../../../packages/node/src/Transloadit.ts'
import type { ScenarioContext, ScenarioSpec } from '../types.ts'

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { execa } from 'execa'
import { z } from 'zod'

import { Transloadit } from '../../../packages/node/src/Transloadit.ts'
import { originalBuiltinTemplateId } from '../../../packages/utils/src/builtinTemplates.ts'
import { getSignedSmartCdnUrl, getSmartCdnUrl } from '../../../packages/utils/src/node.ts'

const samplePngBytes = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=',
  'base64',
)

function createClient(context: ScenarioContext): Transloadit {
  return new Transloadit({
    authKey: context.authKey,
    authSecret: context.authSecret,
    endpoint: context.endpoint,
    maxRetries: 0,
  })
}

async function runCliJson(
  context: ScenarioContext,
  args: string[],
  input?: string,
): Promise<unknown> {
  const result = await execa(process.execPath, [context.cliPath, ...args], {
    cwd: context.workDir,
    input,
    env: {
      ...process.env,
      TRANSLOADIT_CREDENTIALS_FILE: context.credentialsFile,
      TRANSLOADIT_KEY: context.authKey,
      TRANSLOADIT_SECRET: context.authSecret,
      TRANSLOADIT_WORKSPACE: context.workspace,
      TRANSLOADIT_ENDPOINT: context.endpoint,
    },
    timeout: 30_000,
  })
  return JSON.parse(result.stdout.trim())
}

/** 5 Core onboarding scenarios exercised during prompt & CLI verification. */
export const CORE_SCENARIOS: readonly ScenarioSpec[] = [
  {
    id: 'core-01-web-resumable-upload',
    title: 'Web resumable upload (Uppy/tus -> Transloadit)',
    split: 'core',
    tags: ['web', 'uppy', 'tus', 'resumable', 'storage'],
    summary:
      'Signs Assembly params server-side without leaking secrets, uploads via chunked tus POST/PATCH, and verifies /transloadit/store completion.',
    execute: async (context) => {
      const client = createClient(context)
      const payload = Buffer.from('A'.repeat(24 * 1024), 'utf8')
      const expectedMd5 = createHash('md5').update(payload).digest('hex')
      const filePath = join(context.workDir, 'web-upload.bin')
      await writeFile(filePath, payload)

      // 1. Server-side signature generation (must never include authSecret)
      const assemblyParams: CreateAssemblyParams = {
        steps: {
          stored: {
            robot: '/transloadit/store',
            use: ':original',
            path: 'web-uploads/${file.url_name}',
          },
        },
      }
      const signed = client.calcSignature(assemblyParams)
      assert(signed.signature.includes(':'), 'Expected algorithm-prefixed signature')
      assert(!signed.params.includes(context.authSecret), 'Signed params leaked authSecret')

      // 2. Chunked resumable tus upload + Assembly completion
      const assembly = await client.createAssembly({
        files: { file: filePath },
        chunkSize: 8 * 1024,
        params: {
          steps: {
            stored: {
              robot: '/transloadit/store',
              use: ':original',
              path: 'web-uploads/${file.url_name}',
            },
          },
        },
        waitForCompletion: true,
      })

      assert.equal(assembly.ok, 'ASSEMBLY_COMPLETED')
      const storedOriginal = assembly.results?.[':original']?.[0]
      assert(storedOriginal, 'Expected :original result stored via /transloadit/store')
      assert.equal(storedOriginal.md5hash, expectedMd5)
      assert.equal(storedOriginal.size, payload.length)
      assert.equal(storedOriginal.path, 'web-uploads/web-upload.bin')

      return {
        assertions: [
          'server-side signature generated without secret exposure',
          'multi-chunk tus resumable upload completed',
          '/transloadit/store returned exact MD5 & size receipt',
        ],
        artifacts: {
          assemblyId: assembly.assembly_id,
          storedPath: storedOriginal.path,
          size: storedOriginal.size,
        },
      }
    },
  },

  {
    id: 'core-02-mobile-ios-video-transcode',
    title: 'Mobile/iOS video upload & transcoding',
    split: 'core',
    tags: ['mobile', 'ios', 'video', 'transcode', 'storage'],
    summary:
      'Uploads a synthetic iOS .mov clip, encodes an H.264/MP4 mobile stream + poster frame, and stores outputs privately in /transloadit/store.',
    execute: async (context) => {
      const client = createClient(context)
      const clipPath = join(context.workDir, 'ios-capture.mov')
      await writeFile(clipPath, Buffer.from('ftypqt  synthetic-ios-mov-stream'))

      const assembly = await client.createAssembly({
        files: { video: clipPath },
        params: {
          steps: {
            encoded_mp4: {
              robot: '/video/encode',
              use: ':original',
              preset: 'iphone-high',
            },
            poster_thumb: {
              robot: '/video/thumbs',
              use: 'encoded_mp4',
              count: 1,
            },
            stored: {
              robot: '/transloadit/store',
              use: ['encoded_mp4', 'poster_thumb'],
              path: 'mobile/${previous_step.name}/${file.url_name}',
            },
          },
        },
        waitForCompletion: true,
      })

      assert.equal(assembly.ok, 'ASSEMBLY_COMPLETED')
      const mp4 = assembly.results?.encoded_mp4?.[0]
      const thumb = assembly.results?.poster_thumb?.[0]
      assert(mp4, 'Expected encoded_mp4 output')
      assert(thumb, 'Expected poster_thumb output')
      assert.equal(mp4.mime, 'video/mp4')
      assert.equal(thumb.mime, 'image/jpeg')
      assert(String(mp4.path).startsWith('mobile/encoded_mp4/'))
      assert(String(thumb.path).startsWith('mobile/poster_thumb/'))

      return {
        assertions: [
          'iOS .mov upload accepted via tus',
          '/video/encode produced mobile MP4 output',
          '/video/thumbs produced JPEG poster frame',
          'both artifacts persisted in /transloadit/store without S3 credentials',
        ],
        artifacts: {
          assemblyId: assembly.assembly_id,
          mp4Path: mp4.path,
          thumbPath: thumb.path,
        },
      }
    },
  },

  {
    id: 'core-03-private-image-smartcdn',
    title: 'Private image upload -> /tl/store -> Smart CDN delivery',
    split: 'core',
    tags: ['image', 'private', 'storage', 'smart-cdn'],
    summary:
      'Stores a private image via CLI `storage store --hashed`, proves unsigned Smart CDN requests are denied (403), and verifies signed Smart CDN delivery (200).',
    execute: async (context) => {
      const photoPath = join(context.workDir, 'private-photo.png')
      await writeFile(photoPath, samplePngBytes)

      const receiptRaw = await runCliJson(context, [
        'storage',
        'store',
        '--hashed',
        '--json',
        '--endpoint',
        context.endpoint,
        '--receipts',
        join(context.workDir, 'transloadit.images.json'),
        '--',
        photoPath,
        'private-gallery/',
      ])

      const receipt = z
        .object({
          workspace: z.string().min(1),
          asset_id: z.string().min(1),
          version_id: z.string().min(1),
          path: z.string().min(1),
          uploaded: z.boolean(),
        })
        .parse(receiptRaw)
      assert.equal(receipt.workspace, context.workspace)
      assert(receipt.asset_id.length === 22, 'Expected canonical 22-char asset_id')
      assert(receipt.path.startsWith('private-gallery/private-photo.'))

      const template = originalBuiltinTemplateId('file-preview', '0.0.3')
      const baseUrl = `${context.endpoint}/file/{workspace}`

      // 1. Unsigned request to private asset MUST be rejected
      const unsignedUrl = getSmartCdnUrl({
        workspace: receipt.workspace,
        template,
        input: receipt.asset_id,
        urlParams: { v: receipt.version_id, w: 320, f: 'webp' },
        baseUrl,
      })
      const deniedResponse = await fetch(unsignedUrl, { redirect: 'manual' })
      assert.equal(
        deniedResponse.status,
        403,
        'Expected unsigned private Smart CDN fetch to be 403',
      )

      // 2. Signed request MUST succeed with image/webp
      const signedUrl = getSignedSmartCdnUrl({
        authKey: context.authKey,
        authSecret: context.authSecret,
        workspace: receipt.workspace,
        template,
        input: receipt.asset_id,
        urlParams: { v: receipt.version_id, w: 320, f: 'webp' },
        expiresAt: Date.now() + 60 * 60 * 1000,
        baseUrl,
      })
      const okResponse = await fetch(signedUrl, { redirect: 'manual' })
      assert.equal(okResponse.status, 200, 'Expected signed Smart CDN delivery to succeed')
      assert.equal(okResponse.headers.get('content-type'), 'image/webp')
      assert.equal(okResponse.headers.get('x-mock-transloadit-storage'), 'private-signed')

      return {
        assertions: [
          'CLI storage store --hashed persisted private image in /transloadit/store',
          'unsigned Smart CDN request rejected with HTTP 403',
          'HMAC-SHA256 signed Smart CDN request returned HTTP 200 image/webp',
        ],
        artifacts: {
          assetId: receipt.asset_id,
          versionId: receipt.version_id,
          path: receipt.path,
        },
      }
    },
  },

  {
    id: 'core-04-async-hls-burned-captions',
    title: 'Async video HLS encoding + burned captions',
    split: 'core',
    tags: ['video', 'async', 'hls', 'captions', 'storage'],
    summary:
      'Submits an async Assembly (`waitForCompletion: false`), polls to completion, and verifies transcribed SRT + burned-caption MP4 + HLS playlist/segments in /transloadit/store.',
    execute: async (context) => {
      const client = createClient(context)
      const videoPath = join(context.workDir, 'talk.mp4')
      await writeFile(videoPath, Buffer.from('synthetic-talk-video-mp4-bytes'))

      const created = await client.createAssembly({
        files: { video: videoPath },
        params: {
          steps: {
            transcribed: {
              robot: '/speech/transcribe',
              use: ':original',
              format: 'srt',
            },
            captioned: {
              robot: '/video/subtitle',
              use: {
                steps: [
                  { name: ':original', as: 'video' },
                  { name: 'transcribed', as: 'subtitles' },
                ],
              },
            },
            hls_encoded: {
              robot: '/video/encode',
              use: 'captioned',
              preset: 'hls/720p',
            },
            stored: {
              robot: '/transloadit/store',
              use: ['transcribed', 'captioned', 'hls_encoded'],
              path: 'hls/${previous_step.name}/${file.url_name}',
            },
          },
        },
        waitForCompletion: false,
      })

      assert(created.assembly_id, 'Expected assembly_id immediately on async submit')
      const completed = await client.awaitAssemblyCompletion(created.assembly_id, {
        interval: 20,
      })

      assert.equal(completed.ok, 'ASSEMBLY_COMPLETED')
      const srt = completed.results?.transcribed?.find((item) => String(item.name).endsWith('.srt'))
      const captioned = completed.results?.captioned?.[0]
      const playlist = completed.results?.hls_encoded?.find((item) =>
        String(item.name).endsWith('.m3u8'),
      )
      const segment = completed.results?.hls_encoded?.find((item) =>
        String(item.name).endsWith('.ts'),
      )

      assert(srt, 'Expected transcribed .srt output')
      assert(captioned, 'Expected burned-caption video output')
      assert(playlist, 'Expected HLS .m3u8 playlist')
      assert(segment, 'Expected HLS .ts segment')

      return {
        assertions: [
          'async Assembly returned immediately and completed via awaitAssemblyCompletion',
          '/speech/transcribe emitted SRT captions',
          '/video/subtitle produced burned-caption video',
          '/video/encode produced HLS .m3u8 playlist and .ts segment in /transloadit/store',
        ],
        artifacts: {
          assemblyId: completed.assembly_id,
          playlistPath: playlist.path,
          srtPath: srt.path,
        },
      }
    },
  },

  {
    id: 'core-05-model-ready-ingest',
    title: 'Audio/video Model-Ready Ingest (transcript + keyframes + JSON -> /tl/store)',
    split: 'core',
    tags: ['ai', 'ingest', 'transcript', 'keyframes', 'json', 'storage'],
    summary:
      'Runs an AI-ready ingest pipeline extracting transcript JSON + video keyframes and stores a normalized manifest JSON artifact privately via /transloadit/store.',
    execute: async (context) => {
      const client = createClient(context)
      const mediaPath = join(context.workDir, 'interview.mp4')
      await writeFile(mediaPath, Buffer.from('synthetic-interview-av-stream'))

      const ingestAssembly = await client.createAssembly({
        files: { media: mediaPath },
        params: {
          steps: {
            transcript: {
              robot: '/speech/transcribe',
              use: ':original',
              format: 'json',
            },
            keyframes: {
              robot: '/video/thumbs',
              use: ':original',
              count: 3,
            },
            stored: {
              robot: '/transloadit/store',
              use: ['transcript', 'keyframes'],
              path: 'ingest/${previous_step.name}/${file.url_name}',
            },
          },
        },
        waitForCompletion: true,
      })

      assert.equal(ingestAssembly.ok, 'ASSEMBLY_COMPLETED')
      const transcriptJson = ingestAssembly.results?.transcript?.find((item) =>
        String(item.name).endsWith('.json'),
      )
      const keyframes = ingestAssembly.results?.keyframes ?? []
      assert(transcriptJson, 'Expected structured transcript JSON output')
      assert.equal(keyframes.length, 3, 'Expected 3 extracted keyframes')

      // Persist normalized model-ready bundle JSON to /transloadit/store
      const manifestPath = join(context.workDir, 'model-ready-manifest.json')
      const manifest = {
        schema: 'transloadit.model-ready-ingest.v1',
        sourceAssemblyId: ingestAssembly.assembly_id,
        transcriptAssetId: transcriptJson.asset_id,
        keyframeAssetIds: keyframes.map((frame) => frame.asset_id),
      }
      await writeFile(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
      const manifestReceipt = await client.storeAsset(manifestPath, {
        path: 'ingest/manifests/interview.json',
        overwrite: true,
      })

      assert.equal(manifestReceipt.path, 'ingest/manifests/interview.json')
      assert.equal(manifestReceipt.mime, 'application/json')

      return {
        assertions: [
          'transcript JSON extracted and stored in /transloadit/store',
          '3 video keyframes extracted and stored in /transloadit/store',
          'normalized model-ready JSON manifest verified via storeAsset receipt',
        ],
        artifacts: {
          assemblyId: ingestAssembly.assembly_id,
          manifestAssetId: manifestReceipt.asset_id,
          keyframeCount: keyframes.length,
        },
      }
    },
  },
]
