---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

Resumable uploads now send the `Transloadit-Client` header, so Transloadit can see which SDK and version an upload comes from. No credentials or custom headers are sent along. The CLI now identifies itself as `transloadit-cli` next to the SDK version, also during browser login, and the upload commands returned by the MCP server name the MCP server version.
