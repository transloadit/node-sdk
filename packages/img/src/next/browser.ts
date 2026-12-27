import type { ReactNode } from 'react'

import type { ImageProps } from './index.tsx'

export { TransloaditPicture } from '../picture.tsx'

/** The server implementation selects Storage Built-ins or an explicitly trusted custom Template. */
export function Image(_props: ImageProps): ReactNode {
  throw new Error(
    'Image is a Server Component. Render it in an App Router page or server component; use TransloaditPicture for an already resolved model in client code.',
  )
}
