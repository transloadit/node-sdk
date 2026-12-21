---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

Download separate HLS playlists and segments from a merged Step when they share an upload and their source Steps or storage paths identify each bundle. The CLI still rejects ambiguous duplicate paths.
