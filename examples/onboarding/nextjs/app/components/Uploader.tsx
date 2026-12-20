// #region nextjsUploader
'use client'

import type { StorageAssetReceipt } from '@transloadit/viewer/react'
import type { ChangeEvent, ReactNode } from 'react'

import { getStorageAssetHref } from '@transloadit/viewer/react'
import { Viewer } from '@transloadit/viewer/react/viewer'
import Uppy from '@uppy/core'
import Transloadit from '@uppy/transloadit'
import { useEffect, useRef, useState } from 'react'

export function Uploader(): ReactNode {
  const uppyRef = useRef<Uppy | null>(null)
  const [assets, setAssets] = useState<StorageAssetReceipt[]>([])
  const [uploading, setUploading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const uppy = new Uppy({ autoProceed: true }).use(Transloadit, {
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
        setUploading(false)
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
      } finally {
        setUploading(false)
      }
    })

    uppy.on('upload-error', (_file, err) => {
      setError(err.message)
      setUploading(false)
    })

    uppy.on('error', (err) => {
      setError(err.message)
      setUploading(false)
    })

    uppyRef.current = uppy
    return () => {
      uppy.destroy()
      uppyRef.current = null
    }
  }, [])

  function handleChange(event: ChangeEvent<HTMLInputElement>): void {
    const file = event.target.files?.[0]
    const uppy = uppyRef.current
    if (!file || !uppy) return
    setError(null)
    setUploading(true)
    try {
      uppy.addFile({ name: file.name, type: file.type, data: file })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue file')
      setUploading(false)
    } finally {
      event.target.value = ''
    }
  }

  return (
    <div>
      <input type="file" accept="image/*" disabled={uploading} onChange={handleChange} />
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
// #endregion nextjsUploader
