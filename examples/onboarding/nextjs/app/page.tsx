// #region nextjsPage
import type { ReactNode } from 'react'

import { Uploader } from '@/app/components/Uploader'
import styles from '@/app/components/Uploader.module.css'

export default function Page(): ReactNode {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Upload an image</h1>
        <p className={styles.subtitle}>
          Files upload directly to Transloadit, resize to 640px WebP, and serve privately from
          Transloadit Storage.
        </p>
      </header>
      <Uploader />
    </main>
  )
}
// #endregion nextjsPage
