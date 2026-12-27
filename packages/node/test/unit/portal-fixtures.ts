/** Canonical 22-character IDs; the last character carries only two bits, so it ends in A/Q/g/w. */
export const portalId = `${'P'.repeat(21)}A`
export const otherPortalId = `${'O'.repeat(21)}A`
export const linkId = `${'L'.repeat(21)}A`

export const portalSummary = {
  id: portalId,
  title: 'Spring campaign',
  description: '',
  state: 'draft',
  live: false,
  allow_downloads: false,
  expires_at: null,
  created_at: '2026-12-01T10:00:00.000Z',
  updated_at: '2026-12-01T10:00:00.000Z',
  revision: `${'R'.repeat(21)}A`,
  url: 'https://example.invalid/portals/spring',
} as const

export const portal = {
  ...portalSummary,
  has_password: false,
  brand_name: null,
  accent: null,
  folders: [],
  files: [
    {
      id: `${'F'.repeat(21)}A`,
      path: 'campaigns/spring/brief.pdf',
      filename: 'brief.pdf',
      mime: 'application/pdf',
      size: 1024,
    },
  ],
  more_files: false,
} as const

export const portalLink = {
  id: linkId,
  portal_id: portalId,
  permissions: { download: true, add: false, modify: false },
  role: 'consumer',
  expires_at: null,
  created_at: '2026-12-01T10:05:00.000Z',
} as const

export const portalLinkUrl = 'https://example.invalid/portals/spring?link=secret'

/** The JSON `params` field of a multipart request body. */
export function formParams(body: unknown): Record<string, unknown> {
  const encoded = String(body)
  const params = /name="params"\r\n\r\n([^\r\n]+)/.exec(encoded)?.[1]
  if (params === undefined) throw new Error('The request has no params field')
  return JSON.parse(params)
}
