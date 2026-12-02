---
'@transloadit/viewer': patch
---

Viewer now signs private previews with `builtin/file-preview@0.0.4` and originals and downloads with `builtin/file-serve@0.0.3`. The new URL paths cause a one-time CDN cache miss for each previously cached rendition or original. Existing URLs and explicit `builtin/storage-preview@0.0.4` overrides continue to work.
