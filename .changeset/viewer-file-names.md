---
'@transloadit/viewer': patch
---

Viewer now signs private previews with `builtin/file-preview@0.0.4` and originals and downloads with `builtin/file-serve@0.0.3`. The new URL paths cause a one-time CDN cache miss for each previously cached rendition or original. Existing CDN URLs continue to work. The Node SDK’s `getStoredAssetUrl()` still uses the `storage-serve` alias, so it caches originals separately from Viewer.

If you keep a `builtin/storage-preview@0.0.4` override, compare against that exact name in your authorizer and keep the per-asset permission check. If you explicitly pass `template: transloaditStoragePreviewTemplate`, regenerate cached private markup when upgrading. Explicit overrides bind the template name into the redirect. Omitting the override lets cached markup follow the new default.
