---
'@transloadit/viewer': minor
---

Add `createNextStorageRoute({ authorizeAsset })` to `@transloadit/viewer/next`. Its GET and HEAD handlers read Storage credentials at request time so Next.js builds can run without secrets. Override `authKey`, `authSecret` or `workspace` individually when needed.
