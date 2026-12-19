/** Keep all Storage responses private, including errors before authorization. */
export function respond(
  request: Request,
  status: number,
  message: string,
  headers?: HeadersInit,
): Response {
  const responseHeaders = new Headers(headers)
  responseHeaders.set('Cache-Control', 'private, no-store')
  responseHeaders.set('Vary', 'Cookie, Authorization')
  responseHeaders.set('Referrer-Policy', 'no-referrer')
  return new Response(request.method === 'HEAD' ? null : message, {
    status,
    headers: responseHeaders,
  })
}
