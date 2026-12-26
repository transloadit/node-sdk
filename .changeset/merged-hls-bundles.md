---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

Download HLS bundles that share one upload into separate folders when a merged Step gives them the same paths and file IDs or storage paths show which files belong together. The CLI still refuses colliding paths when that evidence is missing or contradictory, and always in watch mode.
