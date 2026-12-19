import type { StorageRoute, StorageRouteOptions } from '../server.ts'

import { createStorageHandlers, isStorageWorkspace } from '../storageRoute.ts'

/** Next.js App Router options for serving authorized Storage receipts. */
export interface NextStorageRouteOptions
  extends Omit<StorageRouteOptions, 'authKey' | 'authSecret' | 'workspace'> {
  /** Defaults to TRANSLOADIT_KEY at request time. */
  authKey?: string
  /** Defaults to TRANSLOADIT_SECRET at request time. */
  authSecret?: string
  /** Defaults to TRANSLOADIT_WORKSPACE at request time. */
  workspace?: string
}

function isCredential(value: unknown): value is string {
  return typeof value === 'string' && value !== '' && value.trim() === value
}

/** Create GET and HEAD handlers without requiring signing credentials during next build. */
export function createNextStorageRoute(options: NextStorageRouteOptions): StorageRoute {
  const { authKey: key, authSecret: secret, workspace: slug } = options
  let lastProblem: string | undefined
  return createStorageHandlers(options, () => {
    // Only omission selects a default. Null or blank overrides must not select another key.
    const authKey = key === undefined ? process.env.TRANSLOADIT_KEY : key
    const authSecret = secret === undefined ? process.env.TRANSLOADIT_SECRET : secret
    const workspace = slug === undefined ? process.env.TRANSLOADIT_WORKSPACE : slug
    const validKey = isCredential(authKey)
    const validSecret = isCredential(authSecret)
    const validWorkspace = isStorageWorkspace(workspace)
    if (validKey && validSecret && validWorkspace) {
      lastProblem = undefined
      return { authKey, authSecret, workspace }
    }

    // One page can request many renditions. Log only setting names, once per failure.
    const invalid = []
    if (!validKey) invalid.push(key === undefined ? 'TRANSLOADIT_KEY' : 'authKey')
    if (!validSecret) invalid.push(secret === undefined ? 'TRANSLOADIT_SECRET' : 'authSecret')
    if (!validWorkspace) invalid.push(slug === undefined ? 'TRANSLOADIT_WORKSPACE' : 'workspace')
    const problem = invalid.join(', ')
    if (lastProblem !== problem) {
      console.error(`[Viewer] Missing or invalid Storage configuration: ${problem}.`)
      lastProblem = problem
    }
    return undefined
  })
}
