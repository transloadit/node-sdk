const DEFAULT_LISTEN_HOST = '127.0.0.1'

/**
 * Returns the address to pass to `server.listen()`. An omitted or blank host becomes the default,
 * because Node listens on all interfaces without a host.
 */
export function normalizeListenHost(host: string | undefined): string {
  const trimmed = host?.trim()
  if (!trimmed) {
    return DEFAULT_LISTEN_HOST
  }

  const normalized = trimmed.replace(/^\[(.*)\]$/, '$1')
  if (!normalized || /[\s[\]]/.test(normalized)) {
    throw new Error(`Invalid host: ${host}`)
  }

  return normalized
}
