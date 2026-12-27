// #region nextjsAssemblyOptionsRoute
import { Transloadit } from '@transloadit/node'
import { NextResponse } from 'next/server'

import { getSessionUserId, userUploadPrefix } from '@/lib/receiptStore'

export function POST(request: Request): NextResponse {
  const userId = getSessionUserId(request)
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  }

  const authKey = process.env.TRANSLOADIT_KEY
  const authSecret = process.env.TRANSLOADIT_SECRET
  if (!authKey || !authSecret) {
    return NextResponse.json(
      { error: 'Set TRANSLOADIT_KEY and TRANSLOADIT_SECRET.' },
      { status: 500 },
    )
  }

  const client = new Transloadit({ authKey, authSecret })
  const { params, signature } = client.calcSignature({
    steps: {
      resized: {
        robot: '/image/resize',
        use: ':original',
        width: 640,
        format: 'webp',
        result: true,
      },
      stored: {
        robot: '/transloadit/store',
        use: 'resized',
        path: `${userUploadPrefix(userId)}\${file.id}.webp`,
        conflict_strategy: 'rename',
        result: true,
      },
    },
  })

  return NextResponse.json({ params, signature })
}
// #endregion nextjsAssemblyOptionsRoute
