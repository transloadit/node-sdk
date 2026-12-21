import { z } from 'zod'

import { zodCodePointLength, zodStableJsonDefault } from '../lib/zodInputSemantics.ts'
import { describeApiParameter, describeApiParameterFields } from './apiParameterDescription.ts'
import { damIdSchema, damPathMaxCodePoints } from './storageAsset.ts'

// The SDK signs every request itself, so these request schemas leave out the `auth` and `nonce`
// envelope that API2's own copies of them validate.

/** Folders one live Portal shares side by side. */
export const damPortalMaxFolders = 20

/** Files one curated Portal shares. */
export const damPortalMaxFiles = 500

/** Portals per page of `GET /file-library/portals`. */
export const damPortalPageSize = 200

/** Portal lifecycle states. */
export const damPortalStates = ['draft', 'published', 'disabled'] as const

/** Brand colors a Portal can use. */
export const damPortalAccents = ['blue', 'green', 'purple', 'gold'] as const

/** Paths are resolved one by one; the service refuses two paths naming the same entry. */
function pathsSchema(maxItems: number, maxCodePoints: number) {
  return z
    .array(zodCodePointLength(z.string(), { min: 1, max: maxCodePoints }))
    .min(1)
    .max(maxItems)
}

function folderPathsSchema(descriptionId: string, description: string) {
  // One more for a trailing slash, which is ignored.
  return describeApiParameter(
    descriptionId,
    pathsSchema(damPortalMaxFolders, damPathMaxCodePoints + 1),
    description,
  )
}

function filePathsSchema(descriptionId: string, description: string) {
  return describeApiParameter(
    descriptionId,
    pathsSchema(damPortalMaxFiles, damPathMaxCodePoints),
    description,
  )
}

const titleSchema = zodCodePointLength(z.string(), { min: 1, max: 200 })
const descriptionSchema = zodCodePointLength(z.string(), { max: 4000 })
const passwordSchema = zodCodePointLength(z.string(), { min: 8, max: 256 })
const expiresAtSchema = z.string().datetime({ offset: true }).nullable()
const revisionSchema = describeApiParameter(
  'damPortalRevision',
  damIdSchema.optional(),
  'The `revision` from your last read of the Portal. When it no longer matches, the change is refused with `DAM_PORTAL_REVISION_CONFLICT` instead of overwriting changes made meanwhile. Omit it to change the latest version.',
)

/** Public request for creating a Portal. */
export const damPortalCreateRequestSchema = z
  .object({
    title: describeApiParameter(
      'damPortalTitle',
      titleSchema,
      'Title guests see, up to 200 characters.',
    ),
    description: describeApiParameter(
      'damPortalDescription',
      zodStableJsonDefault(descriptionSchema, ''),
      'Text guests see below the title, up to 4,000 characters.',
    ),
    allow_downloads: describeApiParameter(
      'damPortalAllowDownloads',
      zodStableJsonDefault(z.boolean(), false),
      'Whether guests may download originals and ZIP archives. Guests can view files either way.',
    ),
    expires_at: describeApiParameter(
      'damPortalExpiresAt',
      expiresAtSchema.optional(),
      'ISO 8601 time after which guests can no longer open the Portal. `null` or omitted means it does not expire.',
    ),
    folders: folderPathsSchema(
      'damPortalCreateFolders',
      `Workspace-relative paths of up to ${damPortalMaxFolders} folders to share, such as \`clients/acme/2026-12\`. The Portal then always shows the folders’ current files. Not combinable with \`files\`.`,
    ).optional(),
    files: filePathsSchema(
      'damPortalCreateFiles',
      `Workspace-relative paths of up to ${damPortalMaxFiles} files to share, such as \`clients/acme/brief.pdf\`. Not combinable with \`folders\`. Leave both out to create an empty Portal and add files later.`,
    ).optional(),
    password: describeApiParameter(
      'damPortalCreatePassword',
      passwordSchema.optional(),
      'Password guests must enter, 8 to 256 characters. Without one, a published Portal opens for anyone with its URL, so publishing it needs `allow_passwordless: true`.',
    ),
  })
  .strict()

