---
'@transloadit/node': patch
'transloadit': patch
'@transloadit/mcp-server': patch
---

Roll back partial CLI playlist downloads if a segment fails to publish. The CLI restores previously downloaded files and removes new files from the failed update. If a restore fails, the CLI reports the error and keeps the backup for manual recovery.
