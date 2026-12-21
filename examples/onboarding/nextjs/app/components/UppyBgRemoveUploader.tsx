// #region nextjsUppyBgRemoveUploader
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

import styles from './Uploader.module.css'

type UploadPhase = 'idle' | 'uploading' | 'verifying' | 'done'

export function Uploader(): ReactNode {
  const dashboardRef = useRef<HTMLDivElement | null>(null)
  const requestIdRef = useRef(0)
  const [assets, setAssets] = useState<StorageAssetReceipt[]>([])
  const [phase, setPhase] = useState<UploadPhase>('idle')
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const target = dashboardRef.current
    if (!target) return
    let active = true

    const uppy = new Uppy({
      autoProceed: true,
      restrictions: { maxNumberOfFiles: 1, allowedFileTypes: ['image/*'] },
    })
      .use(Dashboard, {
        inline: true,
        target,
        width: '100%',
        height: 300,
        note: 'PNG, JPEG, or WebP — removes background to transparent PNG with AI',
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
      requestIdRef.current += 1
      setError(null)
      setPhase('uploading')
    })

    uppy.on('cancel-all', () => {
      requestIdRef.current += 1
      setError(null)
      setPhase('idle')
    })

    uppy.on('transloadit:complete', async (assembly) => {
      const requestId = ++requestIdRef.current
      if (assembly.ok !== 'ASSEMBLY_COMPLETED' || !assembly.assembly_id) {
        setError(assembly.message ?? 'Assembly did not complete.')
        setPhase('idle')
        return
      }
      setPhase('verifying')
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
        if (!active || requestId !== requestIdRef.current) return
        if (data.assets.length === 0) {
          throw new Error('Assembly produced no stored cutout.')
        }
        setAssets((current) => [...data.assets, ...current])
        setPhase('done')
      } catch (err) {
        if (!active || requestId !== requestIdRef.current) return
        setError(err instanceof Error ? err.message : 'Failed to save receipt')
        setPhase('idle')
      }
    })

    uppy.on('upload-error', (_file, err) => {
      setError(err.message)
      setPhase('idle')
    })

    uppy.on('error', (err) => {
      setError(err.message)
      setPhase('idle')
    })

    return () => {
      active = false
      requestIdRef.current += 1
      uppy.destroy()
    }
  }, [])

  return (
    <div className={styles.stack}>
      <div className={styles.dashboardFrame}>
        <div ref={dashboardRef} />
      </div>

      {phase === 'verifying' && (
        <div role="status" aria-live="polite" className={styles.status}>
          <span>Removing background with AI and verifying stored PNG…</span>
        </div>
      )}

      {phase === 'done' && !error && (
        <div
          role="status"
          aria-live="polite"
          className={`${styles.status} ${styles.statusSuccess}`}
        >
          <span>Transparent PNG cutout saved privately to Transloadit Storage.</span>
        </div>
      )}

      {error && (
        <div role="alert" className={styles.alert}>
          <span>{error}</span>
          <button type="button" className={styles.retryButton} onClick={() => setError(null)}>
            Dismiss
          </button>
        </div>
      )}

      {assets.length > 0 && (
        <section className={styles.resultsSection} aria-label="Transparent cutouts">
          <h2 className={styles.resultsHeading}>Transparent cutout</h2>
          {assets.map((asset) => {
            const href = getStorageAssetHref(asset, { action: 'original' })
            return (
              <figure key={`${asset.asset_id}:${asset.version_id}`} className={styles.resultCard}>
                <div className={styles.checkerboard}>
                  <Viewer kind="image" src={href} alt={asset.path} className={styles.mediaImage} />
                </div>
                <figcaption className={styles.caption}>
                  <span className={styles.captionPath}>{asset.path}</span>
                  <a href={href} target="_blank" rel="noreferrer" className={styles.captionLink}>
                    Open PNG
                  </a>
                </figcaption>
              </figure>
            )
          })}
        </section>
      )}
    </div>
  )
}
// #endregion nextjsUppyBgRemoveUploader
