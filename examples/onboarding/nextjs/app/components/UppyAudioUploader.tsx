// #region nextjsUppyAudioUploader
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

interface AudioAssetReceipt extends StorageAssetReceipt {
  readonly mime?: string
}

interface AudioBundle {
  readonly audio: AudioAssetReceipt | null
  readonly waveform: AudioAssetReceipt | null
}

export function Uploader(): ReactNode {
  const dashboardRef = useRef<HTMLDivElement | null>(null)
  const requestIdRef = useRef(0)
  const [bundles, setBundles] = useState<AudioBundle[]>([])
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
        allowedFileTypes: ['audio/*', '.wav', '.mp3', '.m4a', '.ogg'],
      },
    })
      .use(Dashboard, {
        inline: true,
        target,
        width: '100%',
        height: 300,
        note: 'One audio file (WAV, MP3, M4A, or OGG) — encodes MP3 + waveform PNG',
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
        const data = (await response.json()) as { assets: AudioAssetReceipt[] }
        if (!active || requestId !== requestIdRef.current) return
        if (data.assets.length === 0) {
          throw new Error('Assembly produced no stored audio assets.')
        }
        const audio =
          data.assets.find(
            (asset) => asset.mime?.startsWith('audio/') || asset.path.endsWith('.mp3'),
          ) ?? null
        const waveform =
          data.assets.find(
            (asset) => asset.mime?.startsWith('image/') || asset.path.endsWith('.png'),
          ) ?? null
        if (!audio || !waveform) {
          throw new Error('Assembly did not return both an MP3 and a waveform PNG.')
        }
        setBundles((current) => [{ audio, waveform }, ...current])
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
          <span>Encoding MP3, generating waveform, and verifying stored receipts…</span>
        </div>
      )}

      {phase === 'done' && !error && (
        <div
          role="status"
          aria-live="polite"
          className={`${styles.status} ${styles.statusSuccess}`}
        >
          <span>Encoded MP3 and waveform saved privately to Transloadit Storage.</span>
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

      {bundles.length > 0 && (
        <section className={styles.resultsSection} aria-label="Encoded audio results">
          <h2 className={styles.resultsHeading}>Encoded audio</h2>
          {bundles.map((bundle, index) => {
            const audioHref = bundle.audio
              ? getStorageAssetHref(bundle.audio, { action: 'original' })
              : null
            const waveformHref = bundle.waveform
              ? getStorageAssetHref(bundle.waveform, { action: 'original' })
              : null
            const key = bundle.audio?.asset_id ?? bundle.waveform?.asset_id ?? String(index)
            return (
              <figure key={key} className={styles.resultCard}>
                {waveformHref && (
                  <Viewer
                    kind="image"
                    src={waveformHref}
                    alt="Generated audio waveform"
                    className={styles.mediaWaveform}
                  />
                )}
                {audioHref && (
                  <Viewer
                    kind="audio"
                    src={audioHref}
                    preload="metadata"
                    aria-label={bundle.audio?.path ?? 'Encoded MP3'}
                    className={styles.mediaAudio}
                  />
                )}
                <figcaption className={styles.caption}>
                  <span className={styles.captionPath}>
                    {bundle.audio?.path ?? bundle.waveform?.path ?? 'Stored track'}
                  </span>
                  {audioHref && (
                    <a
                      href={audioHref}
                      target="_blank"
                      rel="noreferrer"
                      className={styles.captionLink}
                    >
                      Open MP3
                    </a>
                  )}
                </figcaption>
              </figure>
            )
          })}
        </section>
      )}
    </div>
  )
}
// #endregion nextjsUppyAudioUploader
