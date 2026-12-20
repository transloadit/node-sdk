// #region nextjsAudioPage
import type { ReactNode } from 'react'

import { Uploader } from '@/app/components/Uploader'
import styles from '@/app/components/Uploader.module.css'

export default function Page(): ReactNode {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Encode audio with waveform</h1>
        <p className={styles.subtitle}>
          Upload audio directly to Transloadit to encode an MP3 and generate a waveform image in one
          Assembly, served privately from Transloadit Storage.
        </p>
      </header>
      <Uploader />
    </main>
  )
}
// #endregion nextjsAudioPage
