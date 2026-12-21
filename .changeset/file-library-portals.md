---
'@transloadit/node': minor
'transloadit': minor
'@transloadit/types': minor
'@transloadit/zod': minor
'@transloadit/mcp-server': minor
---

Add experimental File Library Portal support. The Portal API is in alpha and may change.

- SDK: `createPortal()`, `listPortals()`, `getPortal()`, `updatePortal()`, `deletePortal()`,
  `addPortalFiles()`, `createPortalLink()`, `listPortalLinks()` and `revokePortalLink()`, with
  typed options and validated responses.
- CLI: `transloadit portals create|list|get|update|delete|add-files` and
  `transloadit portals links create|list|revoke`. Passwords are read from stdin.
- MCP server: `transloadit_create_portal`, `transloadit_list_portals`, `transloadit_get_portal`,
  `transloadit_update_portal`, `transloadit_delete_portal`, `transloadit_add_portal_files`,
  `transloadit_create_portal_link`, `transloadit_list_portal_links` and
  `transloadit_revoke_portal_link` on self-hosted servers. The hosted server does not offer them.
- Contract: Portal request and response schemas in `@transloadit/zod` and `@transloadit/types`.

Portals need an Auth Key with the `dam_portals:read` or `dam_portals:write` scope. Publishing a
Portal without a password requires `allow_passwordless: true`.
