import { createNextStorageRoute } from '@transloadit/viewer/next'

// A configured server reaches this denial. A missing signing configuration fails earlier.
export const { GET, HEAD } = createNextStorageRoute({ authorizeAsset: () => null })
