import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'

import type { RequestExtra } from './tool-list.ts'

import { isRecord, parseJson } from './json.ts'
import { toolCallCounter } from './metrics.ts'
import { wrapToolHandler } from './tool-list.ts'

type ToolCallOutcome = 'ok' | 'error' | 'refused'

/**
 * Error codes for credentials that are missing, rejected or lack a scope. Credentials that stop
 * working after the Assembly was created count as an error instead, because that call did its work.
 */
const refusalCodes = new Set<unknown>([
  'mcp_missing_auth',
  'mcp_auth_rejected',
  'mcp_credentials_rejected',
  'mcp_insufficient_scope',
  'mcp_invalid_signature',
])

/**
 * The HTTP server is stateless, so a call does not know the name its client gave on `initialize`.
 * The User-Agent is the only hint that comes with every call.
 */
const getClientLabel = (extra: RequestExtra): string => {
  const userAgent = String(extra.requestInfo?.headers['user-agent'] ?? '').toLowerCase()
  if (userAgent.startsWith('cursor/')) return 'cursor'
  if (userAgent.startsWith('claude-')) return 'claude'
  // Codex can connect through the same OpenAI client.
  if (userAgent.startsWith('openai-mcp/') && !userAgent.includes('codex')) return 'chatgpt'
  return 'other'
}

/** Only names of registered tools become labels; callers can send any text as a name. */
const getToolLabel = (request: unknown, toolNames: string[]): string => {
  const name = isRecord(request) && isRecord(request.params) ? request.params.name : undefined
  return toolNames.find((toolName) => toolName === name) ?? 'unknown'
}

/** Some tools return their errors as JSON text only, because their output schema has no errors. */
const getPayload = (result: Record<string, unknown>): unknown => {
  if (result.structuredContent !== undefined) return result.structuredContent
  const content: unknown = Array.isArray(result.content) ? result.content[0] : undefined
  return isRecord(content) && typeof content.text === 'string' ? parseJson(content.text) : undefined
}

const getOutcome = (result: unknown): ToolCallOutcome => {
  if (!isRecord(result)) return 'error'
  const payload = getPayload(result)
  const errors = isRecord(payload) && Array.isArray(payload.errors) ? payload.errors : []
  if (errors.some((error) => isRecord(error) && refusalCodes.has(error.code))) return 'refused'
  return result.isError === true || errors.length > 0 ? 'error' : 'ok'
}

/**
 * Counts every `tools/call` once. Wrapping the SDK's handler also covers unknown tools and invalid
 * arguments, which never reach a tool, and leaves out the calls tools make to each other.
 *
 * Like the default metrics, the counter covers the whole process. Servers that share a process also
 * share it, whatever their own metrics options are.
 */
export const countToolCalls = (server: McpServer, toolNames: string[]): void => {
  wrapToolHandler(server, 'tools/call', (callTool) => async (request, extra) => {
    let outcome: ToolCallOutcome = 'error'
    try {
      const result = await callTool(request, extra)
      outcome = getOutcome(result)
      return result
    } finally {
      toolCallCounter.inc({
        tool: getToolLabel(request, toolNames),
        client: getClientLabel(extra),
        outcome,
      })
    }
  })
}
