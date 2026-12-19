---
"@transloadit/node": minor
"transloadit": patch
"@transloadit/mcp-server": patch
---

Export the dependency-free `@transloadit/node/onboarding` subpath (`ONBOARDING_DEFAULTS`, `ONBOARDING_NEXTJS_QUICKSTART_FILES`, `ONBOARDING_NEXTJS_QUICKSTART_SNIPPET`, `renderOnboardingQuickstartMarkdown`, and `renderOnboardingQuickstartHash`) as the single source of truth for onboarding defaults and the Next.js App Router + `/transloadit/store` + `@transloadit/viewer` quickstart, and wire `transloadit onboard init` (human output and `--skills` manifest) to reuse it. Release `transloadit` and `@transloadit/mcp-server` alongside `@transloadit/node`.
