---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

Download HLS bundles that share one upload into separate folders when a merged Step gives them the same paths and file IDs or storage paths show which files belong together. The CLI still refuses ambiguous results, and all such collisions in watch mode. Direct downloads now also refuse a playlist combined with files that belong to another bundle.
