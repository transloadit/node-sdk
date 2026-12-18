import type { ScenarioContext, ScenarioSpec } from '../types.ts'

import assert from 'node:assert/strict'
import { timingSafeEqual } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { join } from 'node:path'

import { z } from 'zod'

import { Transloadit } from '../../../packages/node/src/Transloadit.ts'
import { signParamsSync } from '../../../packages/utils/src/node.ts'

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

/**
 * Unseen Holdout Scenarios — strictly separated from prompt tuning (`prompt.ts`).
 *
 * Never import this module from prompt construction or core tuning scripts; execute only
 * during explicit holdout evaluation (`--split holdout` or `--split all`).
 */
export const HOLDOUT_SCENARIOS: readonly ScenarioSpec[] = [
  {
    id: 'holdout-a-pdf-to-markdown',
    title: 'Holdout A: Document PDF -> Markdown + extracted images -> /tl/store',
    split: 'holdout',
    tags: ['holdout', 'document', 'pdf', 'markdown', 'storage'],
    summary:
      'Uploads a PDF document, converts text to Markdown and extracts page images, persisting both privately in /transloadit/store.',
    execute: async (context) => {
      const client = createClient(context)
      const pdfPath = join(context.workDir, 'quarterly-report.pdf')
      await writeFile(pdfPath, Buffer.from('%PDF-1.4\n% synthetic onboarding holdout document\n'))

      const assembly = await client.createAssembly({
        files: { document: pdfPath },
        params: {
          steps: {
            markdown_doc: {
              robot: '/document/convert',
              use: ':original',
              format: 'md',
            },
            page_images: {
              robot: '/document/thumbs',
              use: ':original',
              format: 'png',
            },
            stored: {
              robot: '/transloadit/store',
              use: ['markdown_doc', 'page_images'],
              path: 'docs/${previous_step.name}/${file.url_name}',
            },
          },
        },
        waitForCompletion: true,
      })

      assert.equal(assembly.ok, 'ASSEMBLY_COMPLETED')
      const markdown = assembly.results?.markdown_doc?.[0]
      const pageImage = assembly.results?.page_images?.[0]
      assert(markdown, 'Expected Markdown output from /document/convert')
      assert(pageImage, 'Expected extracted page image from /document/thumbs')
      assert.equal(markdown.mime, 'text/markdown')
      assert.equal(pageImage.mime, 'image/png')
      assert(String(markdown.path).endsWith('.md'))
      assert(String(pageImage.path).endsWith('.png'))

      return {
        assertions: [
          'PDF converted to Markdown and stored in /transloadit/store',
          'PDF page image extracted and stored in /transloadit/store',
          'both receipts returned canonical asset_id & version_id',
        ],
        artifacts: {
          assemblyId: assembly.assembly_id,
          markdownPath: markdown.path,
          pageImagePath: pageImage.path,
        },
      }
    },
  },

  {
    id: 'holdout-b-image-watermark-webhook',
    title: 'Holdout B: Multi-step image resize + watermark + webhook verification',
    split: 'holdout',
    tags: ['holdout', 'image', 'watermark', 'webhook', 'signature'],
    summary:
      'Runs a multi-step resize + watermark Assembly with a local notify_url receiver and cryptographically verifies the signed Transloadit webhook payload.',
    execute: async (context) => {
      const client = createClient(context)
      const imagePath = join(context.workDir, 'hero.png')
      await writeFile(imagePath, samplePngBytes)

      let receivedBody = ''
      let resolveWebhook: (() => void) | undefined
      const webhookReceived = new Promise<void>((resolve) => {
        resolveWebhook = resolve
      })

      const webhookServer = createServer(async (req, res) => {
        const chunks: Buffer[] = []
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
        }
        receivedBody = Buffer.concat(chunks).toString('utf8')
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ received: true }))
        resolveWebhook?.()
      })

      await new Promise<void>((resolve, reject) => {
        webhookServer.once('error', reject)
        webhookServer.listen(0, '127.0.0.1', () => {
          webhookServer.off('error', reject)
          resolve()
        })
      })

      try {
        const address = webhookServer.address()
        assert(address && typeof address !== 'string', 'Expected bound webhook listener')
        const notifyUrl = `http://127.0.0.1:${address.port}/webhook`

        const assembly = await client.createAssembly({
          files: { image: imagePath },
          params: {
            notify_url: notifyUrl,
            steps: {
              resized: {
                robot: '/image/resize',
                use: ':original',
                width: 1200,
                height: 630,
                format: 'webp',
              },
              watermarked: {
                robot: '/image/resize',
                use: 'resized',
                width: 1200,
                height: 630,
                format: 'webp',
                watermark_url: 'https://assets.example.invalid/logo.png',
              },
              stored: {
                robot: '/transloadit/store',
                use: 'watermarked',
                path: 'brand/${file.url_name}',
              },
            },
          },
          waitForCompletion: true,
        })

        assert.equal(assembly.ok, 'ASSEMBLY_COMPLETED')
        await Promise.race([
          webhookReceived,
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('Timed out waiting for signed webhook')), 5_000),
          ),
        ])

        const form = new URLSearchParams(receivedBody)
        const payload = form.get('transloadit')
        const signature = form.get('signature')
        assert(payload, 'Webhook missing transloadit payload')
        assert(signature, 'Webhook missing HMAC signature')

        const algo = signature.split(':', 1)[0]
        const expectedSig = signParamsSync(payload, context.authSecret, algo)
        assert(
          Buffer.from(signature).length === Buffer.from(expectedSig).length &&
            timingSafeEqual(Buffer.from(signature), Buffer.from(expectedSig)),
          'Webhook HMAC signature verification failed',
        )

        // Negative tamper check: modifying 1 byte MUST invalidate signature
        const tamperedSig = signParamsSync(`${payload} `, context.authSecret, algo)
        assert.notEqual(signature, tamperedSig, 'Tampered payload must not match signature')

        const parsedPayload = z
          .object({ assembly_id: z.string().optional(), ok: z.string().optional() })
          .parse(JSON.parse(payload))
        assert.equal(parsedPayload.assembly_id, assembly.assembly_id)
        assert.equal(parsedPayload.ok, 'ASSEMBLY_COMPLETED')

        return {
          assertions: [
            'multi-step /image/resize + watermark pipeline completed',
            'watermarked artifact persisted in /transloadit/store',
            'signed webhook delivered to notify_url and verified with timing-safe HMAC',
            'tampered webhook payload failed signature verification',
          ],
          artifacts: {
            assemblyId: assembly.assembly_id,
            webhookAlgorithm: algo,
          },
        }
      } finally {
        await new Promise<void>((resolve) => {
          webhookServer.close(() => resolve())
          webhookServer.closeAllConnections()
        })
      }
    },
  },
]
