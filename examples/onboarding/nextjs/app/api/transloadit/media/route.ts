// #region nextjsMediaRoute
import { createNextStorageRoute } from '@transloadit/viewer/next'

import { getReceipt, getSessionUserId } from '@/lib/receiptStore'

export const { GET, HEAD } = createNextStorageRoute({
  authorizeAsset({ request, asset_id, version_id }) {
    const userId = getSessionUserId(request)
    if (!userId) return null
    return getReceipt(userId, asset_id, version_id) ?? null
  },
})
// #endregion nextjsMediaRoute
