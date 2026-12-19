import type { StorageRoute, StorageRouteOptions } from '../server.ts'

import { createStorageRoute } from '../server.ts'
import { snapshotStoragePolicy } from '../storage.ts'
import { respond } from '../storageResponse.ts'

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

function configured(value: string | undefined): string | undefined {
  return value?.trim() ? value : undefined
}

/** Create GET and HEAD handlers without requiring signing credentials during next build. */
export function createNextStorageRoute(options: NextStorageRouteOptions): StorageRoute {
  const { authKey: key, authSecret: secret, workspace: slug, ...routeOptions } = options
  if (routeOptions.policy) routeOptions.policy = snapshotStoragePolicy(routeOptions.policy)
  let cached:
    | { authKey: string; authSecret: string; workspace: string; route: StorageRoute }
    | undefined

  async function handle(request: Request): Promise<Response> {
    // Cache Components must see a request-time read even when configuration is missing.
    void request.url
    const authKey = configured(key ?? process.env.TRANSLOADIT_KEY)
    const authSecret = configured(secret ?? process.env.TRANSLOADIT_SECRET)
    const workspace = configured(slug ?? process.env.TRANSLOADIT_WORKSPACE)
    if (!authKey || !authSecret || !workspace) {
      const missing = []
      if (!authKey) missing.push(key === undefined ? 'TRANSLOADIT_KEY' : 'authKey')
      if (!authSecret) missing.push(secret === undefined ? 'TRANSLOADIT_SECRET' : 'authSecret')
      if (!workspace) missing.push(slug === undefined ? 'TRANSLOADIT_WORKSPACE' : 'workspace')
      console.error(`[Viewer] Missing Storage configuration: ${missing.join(', ')}.`)
      return respond(request, 500, 'Storage route is not configured.')
    }

    // Reuse only the validated handler. Each call still authorizes the incoming request.
    if (
      cached?.authKey !== authKey ||
      cached.authSecret !== authSecret ||
      cached.workspace !== workspace
    ) {
      try {
        const route = createStorageRoute({ ...routeOptions, authKey, authSecret, workspace })
        cached = { authKey, authSecret, workspace, route }
      } catch {
        console.error(
          '[Viewer] Invalid Storage route configuration. Check workspace and route options.',
        )
        return respond(request, 500, 'Storage route is not configured.')
      }
    }
    const handler = request.method === 'HEAD' ? cached.route.HEAD : cached.route.GET
    return await handler(request)
  }
  return { GET: handle, HEAD: handle }
}
