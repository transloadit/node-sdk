'use client'

import type { ReactNode } from 'react'

import type { Preview, PreviewOptions } from './embed.ts'

import { useLayoutEffect, useRef } from 'react'

import { preview } from './embed.ts'
import { styleEmbed } from './embedFrame.ts'

/** Pass a complete share URL or the token and its Workspace slug. */
export type DocumentEmbedProps = Omit<PreviewOptions, 'workspace'> &
  (
    | { src: string; token?: never; workspace?: never }
    | { src?: never; token: string; workspace: string }
  )

/** Mount a hosted reader on the client so the bridge is listening when the frame opens. */
export function DocumentEmbed(props: DocumentEmbedProps): ReactNode {
  const container = useRef<HTMLDivElement>(null)
  const instance = useRef<Preview | null>(null)
  const { workspace, page, zoom, lang } = props
  const source = props.src ?? props.token

  useLayoutEffect(() => {
    if (!container.current) return
    const viewer = preview(container.current, source, { workspace, page, zoom, lang })
    instance.current = viewer
    return () => {
      instance.current = null
      viewer.destroy()
    }
  }, [source, workspace, page, zoom, lang])

  // Changing callbacks, title or dimensions must not reset the reader's position.
  useLayoutEffect(() => {
    const viewer = instance.current
    if (!viewer) return
    styleEmbed(viewer.iframe, props)
    const preparing = props.onPreparing && viewer.on('preparing', props.onPreparing)
    const ready = props.onReady && viewer.on('ready', props.onReady)
    const pageChange = props.onPageChange && viewer.on('pageChange', props.onPageChange)
    const error = props.onError && viewer.on('error', props.onError)
    return () => {
      preparing?.()
      ready?.()
      pageChange?.()
      error?.()
    }
  })

  return <div ref={container} />
}
