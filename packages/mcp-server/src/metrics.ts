import { Counter, collectDefaultMetrics, Registry } from 'prom-client'

const registry = new Registry()

/**
 * Every label takes a fixed set of values, so callers can neither grow the number of series nor
 * put their own text in the metrics.
 */
export const toolCallCounter = new Counter({
  name: 'transloadit_mcp_tool_calls_total',
  help: 'Tool calls by tool, MCP client and outcome.',
  labelNames: ['tool', 'client', 'outcome'] as const,
  registers: [registry],
})

let defaultsStarted = false

const ensureDefaults = (): void => {
  if (defaultsStarted) return
  collectDefaultMetrics({ register: registry })
  defaultsStarted = true
}

export const getMetrics = (): Promise<string> => {
  ensureDefaults()
  return registry.metrics()
}

export const getMetricsContentType = (): string => {
  ensureDefaults()
  return registry.contentType
}
