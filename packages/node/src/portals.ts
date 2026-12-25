import type { z } from 'zod'

import type {
  DamPortalDetail,
  DamPortalLinkSummary,
  DamPortalSummary,
  damPortalCreateRequestSchema,
  damPortalDeleteRequestSchema,
  damPortalFilesAddRequestSchema,
  damPortalLinkCreateRequestSchema,
  damPortalListRequestSchema,
  damPortalUpdateRequestSchema,
} from './alphalib/types/damPortal.ts'

// File Library Portals are in alpha: these shapes follow the API and may change before it is
// generally available.

/** A File Library Portal with its shared folders, files and branding. */
export type Portal = DamPortalDetail

/** A File Library Portal as listed, without its folders and files. */
export type PortalSummary = DamPortalSummary

/** A Portal guest link. Its secret URL is only returned when the link is created. */
export type PortalLink = DamPortalLinkSummary

/** Cancels the request when the signal aborts. */
export interface PortalRequestOptions {
  signal?: AbortSignal
}

/** Settings of a new Portal. Share either `folders` or `files`, or neither to add files later. */
export type CreatePortalOptions = z.input<typeof damPortalCreateRequestSchema> &
  PortalRequestOptions

/** Pages through the Workspace's Portals. */
export type ListPortalsOptions = z.input<typeof damPortalListRequestSchema> & PortalRequestOptions

/** Changes to a Portal's settings, branding or state. Omitted fields stay unchanged. */
export type UpdatePortalOptions = z.input<typeof damPortalUpdateRequestSchema> &
  PortalRequestOptions

/** Files to add to a Portal created with `files` (a curated Portal). */
export type AddPortalFilesOptions = z.input<typeof damPortalFilesAddRequestSchema> &
  PortalRequestOptions

/** Refuses the deletion when `revision` no longer matches the Portal. */
export type DeletePortalOptions = z.input<typeof damPortalDeleteRequestSchema> &
  PortalRequestOptions

/** Permissions and expiry of a new guest link. All permissions default to `false`. */
export type CreatePortalLinkOptions = z.input<typeof damPortalLinkCreateRequestSchema> &
  PortalRequestOptions

/** One page of the Workspace's Portals. */
export interface PortalsPage {
  portals: PortalSummary[]
  /** Pass as `cursor` for the next page; null on the last page. */
  next_cursor: string | null
}

/** Outcome of adding files to a curated Portal. */
export interface PortalFilesAdded {
  /** How many files were added. */
  added: number
  /** How many of the files were already in the Portal. */
  duplicates: number
  portal: Portal
}

/** A new guest link. */
export interface PortalLinkCreated {
  link: PortalLink
  /**
   * Secret guest URL. Anyone holding it can open the Portal with the link's permissions, and it
   * is shown only once.
   */
  url: string
}

/** Confirms a deleted Portal. */
export interface PortalDeleted {
  portal_id: string
}

/** Confirms a revoked guest link. */
export interface PortalLinkRevoked {
  link_id: string
}
