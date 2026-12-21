// #region nextjsDocumentPage
import type { ReactNode } from 'react'

import { Uploader } from '@/app/components/Uploader'
import styles from '@/app/components/Uploader.module.css'

export default function Page(): ReactNode {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <h1 className={styles.title}>Generate PDF page previews</h1>
        <p className={styles.subtitle}>
          Upload a PDF directly to Transloadit to render PNG page thumbnails and serve them
          privately from Transloadit Storage.
        </p>
      </header>
      <Uploader />
    </main>
  )
}
// #endregion nextjsDocumentPage