/** Public request for one page of the Workspace's Portals. */
export const damPortalListRequestSchema = z
  .object({
    cursor: describeApiParameter(
      'damPortalListCursor',
      damIdSchema.optional(),
      'Value of `next_cursor` from the previous page. Omit it for the first page.',
    ),
  })
  .strict()

/** Public request for changing a Portal's settings, branding or state. */
export const damPortalUpdateRequestSchema = z
  .object({
    revision: revisionSchema,
    title: describeApiParameter('damPortalUpdateTitle', titleSchema.optional(), 'New title.'),
    description: describeApiParameter(
      'damPortalUpdateDescription',
      descriptionSchema.optional(),
      'New description.',
    ),
    allow_downloads: describeApiParameter(
      'damPortalUpdateAllowDownloads',
      z.boolean().optional(),
      'Whether guests may download originals and ZIP archives.',
    ),
    expires_at: describeApiParameter(
      'damPortalUpdateExpiresAt',
      expiresAtSchema.optional(),
      'New expiry as an ISO 8601 time, or `null` to keep the Portal open indefinitely.',
    ),
    password: describeApiParameter(
      'damPortalUpdatePassword',
      passwordSchema.nullable().optional(),
      'New guest password. `null` removes the password, so the Portal opens for anyone with its URL; removing it from a published Portal needs `allow_passwordless: true`. Changing or removing it signs guests out.',
    ),
    folders: folderPathsSchema(
      'damPortalUpdateFolders',
      'Folder paths that replace the shared folders of a Portal created with `folders`.',
    ).optional(),
    brand_name: describeApiParameter(
      'damPortalBrandName',
      zodCodePointLength(z.string(), { max: 200 }).optional(),
      'Name guests see in the Portal header, up to 200 characters.',
    ),
    accent: describeApiParameter(
      'damPortalAccent',
      z.enum(damPortalAccents).optional(),
      'Brand color of the Portal.',
    ),
    show_social_sharing: describeApiParameter(
      'damPortalShowSocialSharing',
      z.boolean().optional(),
      'Whether guests see buttons to share the Portal on social networks.',
    ),
    state: describeApiParameter(
      'damPortalState',
      z.enum(damPortalStates).optional(),
      '`published` opens the Portal to guests, `disabled` closes it while keeping its links, and `draft` takes it back for editing. Publishing needs a password or `allow_passwordless: true`.',
    ),
    allow_passwordless: describeApiParameter(
      'damPortalAllowPasswordless',
      z.literal(true).optional(),
      'Set to `true` to publish a Portal without a password, so anyone with its URL can open it: with `state: published`, or with `password: null` on a published Portal. Without it, both are refused.',
    ),
  })
  .strict()

/** Public request for adding files to a curated Portal. */
export const damPortalFilesAddRequestSchema = z
  .object({
    revision: revisionSchema,
    files: filePathsSchema(
      'damPortalAddFiles',
      `Workspace-relative paths of the files to add. Files already in the Portal are skipped. A Portal holds up to ${damPortalMaxFiles} files.`,
    ),
  })
  .strict()

/** Public request for deleting a Portal. */
export const damPortalDeleteRequestSchema = z.object({ revision: revisionSchema }).strict()

/** Public request for creating a guest link. */
export const damPortalLinkCreateRequestSchema = z
  .object({
    download: describeApiParameter(
      'damPortalLinkDownload',
      zodStableJsonDefault(z.boolean(), false),
      'Whether guests with this link may download originals and ZIP archives.',
    ),
    add: describeApiParameter(
      'damPortalLinkAdd',
      zodStableJsonDefault(z.boolean(), false),
      'Whether guests with this link may add files. For a Portal that shares folders, those folders must review new uploads.',
    ),
    modify: describeApiParameter(
      'damPortalLinkModify',
      zodStableJsonDefault(z.boolean(), false),
      'Whether guests with this link may rename and replace files. For a Portal that shares folders, those folders must review new uploads.',
    ),
    expires_at: describeApiParameter(
      'damPortalLinkExpiresAt',
      expiresAtSchema.optional(),
      'ISO 8601 time when the link stops working. It never outlives the Portal’s own expiry. `null` or omitted means it lasts as long as the Portal.',
    ),
  })
  .strict()

