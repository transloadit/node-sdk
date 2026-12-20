// #region nextjsUppyDocumentUploader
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
      restrictions: {
        maxNumberOfFiles: 1,
        allowedFileTypes: ['application/pdf', '.pdf'],
      },
    })
      .use(Dashboard, {
        inline: true,
        target,
        width: '100%',
        height: 300,
        note: 'One PDF document — generates up to 6 PNG page previews',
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
          throw new Error('Assembly produced no stored page previews.')
        }
        setAssets(data.assets)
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
          <span>Rendering PDF page previews and verifying stored receipts…</span>
        </div>
      )}

      {phase === 'done' && !error && (
        <div
          role="status"
          aria-live="polite"
          className={`${styles.status} ${styles.statusSuccess}`}
        >
          <span>
            Rendered {assets.length} page {assets.length === 1 ? 'preview' : 'previews'} privately
            in Transloadit Storage.
          </span>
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
        <section className={styles.resultsSection} aria-label="PDF page previews">
          <h2 className={styles.resultsHeading}>Page previews ({assets.length})</h2>
          <div className={styles.thumbGrid}>
            {assets.map((asset, index) => {
              const href = getStorageAssetHref(asset, { action: 'original' })
              return (
                <figure key={`${asset.asset_id}:${asset.version_id}`} className={styles.resultCard}>
                  <span className={styles.pageBadge}>Page {index + 1}</span>
                  <Viewer
                    kind="image"
                    src={href}
                    alt={`Page ${index + 1} preview`}
                    className={styles.mediaImage}
                  />
                  <figcaption className={styles.caption}>
                    <span className={styles.captionPath}>{asset.path}</span>
                    <a href={href} target="_blank" rel="noreferrer" className={styles.captionLink}>
                      Open PNG
                    </a>
                  </figcaption>
                </figure>
              )
            })}
          </div>
        </section>
      )}
    </div>
  )
}
// #endregion nextjsUppyDocumentUploader
