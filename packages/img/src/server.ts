import type { StorageAction, StorageAssetReceipt, StorageRenditionPolicy } from './storage.ts'

import { createStorageHandlers, isStorageWorkspace } from './storageRoute.ts'

export type {
  StorageAction,
  StorageAssetReceipt,
  StorageImageReceipt,
  StorageRenditionPolicy,
} from './storage.ts'

/** One live application permission check returning authoritative metadata, never a boolean. */
export interface StorageAuthorizationRequest {
  request: Request
  asset_id: string
  version_id: string
  action: StorageAction
}

/** Explicit, server-owned configuration; this entry reads no environment or Node globals. */
export interface StorageRouteOptions {
  workspace: string
  authKey: string
  authSecret: string
  authorizeAsset: (
    input: StorageAuthorizationRequest,
  ) => StorageAssetReceipt | null | Promise<StorageAssetReceipt | null>
  policy?: StorageRenditionPolicy
  /** Maximum CDN grant lifetime in milliseconds; defaults to five minutes. */
  lifetimeMs?: number
  /**
   * Signing window in milliseconds, at most half the lifetime.
   * Defaults to min(60000, lifetimeMs / 2), rounded down.
   */
  rotationIntervalMs?: number
  /** Trusted CDN override for local testing; never derive from the incoming request. */
  baseUrl?: string
  /** App-controlled development opt-in. Keep false in production. Logs only allowed variants. */
  diagnostics?: boolean
}

/** Standard Web handlers; calling either with an unsupported method returns 405. */
export interface StorageRoute {
  GET: (request: Request) => Promise<Response>
  HEAD: (request: Request) => Promise<Response>
}

/**
 * Reauthorizes every request and redirects only to exact retained versions and pinned Built-ins.
 * No byte proxy, metadata fetch, environment convenience, or shared authorization cache.
 */
export function createStorageRoute(options: StorageRouteOptions): StorageRoute {
  const { workspace, authKey, authSecret } = options
  if (!isStorageWorkspace(workspace)) throw new TypeError('workspace must be a Workspace slug')
  if (typeof authKey !== 'string' || !authKey || typeof authSecret !== 'string' || !authSecret)
    throw new TypeError('Server credentials and authorizeAsset are required')
  const credentials = { workspace, authKey, authSecret }
  return createStorageHandlers(options, () => credentials)
}