const timestampSchema = z.string().datetime()

/** One Portal as listed. */
export const damPortalSummarySchema = z
  .object(
    describeApiParameterFields(
      'damPortalSummary',
      {
        id: damIdSchema,
        title: z.string(),
        description: z.string(),
        state: z.enum(damPortalStates),
        live: z.boolean(),
        allow_downloads: z.boolean(),
        expires_at: timestampSchema.nullable(),
        created_at: timestampSchema,
        updated_at: timestampSchema,
        revision: damIdSchema,
        url: z.string().min(1),
      },
      {
        id: 'Portal ID.',
        live: 'Whether the Portal shares folders (`true`) or a selection of files (`false`).',
        expires_at: 'When guests can no longer open the Portal, or null.',
        revision:
          'Changes with every change to the Portal. Send it as `revision` to refuse a change when the Portal changed meanwhile.',
        url: 'Address of the Portal. Guests open it with a password or a guest link.',
      },
    ),
  )
  .strict()

/** One shared folder of a live Portal. */
export const damPortalFolderSchema = z
  .object(
    describeApiParameterFields(
      'damPortalFolder',
      {
        id: damIdSchema,
        path: z.string().nullable(),
        name: z.string().nullable(),
        available: z.boolean(),
      },
      {
        path: 'Current path of the folder, or null when it was deleted.',
        name: 'Name guests see for the folder, or null for the folder’s own name.',
        available:
          'Whether guests can open the folder. A deleted or password-protected folder is not available.',
      },
    ),
  )
  .strict()

/** One file a Portal shares. */
export const damPortalFileSchema = z
  .object(
    describeApiParameterFields(
      'damPortalFile',
      {
        id: damIdSchema,
        path: z.string(),
        filename: z.string(),
        mime: z.string().nullable(),
        size: z.number().int().min(0),
      },
      { id: 'Storage asset ID of the file.', size: 'Size in bytes.' },
    ),
  )
  .strict()

/** One Portal with its folders, files and branding. */
export const damPortalDetailSchema = damPortalSummarySchema
  .extend(
    describeApiParameterFields(
      'damPortalDetail',
      {
        has_password: z.boolean(),
        brand_name: z.string().nullable(),
        accent: z.enum(damPortalAccents).nullable(),
        show_social_sharing: z.boolean().optional(),
        folders: z.array(damPortalFolderSchema),
        files: z.array(damPortalFileSchema),
        more_files: z.boolean(),
      },
      {
        has_password: 'Whether guests need a password to open the Portal.',
        brand_name: 'Name in the Portal header, or null when none was set.',
        accent: 'Brand color, or null when none was set.',
        show_social_sharing: 'Whether guests see social sharing buttons.',
        folders: 'Shared folders of a live Portal, in order. Empty for a curated Portal.',
        files: `Files guests can see now: the selection of a curated Portal, or up to ${damPortalMaxFiles} files of a live Portal’s folders.`,
        more_files: 'Whether a live Portal’s folders hold more files than `files` lists.',
      },
    ),
  )
  .strict()

/** Guest link permissions. */
export const damPortalLinkPermissionsSchema = z
  .object({ download: z.boolean(), add: z.boolean(), modify: z.boolean() })
  .strict()

