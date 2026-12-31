import { Options, RequestError } from 'got'

import { isPresent, isRecord } from './alphalib/object.ts'

interface TrimRequestErrorOptions {
  /** Request headers to leave out, like `Authorization`. */
  headers: Record<string, string>
  /** Values to replace wherever the error or the response repeats them. */
  values: string[]
}

const requestQueryPattern = /\?[^\s"'<>]*\b(?:signature|params)=[^\s"'<>]*/g

function trimUrl(url: string | URL): URL {
  const trimmed = new URL(url)
  trimmed.username = ''
  trimmed.password = ''
  trimmed.search = ''
  trimmed.hash = ''
  return trimmed
}

/** Whether the API uses this text as an error code or Assembly ID, which programs depend on. */
function isApiIdentifier(text: string, body: unknown): boolean {
  if (!isRecord(body)) return false
  const { assembly_id: id, error: code } = body
  return (
    (typeof id === 'string' && /^[0-9a-f]{32}$/.test(id) && id.includes(text)) ||
    (typeof code === 'string' && /^[A-Z0-9_]+$/.test(code) && code.includes(text))
  )
}

/**
 * Limits a got error to what describes the failure, because apps log error objects as a whole. got
 * attaches the entire request: its headers, its form, its query, and the streams that hold them.
 * The error keeps its class, code, message, options, response and cause.
 */
export function trimRequestError(
  error: RequestError,
  { headers, values }: TrimRequestErrorOptions,
): void {
  const { options, response } = error
  const requestUrls = [options?.url, response?.requestUrl, ...(response?.redirectUrls ?? [])]
    .filter(isPresent)
    .map((url) => new URL(url))
  const removed = [
    ...values,
    // Short values, such as `true`, also occur in unrelated text.
    ...Object.values(headers).filter(
      (value) => value.length >= 8 && !isApiIdentifier(value, response?.body),
    ),
    // Longest first, because a value can contain another one.
  ].sort((a, b) => b.length - a.length)
  const requestQuery = response?.requestUrl ? new URL(response.requestUrl).search : ''
  const replaceValues = (text: string): string => {
    let result = text
    for (const value of removed) {
      if (value !== '') result = result.replaceAll(value, '[removed]')
    }
    return result
  }
  const trimText = (text: string): string => {
    let result = text
    for (const url of requestUrls) result = result.replaceAll(url.href, trimUrl(url).href)
    return replaceValues(result.replace(requestQueryPattern, ''))
  }
  // An answer can name URLs with a query of their own, so this only removes that of the request.
  const trimAnswer = (text: string): string =>
    replaceValues(requestQuery === '' ? text : text.replaceAll(requestQuery, ''))
  const trimData = (data: unknown, trim: (text: string) => string): unknown => {
    if (typeof data === 'string') return trim(data)
    if (Array.isArray(data)) return data.map((item) => trimData(item, trim))
    if (!isRecord(data)) return data
    return Object.fromEntries(
      Object.entries(data).map(([key, value]) => [key, trimData(value, trim)]),
    )
  }

  let current: unknown = error
  const visited = new Set<unknown>()
  while (current instanceof Error && isRecord(current) && !visited.has(current)) {
    visited.add(current)
    // `input` is what Node.js and got call an invalid URL.
    for (const key of ['message', 'stack', 'input']) {
      const text = current[key]
      if (typeof text !== 'string') continue
      const trimmed = trimText(text)
      if (trimmed === text) continue
      Object.defineProperty(current, key, { configurable: true, value: trimmed, writable: true })
    }
    // got adds the options to an error about the options themselves.
    if (!(current instanceof RequestError)) delete current.options
    current = current.cause
  }

  if (options) {
    const { followRedirect, method, responseType, retry, timeout, url } = options
    const omitted = new Set([
      'authorization',
      ...Object.keys(headers).map((name) => name.toLowerCase()),
    ])
    Object.defineProperty(error, 'options', {
      value: new Options({
        followRedirect,
        headers: Object.fromEntries(
          Object.entries(options.headers).filter(([name]) => !omitted.has(name.toLowerCase())),
        ),
        method,
        responseType,
        retry,
        timeout,
        // Options refuses other protocols, which can be the failure that this error describes.
        ...(url && /^https?:/.test(String(url)) ? { url: trimUrl(url) } : {}),
      }),
    })
  }
  if (response) {
    // The original is a stream that leads back to the request. got has read it to its end by now,
    // so its stream methods have nothing left to offer.
    Object.defineProperty(error, 'response', {
      value: {
        body: trimData(response.body, trimAnswer),
        headers: trimData(response.headers, trimText),
        ip: response.ip,
        isFromCache: response.isFromCache,
        ok: response.ok,
        // One byte per character, so that any content stays the same.
        rawBody:
          response.rawBody &&
          Buffer.from(trimAnswer(response.rawBody.toString('latin1')), 'latin1'),
        redirectUrls: response.redirectUrls?.map(trimUrl),
        requestUrl: response.requestUrl && trimUrl(response.requestUrl),
        retryCount: response.retryCount,
        statusCode: response.statusCode,
        statusMessage: response.statusMessage && trimText(response.statusMessage),
        timings: response.timings,
        url: response.url && trimUrl(response.url).href,
      },
    })
  }
  if (error.request) Object.defineProperty(error, 'request', { value: undefined })
}
