---
"@transloadit/node": patch
"transloadit": patch
"@transloadit/mcp-server": patch
---

Render readable parameter types in `getRobotHelp()` (fixing `[object Object]` and raw `Zod*` wrappers) and use published Robot names such as `/digitalocean/import` and `/digitalocean/store` in `listRobots()`, `getRobotHelp()`, and `isKnownRobot()`.
