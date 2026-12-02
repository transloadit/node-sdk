---
'@transloadit/node': minor
'transloadit': minor
'@transloadit/types': minor
'@transloadit/zod': minor
'@transloadit/mcp-server': patch
---

Contract: sync the Builtin Template catalog from [API2 #11913](https://github.com/transloadit/api2/pull/11913). The generated types expose `BuiltinSlug`, and the Zod package entry points expose the catalog and its selector helpers.
