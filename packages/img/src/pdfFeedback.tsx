import type { ReactNode, RefObject } from 'react'

import type { DocumentPreviewReason } from './document.ts'

import { useEffect, useLayoutEffect, useRef } from 'react'

export function PdfFailure({
  onError,
  reason,
  children,
}: {
  onError?: (reason: DocumentPreviewReason) => void
  reason: DocumentPreviewReason
  children?: ReactNode
}): ReactNode {
  const reported = useRef(false)
  useEffect(() => {
    if (!reported.current) onError?.(reason)
    reported.current = true
  }, [onError, reason])
  return children
}

export function PdfRetry({
  retry,
  retryHost,
  label = 'Retry PDF',
}: {
  retry: () => void
  retryHost: RefObject<HTMLElement | null>
  label?: string
}): ReactNode {
  const button = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    if (document.activeElement === retryHost.current) button.current?.focus()
  }, [retryHost])
  return (
    <div>
      <p role="alert">Could not display this PDF.</p>
      <button ref={button} type="button" onClick={retry}>
        {label}
      </button>
    </div>
  )
}