/** One guest link; its secret URL is returned only when it is created. */
export const damPortalLinkSchema = z
  .object(
    describeApiParameterFields(
      'damPortalLinkView',
      {
        id: damIdSchema,
        portal_id: damIdSchema,
        permissions: damPortalLinkPermissionsSchema.nullable(),
        role: z.enum(['admin', 'consumer']),
        expires_at: timestampSchema.nullable(),
        created_at: timestampSchema,
      },
      {
        id: 'Guest link ID. Use it to revoke the link.',
        permissions:
          'What guests with this link may do. Null for links created before permissions existed, which follow `role` and the Portal’s download setting.',
        role: '`admin` links may add or change files, `consumer` links only view (and download, if allowed).',
        expires_at: 'When the link stops working, or null when it lasts as long as the Portal.',
      },
    ),
  )
  .strict()

const okShape = { message: z.string().min(1) }

export const damPortalCreatedResponseSchema = z
  .object({ ...okShape, ok: z.literal('DAM_PORTAL_CREATED'), portal: damPortalDetailSchema })
  .strict()
export const damPortalFoundResponseSchema = z
  .object({ ...okShape, ok: z.literal('DAM_PORTAL_FOUND'), portal: damPortalDetailSchema })
  .strict()
export const damPortalUpdatedResponseSchema = z
  .object({ ...okShape, ok: z.literal('DAM_PORTAL_UPDATED'), portal: damPortalDetailSchema })
  .strict()

export const damPortalsListedResponseSchema = z
  .object({
    ...okShape,
    ok: z.literal('DAM_PORTALS_LISTED'),
    portals: z.array(damPortalSummarySchema).max(damPortalPageSize),
    next_cursor: describeApiParameter(
      'damPortalsNextCursor',
      damIdSchema.nullable(),
      'Send this value as `cursor` to retrieve the next page. Null on the last page.',
    ),
  })
  .strict()

export const damPortalFilesAddedResponseSchema = z
  .object({
    ...okShape,
    ok: z.literal('DAM_PORTAL_FILES_ADDED'),
    added: describeApiParameter(
      'damPortalFilesAdded',
      z.number().int().min(0),
      'How many files were added.',
    ),
    duplicates: describeApiParameter(
      'damPortalFilesDuplicates',
      z.number().int().min(0),
      'How many of the files were already in the Portal.',
    ),
    portal: damPortalDetailSchema,
  })
  .strict()

export const damPortalDeletedResponseSchema = z
  .object({ ...okShape, ok: z.literal('DAM_PORTAL_DELETED'), portal_id: damIdSchema })
  .strict()

export const damPortalLinkCreatedResponseSchema = z
  .object({
    ...okShape,
    ok: z.literal('DAM_PORTAL_LINK_CREATED'),
    link: damPortalLinkSchema,
    url: describeApiParameter(
      'damPortalLinkUrl',
      z.string().min(1),
      'Full guest link to hand to guests. It holds the link’s secret and is shown only once: Transloadit stores only a hash.',
    ),
  })
  .strict()

export const damPortalLinksListedResponseSchema = z
  .object({
    ...okShape,
    ok: z.literal('DAM_PORTAL_LINKS_LISTED'),
    links: z.array(damPortalLinkSchema).max(50),
  })
  .strict()

export const damPortalLinkRevokedResponseSchema = z
  .object({
    ...okShape,
    ok: z.literal('DAM_PORTAL_LINK_REVOKED'),
    link_id: damIdSchema,
  })
  .strict()

export type DamPortalCreateRequest = z.output<typeof damPortalCreateRequestSchema>
export type DamPortalUpdateRequest = z.output<typeof damPortalUpdateRequestSchema>
export type DamPortalFilesAddRequest = z.output<typeof damPortalFilesAddRequestSchema>
export type DamPortalLinkCreateRequest = z.output<typeof damPortalLinkCreateRequestSchema>
export type DamPortalSummary = z.infer<typeof damPortalSummarySchema>
export type DamPortalDetail = z.infer<typeof damPortalDetailSchema>
export type DamPortalLinkSummary = z.infer<typeof damPortalLinkSchema>
