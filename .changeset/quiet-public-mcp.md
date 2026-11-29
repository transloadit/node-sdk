---
"@transloadit/mcp-server": minor
"@transloadit/node": patch
"transloadit": patch
---

Add an opt-in public HTTP endpoint for Robot lookups and Assembly Instructions linting. Embedders can enable first-party documentation search separately. The public endpoint requires a rate-limit hook and preserves the authenticated endpoint’s OAuth flow.

The Node SDK linter can cap serialized diagnostics while computing the verdict from all issues.
