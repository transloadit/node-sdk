// #region nextjsUppyUploader
'use client'

import type { StorageAssetReceipt } from '@transloadit/viewer/react'
import type { ReactNode } from 'react'

import { getStorageAssetHref } from '@transloadit/viewer/react'
import { Viewer } from '@transloadit/viewer/react/viewer'
import Uppy from '@uppy/core'
import '@uppy/core/css/style.min.css'
import Dashboard from '@uppy/dashboard'
import '@uppy/dashboard/css/style.min.css'
import Transloadit from '@uppy/transloadit'
import { useEffect, useRef, useState } from 'react'

export function Uploader(): ReactNode {
  const dashboardRef = useRef<HTMLDivElement | null>(null)
  const [assets, setAssets] = useState<StorageAssetReceipt[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const target = dashboardRef.current
    if (!target) return

    const uppy = new Uppy({
      autoProceed: true,
      restrictions: { allowedFileTypes: ['image/*'] },
    })
      .use(Dashboard, {
        inline: true,
        target,
        height: 320,
        proudlyDisplayPoweredByUppy: false,
      })
      .use(Transloadit, {
        waitForEncoding: true,
        async assemblyOptions() {
          const response = await fetch('/api/transloadit/assembly-options', { method: 'POST' })
          if (!response.ok) {
            throw new Error(`Failed to fetch assembly options (${response.status})`)
          }
          return (await response.json()) as { params: string; signature: string }
        },
      })

    uppy.on('upload', () => {
      setError(null)
    })

    uppy.on('transloadit:complete', async (assembly) => {
      if (assembly.ok !== 'ASSEMBLY_COMPLETED' || !assembly.assembly_id) {
        setError(assembly.message ?? 'Assembly did not complete.')
        return
      }
      try {
        const response = await fetch('/api/transloadit/receipts', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ assemblyId: assembly.assembly_id }),
        })
        if (!response.ok) {
          throw new Error(`Failed to verify receipt (${response.status})`)
        }
        const data = (await response.json()) as { assets: StorageAssetReceipt[] }
        if (data.assets.length === 0) {
          throw new Error('Assembly produced no stored assets.')
        }
        setAssets((current) => [...data.assets, ...current])
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to save receipt')
      }
    })

    uppy.on('upload-error', (_file, err) => {
      setError(err.message)
    })

    uppy.on('error', (err) => {
      setError(err.message)
    })

    return () => {
      uppy.destroy()
    }
  }, [])

  return (
    <div>
      <div ref={dashboardRef} />
      {error && <p role="alert">{error}</p>}
      {assets.map((asset) => (
        <Viewer
          key={`${asset.asset_id}:${asset.version_id}`}
          kind="image"
          src={getStorageAssetHref(asset, { action: 'original' })}
          alt={asset.path}
        />
      ))}
    </div>
  )
}
// #endregion nextjsUppyUploader
