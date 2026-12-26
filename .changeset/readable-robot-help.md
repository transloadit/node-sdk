---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

Robot help now shows readable parameter types, such as `number | string (expression)`, instead of `[object Object]` and Zod class names. `listRobots()` returns the published names `/digitalocean/import` and `/digitalocean/store`, and their help includes the summary and examples. The earlier `/digital/ocean/*` spellings still resolve.
