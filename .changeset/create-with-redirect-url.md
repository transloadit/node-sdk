---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

`createAssembly()` and the CLI now return the Assembly status if the Template or the Assembly Instructions contain a `redirect_url`. Before, they waited until the timeout. A 301, 302, 307 or 308 answer to a request that creates, changes or deletes something is now reported as an error at once.
