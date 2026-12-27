// #region serverUpload
import type { StoredAsset } from '@transloadit/node'

import { Transloadit } from '@transloadit/node'

export async function uploadAndStoreImage(
  filePath: string,
): Promise<{ asset: StoredAsset; url: string }> {
  const authKey = process.env.TRANSLOADIT_KEY
  const authSecret = process.env.TRANSLOADIT_SECRET
  const workspace = process.env.TRANSLOADIT_WORKSPACE
  if (!authKey || !authSecret || !workspace) {
    throw new Error('Set TRANSLOADIT_KEY, TRANSLOADIT_SECRET, and TRANSLOADIT_WORKSPACE.')
  }

  const client = new Transloadit({ authKey, authSecret })

  const assembly = await client.createAssembly({
    files: { file: filePath },
    params: {
      steps: {
        resized: {
          robot: '/image/resize',
          use: ':original',
          width: 640,
          format: 'webp',
          result: true,
        },
        stored: {
          robot: '/transloadit/store',
          use: 'resized',
          path: 'uploads/${file.id}.webp',
          conflict_strategy: 'rename',
          result: true,
        },
      },
    },
    waitForCompletion: true,
  })

  if (!assembly.assembly_id) {
    throw new Error('Assembly did not return an assembly_id.')
  }

  const results = await client.getStoredAssemblyResults({
    assemblyId: assembly.assembly_id,
    workspace,
  })
  const first = results[0]
  if (!first) {
    throw new Error('Assembly did not produce a stored asset.')
  }

  const url = client.getStoredAssetUrl(first.asset)
  return { asset: first.asset, url }
}
// #endregion serverUpload
