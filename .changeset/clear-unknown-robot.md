---
'@transloadit/mcp-server': patch
---

`transloadit_get_robot_help` now returns an `mcp_robot_not_found` error with a hint for a single unknown Robot, instead of failing its own output schema. Its output schema now also describes errors, so clients that validate results accept them.
