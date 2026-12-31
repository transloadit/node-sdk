---
'@transloadit/node': patch
'transloadit': patch
---

CLI commands now end with exit code 1 whenever they report an error. Before, `assemblies list`, `assemblies delete`, `assemblies replay`, `assembly-notifications replay`, `bills get` and `templates list --include-content` ended with 0 after an API error.
