---
"@transloadit/node": patch
"transloadit": patch
"@transloadit/mcp-server": patch
---

Render readable parameter types in `getRobotHelp()` (fixing `[object Object]` and raw `Zod*` wrappers) and use published Robot names (`/digitalocean/import` and `/digitalocean/store`) in `listRobots()`, `getRobotHelp()`, and `isKnownRobot()`. The previously listed `/digital/ocean/import` and `/digital/ocean/store` paths are no longer accepted by `isKnownRobot()`; update any saved paths to `/digitalocean/import` and `/digitalocean/store`.
