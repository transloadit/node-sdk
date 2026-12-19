import { createNextStorageRoute } from '@transloadit/viewer/next'
import catalog from '@transloadit/viewer/next/catalog'

export const { GET, HEAD } = createNextStorageRoute({
  authorizeAsset({ request, action, asset_id, version_id }) {
    if (action !== 'download' || request.headers.get('cookie') !== 'fixture-session=fixture')
      return null
    // Reuse the receipt stored by the fixture CLI in the secretless app.
    const receipt = catalog?.images['website/hero.jpg']
    if (!receipt?.workspace || receipt.asset_id !== asset_id || receipt.version_id !== version_id)
      return null
    return { workspace: receipt.workspace, asset_id, version_id, path: receipt.path }
  },
})
