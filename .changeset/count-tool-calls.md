---
'@transloadit/mcp-server': minor
---

`GET /metrics` now includes `transloadit_mcp_tool_calls_total`, which counts tool calls by tool, MCP client and outcome. It holds no arguments, Assembly IDs or account data. Turn metrics off with `metricsPath: false`.
