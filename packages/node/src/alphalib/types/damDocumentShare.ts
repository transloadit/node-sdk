import { z } from 'zod'

import { ecmaWhitespaceCharacterClass, zodStableJsonDefault } from '../lib/zodInputSemantics.ts'
import { describeApiParameter } from './apiParameterDescription.ts'
import { damIdSchema } from './storageAsset.ts'

// SDK projection of API2's damDocumentShare.ts. The client owns the signed auth envelope,
// so callers only supply the business fields, without auth or nonce.
const expiry = z.number().int().nonnegative().max(253402300799000).nullable()
// JSON Schema cannot trim. Bound the text between the first and last non-space code points.
const space = ecmaWhitespaceCharacterClass
const text = `[^${space.slice(1, -1)}]`
const title = new RegExp(`^${space}*${text}(?:(?:${space}|${text}){0,253}${text})?${space}*$`, 'u')

const version = { asset_id: damIdSchema, version_id: damIdSchema }
const target = { ...version, share_id: damIdSchema }
export const documentSharesPath = '/file-library/document-shares'

export const damDocumentShareCreateRequestSchema = z
  .object({
    ...version,
    title: describeApiParameter(
      'damDocumentShareTitle',
      zodStableJsonDefault(z.string().regex(title).nullable(), null),
      'Optional reader title of 1 to 255 characters after trimming.',
    ),
    expires_at: describeApiParameter(
      'damDocumentShareExpiresAt',
      zodStableJsonDefault(
        expiry.refine((value) => value === null || value > Date.now(), 'Expiry must be in the future'),
        null,
      ),
      'Future expiry in Unix milliseconds. Omit or send null for no expiry.',
    ),
    allow_download: describeApiParameter(
      'damDocumentShareAllowDownload',
      zodStableJsonDefault(z.boolean(), false),
      'Show a download button. Readers always receive the document bytes.',
    ),
  })
  .strict()

export const damDocumentShareRevokeRequestSchema = z.object(target).strict()

const message = z.string().min(1)
// Responses drop unknown fields. Rejecting a field that API2 adds later would leave a live link
// whose one-time URL the caller never receives.
// The signed handler builds this exact reader URL. Only expose links safe to embed.
const readerUrl = /^https:\/\/[a-z0-9-]{1,63}\.tlcdn\.com\/d\/[A-Za-z0-9_-]{43}\/$/u
export const damDocumentShareCreatedResponseSchema = z
  .object({
    ok: z.literal('DOCUMENT_SHARE_CREATED'),
    message,
    ...target,
    url: describeApiParameter(
      'damDocumentShareUrl',
      z.string().regex(readerUrl),
      'Private reader link. This is the only time the URL is returned.',
    ),
    rendition: z.enum(['original', 'pdf']),
    expires_at: expiry,
    allow_download: z.boolean(),
  })

export const damDocumentShareRevokedResponseSchema = z
  .object({
    ok: z.literal('DOCUMENT_SHARE_REVOKED'),
    message,
  })

export type CreateDocumentShareOptions = z.input<typeof damDocumentShareCreateRequestSchema>
export type RevokeDocumentShareOptions = z.input<typeof damDocumentShareRevokeRequestSchema>
export type DocumentShareCreated = z.infer<typeof damDocumentShareCreatedResponseSchema>
export type DocumentShareRevoked = z.infer<typeof damDocumentShareRevokedResponseSchema>
