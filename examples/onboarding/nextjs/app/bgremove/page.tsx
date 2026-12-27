// #region nextjsBgRemovePage
import type { ReactNode } from 'react'

import { Uploader } from '@/app/components/Uploader'
import styles from '@/app/components/Uploader.module.css'

export default function Page(): ReactNode {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Remove image background</h1>
        <p className={styles.subtitle}>
          Upload a photo directly to Transloadit to remove its background with AI into a transparent
          PNG, stored privately in Transloadit Storage.
        </p>
      </header>
      <Uploader />
    </main>
  )
}
// #endregion nextjsBgRemovePage
