---
'@transloadit/utils': minor
'@transloadit/viewer': patch
---

Expose Builtin Template names, aliases, and recommended versions through `@transloadit/utils/builtinTemplates`. The SDK, CLI, upload-once example and Viewer use the catalog while preserving existing delivery URLs, signatures and the HLS command’s floating version. Viewer also accepts the canonical preview pin.
