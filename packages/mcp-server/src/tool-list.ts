import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { RequestHandlerExtra } from '@modelcontextprotocol/sdk/shared/protocol.js'
import type { ServerNotification, ServerRequest } from '@modelcontextprotocol/sdk/types.js'

import { isRecord } from './json.ts'

export type RequestExtra = RequestHandlerExtra<ServerRequest, ServerNotification>
type RequestHandler = (request: unknown, extra: RequestExtra) => Promise<unknown>

const isRequestHandler = (value: unknown): value is RequestHandler => typeof value === 'function'

/**
 * `@modelcontextprotocol/sdk` keeps request handlers in the private `Protocol._requestHandlers`
 * map and offers no getter. Reading it is the only way to wrap the SDK's own handlers rather than
 * re-implementing them; a failing read throws so an SDK upgrade cannot silently drop the wrapper.
 */
const readRequestHandlers = (server: McpServer): Map<unknown, unknown> => {
  const handlers: unknown = Object.getOwnPropertyDescriptor(
    server.server,
    '_requestHandlers',
  )?.value
  if (!(handlers instanceof Map)) {
    throw new Error('@modelcontextprotocol/sdk no longer keeps _requestHandlers in a Map.')
  }
  return handlers
}

/** Wraps a handler that the SDK installs with the first `registerTool()`; call it after that. */
export const wrapToolHandler = (
  server: McpServer,
  method: 'tools/call' | 'tools/list',
  wrap: (handler: RequestHandler) => RequestHandler,
): void => {
  const handlers = readRequestHandlers(server)
  const handler = handlers.get(method)
  if (!isRequestHandler(handler)) {
    throw new Error(`Register a tool before wrapping ${method}.`)
  }
  handlers.set(method, wrap(handler))
}

const withTopLevelSecuritySchemes = (result: unknown): unknown => {
  if (!isRecord(result) || !Array.isArray(result.tools)) return result
  return {
    ...result,
    tools: result.tools.map((tool) => {
      if (!isRecord(tool) || !isRecord(tool._meta) || !Array.isArray(tool._meta.securitySchemes)) {
        return tool
      }
      return { ...tool, securitySchemes: tool._meta.securitySchemes }
    }),
  }
}

/**
 * ChatGPT and Claude read `securitySchemes` as a top-level Tool field, which `registerTool()`
 * cannot emit. Wrapping the SDK's `tools/list` handler keeps its live registry (tools registered
 * later, enable/disable, schema conversion) and copies each tool's `_meta.securitySchemes` up.
 * Call it after the first `registerTool()`, which installs the handler.
 */
export const mirrorSecuritySchemes = (
  server: McpServer,
  transform?: (result: unknown, extra: RequestExtra) => Promise<unknown>,
): void => {
  wrapToolHandler(server, 'tools/list', (listTools) => async (request, extra) => {
    const result = await listTools(request, extra)
    return withTopLevelSecuritySchemes(transform ? await transform(result, extra) : result)
  })
}
