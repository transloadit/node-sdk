// #region nextjsVideoUploader
'use client'

import type { StorageAssetReceipt } from '@transloadit/viewer/react'
import type { ChangeEvent, ReactNode } from 'react'

import { getStorageAssetHref } from '@transloadit/viewer/react'
import { Video } from '@transloadit/viewer/react/video'
import Uppy from '@uppy/core'
import Transloadit from '@uppy/transloadit'
import { useEffect, useRef, useState } from 'react'

import styles from './Uploader.module.css'

type UploadPhase = 'idle' | 'uploading' | 'verifying' | 'done'

export function Uploader(): ReactNode {
  const uppyRef = useRef<Uppy | null>(null)
  const [assets, setAssets] = useState<StorageAssetReceipt[]>([])
  const [phase, setPhase] = useState<UploadPhase>('idle')
  const [progress, setProgress] = useState(0)
  const [fileName, setFileName] = useState<string | null>(null)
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
      setPhase('uploading')
      setProgress(0)
    })

    uppy.on('progress', (percent) => {
      setProgress(percent)
      if (percent >= 100) {
        setPhase((current) => (current === 'uploading' ? 'verifying' : current))
      }
    })

    uppy.on('transloadit:complete', async (assembly) => {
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
        if (data.assets.length === 0) {
          throw new Error('Assembly produced no stored assets.')
        }
        setAssets((current) => [...data.assets, ...current])
        setPhase('done')
      } catch (err) {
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
    setFileName(file.name)
    setPhase('uploading')
    setProgress(0)
    try {
      uppy.addFile({ name: file.name, type: file.type, data: file })
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to queue file')
      setPhase('idle')
    } finally {
      event.target.value = ''
    }
  }

  const busy = phase === 'uploading' || phase === 'verifying'

  return (
    <div className={styles.stack}>
      <label className={`${styles.dropzone} ${busy ? styles.dropzoneDisabled : ''}`}>
        <span className={styles.button}>{busy ? 'Encoding…' : 'Choose a video'}</span>
        <span className={styles.hint}>
          {fileName && phase === 'done'
            ? `Last uploaded: ${fileName} — select another video to upload again`
            : 'MP4, MOV, or WebM — encoded to 720p web MP4'}
        </span>
        <input
          type="file"
          accept="video/*"
          disabled={busy}
          onChange={handleChange}
          className={styles.srOnly}
        />
      </label>

      {phase === 'uploading' && (
        <div role="status" aria-live="polite" className={styles.status}>
          <span>
            Uploading {fileName ?? 'video'}… {progress}%
          </span>
          <div className={styles.progressTrack}>
            <div className={styles.progressFill} style={{ width: `${progress}%` }} />
          </div>
        </div>
      )}

      {phase === 'verifying' && (
        <div role="status" aria-live="polite" className={styles.status}>
          <span>Encoding 720p MP4 and verifying stored receipt…</span>
        </div>
      )}

      {phase === 'done' && !error && (
        <div
          role="status"
          aria-live="polite"
          className={`${styles.status} ${styles.statusSuccess}`}
        >
          <span>Encoded and saved privately to Transloadit Storage.</span>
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
        <section className={styles.resultsSection} aria-label="Stored results">
          <h2 className={styles.resultsHeading}>Stored results</h2>
          {assets.map((asset) => {
            const href = getStorageAssetHref(asset, { action: 'original' })
            return (
              <figure key={`${asset.asset_id}:${asset.version_id}`} className={styles.resultCard}>
                <Video
                  src={asset}
                  preload="metadata"
                  aria-label={asset.path}
                  className={styles.mediaVideo}
                />
                <figcaption className={styles.caption}>
                  <span className={styles.captionPath}>{asset.path}</span>
                  <a href={href} target="_blank" rel="noreferrer" className={styles.captionLink}>
                    Open original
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
// #endregion nextjsVideoUploader
