---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

Close files opened by `createAssembly({ files })` before an awaited upload returns, including when tus confirms completion after a lost response.
