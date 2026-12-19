// #region nextjsReceiptsRoute
import { Transloadit } from '@transloadit/node'
import { NextResponse } from 'next/server'

import { getSessionUserId, saveReceipt, userUploadPrefix } from '@/lib/receiptStore'

export async function POST(request: Request): Promise<NextResponse> {
  const userId = getSessionUserId(request)
  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized.' }, { status: 401 })
  }

  const authKey = process.env.TRANSLOADIT_KEY
  const authSecret = process.env.TRANSLOADIT_SECRET
  const workspace = process.env.TRANSLOADIT_WORKSPACE
  if (!authKey || !authSecret || !workspace) {
    return NextResponse.json(
      { error: 'Set TRANSLOADIT_KEY, TRANSLOADIT_SECRET, and TRANSLOADIT_WORKSPACE.' },
      { status: 500 },
    )
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body.' }, { status: 400 })
  }

  const assemblyId =
    typeof body === 'object' &&
    body !== null &&
    'assemblyId' in body &&
    typeof body.assemblyId === 'string'
      ? body.assemblyId.trim()
      : ''
  if (!assemblyId) {
    return NextResponse.json({ error: 'assemblyId is required.' }, { status: 400 })
  }

  const client = new Transloadit({ authKey, authSecret })
  const results = await client.getStoredAssemblyResults({ assemblyId, workspace })
  const assets = results.map((result) => result.asset)
  const expectedPrefix = userUploadPrefix(userId)
  if (assets.some((asset) => !asset.path.startsWith(expectedPrefix))) {
    return NextResponse.json(
      { error: 'Assembly contains assets outside your user prefix.' },
      { status: 403 },
    )
  }

  for (const asset of assets) {
    saveReceipt(userId, asset)
  }

  return NextResponse.json({ assets })
}
// #endregion nextjsReceiptsRoute
