// #region nextjsReceiptStore
import type { StorageAssetReceipt } from '@transloadit/viewer/react'

const ownerIdPattern = /^[a-zA-Z0-9_-]+$/

// Local single-process demo store only. Persist receipts in a database
// (Postgres, SQLite, Convex, etc.) before deploying to serverless or multi-instance hosting.
const receipts = new Map<string, StorageAssetReceipt>()

function assertOwnerId(ownerId: string): void {
  if (!ownerIdPattern.test(ownerId)) {
    throw new TypeError('ownerId must contain only letters, digits, underscores, or hyphens.')
  }
}

export function userUploadPrefix(ownerId: string): string {
  assertOwnerId(ownerId)
  return `uploads/${ownerId}/`
}

export function getSessionUserId(request: Request): string | null {
  // Replace with your auth session check (Auth.js, Clerk, Convex, etc.).
  void request
  return null
}

export function saveReceipt(ownerId: string, receipt: StorageAssetReceipt): void {
  assertOwnerId(ownerId)
  receipts.set(`${ownerId}:${receipt.asset_id}:${receipt.version_id}`, receipt)
}

export function getReceipt(
  ownerId: string,
  assetId: string,
  versionId: string,
): StorageAssetReceipt | undefined {
  assertOwnerId(ownerId)
  return receipts.get(`${ownerId}:${assetId}:${versionId}`)
}
// #endregion nextjsReceiptStore

export function clearReceipts(): void {
  receipts.clear()
}
