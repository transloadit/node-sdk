// #region nextjsAudioAssemblyOptionsRoute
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
      encoded: {
        robot: '/audio/encode',
        use: ':original',
        preset: 'mp3',
        result: true,
      },
      waveform: {
        robot: '/audio/waveform',
        use: 'encoded',
        format: 'image',
        width: 800,
        height: 180,
        background_color: 'f8fafcff',
        outer_color: '2563ebff',
        center_color: '0f172aff',
        result: true,
      },
      stored: {
        robot: '/transloadit/store',
        use: ['encoded', 'waveform'],
        path: `${userUploadPrefix(userId)}\${file.id}.\${file.ext}`,
        conflict_strategy: 'rename',
        result: true,
      },
    },
  })

  return NextResponse.json({ params, signature })
}
// #endregion nextjsAudioAssemblyOptionsRoute
