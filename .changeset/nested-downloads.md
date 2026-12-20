---
'@transloadit/node': patch
'@transloadit/mcp-server': patch
'transloadit': patch
---

Prevent CLI downloads from overwriting one another when a nested filesystem handles case or Unicode differently. The CLI keeps linked playlists and segments together and rejects bundles whose paths cannot coexist.
