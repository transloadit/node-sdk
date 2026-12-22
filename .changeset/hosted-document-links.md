---
'@transloadit/node': minor
'transloadit': minor
'@transloadit/types': minor
'@transloadit/zod': minor
'@transloadit/mcp-server': patch
---

Contract: add document share request and response schemas and types from [transloadit/api2#13005](https://github.com/transloadit/api2/pull/13005).

Add experimental `createDocumentShare()` and `revokeDocumentShare()` methods to share one stored document version and revoke its link using only the asset, version and share IDs. The alpha API requires `dam_document_shares:write` and returns the private URL only once.

Use `ApiError.statusCode` to read the HTTP status. Document share errors omit the underlying HTTP error and response text to protect the private URL.
