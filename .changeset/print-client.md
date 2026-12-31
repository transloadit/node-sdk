---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

`console.log(client)` and `JSON.stringify(client)` no longer include `_authSecret` and `_authToken`.
