---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

API requests follow redirects only on the same host. A redirect to another host or port, or from HTTPS to HTTP, is now reported as an error.
