---
'@transloadit/node': patch
'transloadit': patch
---

IDs are now escaped in request addresses. Empty IDs, `.` and `..` are refused.
