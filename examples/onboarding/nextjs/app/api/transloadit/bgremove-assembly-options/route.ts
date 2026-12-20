// #region nextjsBgRemoveAssemblyOptionsRoute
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
      cutout: {
        robot: '/image/bgremove',
        use: ':original',
        format: 'png',
        result: true,
      },
      stored: {
        robot: '/transloadit/store',
        use: 'cutout',
        path: `${userUploadPrefix(userId)}\${file.id}.png`,
        conflict_strategy: 'rename',
        result: true,
      },
    },
  })

  return NextResponse.json({ params, signature })
}
// #endregion nextjsBgRemoveAssemblyOptionsRoute
