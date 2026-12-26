// #region nextjsVideoPage
import type { ReactNode } from 'react'

import { Uploader } from '@/app/components/Uploader'
import styles from '@/app/components/Uploader.module.css'

export default function Page(): ReactNode {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Upload a video</h1>
        <p className={styles.subtitle}>
          Videos upload directly to Transloadit, encode to 720p web MP4, and play privately from
          Transloadit Storage.
        </p>
      </header>
      <Uploader />
    </main>
  )
}
// #endregion nextjsVideoPage
