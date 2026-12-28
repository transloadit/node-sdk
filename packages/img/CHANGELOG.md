# @transloadit/viewer

## 0.7.1

### Patch Changes

- 46099e4: Press an active Fit width or Fit page button again to return a scrolling PDF to its opening size.

## 0.7.0

### Minor Changes

- 719181e: Add an opt-in continuous PDF.js reader with `layout="scroll"`. It fits the width up to 125% on opening, tracks the visible page, keeps your place through zoom and grant renewal, and limits canvas memory on touch devices. Existing readers keep their single-page layout and 4 million pixel canvas budget. On touch devices, the new 4096-pixel side limit can soften very long pages at high zoom.

## 0.6.0

### Minor Changes

- ac9ec83: Add `createNextStorageRoute({ authorizeAsset })` to `@transloadit/viewer/next`. Its GET and HEAD handlers read Storage credentials at request time so Next.js builds can run without secrets. Override `authKey`, `authSecret` or `workspace` individually when needed.

## 0.5.3

### Patch Changes

- 53032c2: Keep the host dialog open when Escape is pressed immediately after expanding the PDF reader or opening More actions. A second Escape can dismiss the host once the reader is inline and its menu is closed.
- 39cd705: Install the current Viewer release with `npm install @transloadit/viewer`. New releases now use the default npm tag, `latest`.

## 0.5.2

### Patch Changes

- 09253ed: Open PDFs at Fit page in wide readers and Fit width in portrait readers. Show the zoom percentage, label the page counter, and distinguish keyboard focus from the selected fit mode in the toolbar and More actions.

## 0.5.1

### Patch Changes

- 348df05: Style the PDF reader controls and paper surface for light and dark themes. Keep page and zoom announcements available to screen readers and fit the page within a clipped lightbox as it resizes.
- 008e261: Expose Builtin Template names, aliases, and recommended versions through `@transloadit/utils/builtinTemplates`. The SDK, CLI, upload-once example and Viewer use the catalog while preserving existing delivery URLs, signatures and the HLS command’s floating version. Viewer also accepts the canonical preview pin.
- Updated dependencies [008e261]
  - @transloadit/utils@4.12.0

## 0.5.0

### Minor Changes

- bf87593: Control PDF fit or zoom across readers with `zoom` and `onZoomChange`, and opt into tap-to-expand on compact pages with `expandOnPageTap`. More actions stays open through repeated zoom steps.

  Manual zoom now keeps its absolute text size when the reader resizes or enters fullscreen. Fit modes follow the available space. Fullscreen zoom and fit choices last until exit, which restores the saved inline setting. In controlled readers, echo `onZoomChange` into `zoom` for the current view. A different host-supplied `zoom` overrides both views and becomes the inline setting restored on exit. Desktop page clicks request native fullscreen immediately, while touch waits for a single tap.

  The PDF toolbar shows the page total as `/ {count}`. Customize the page border with `--tl-viewer-page-edge`. The reader paints its focus ring above the page for keyboard `:focus-visible` and programmatic focus, including `autoFocus` in WebKit.

  RTF previews display recognized monospace fonts using `ui-monospace, monospace`.

## 0.4.0

### Minor Changes

- e94bf5a: Keep PDF page and zoom on retry, time out stalled rendering, and add responsive controls, fullscreen reading, wheel navigation and controlled page selection. Show RTF on light paper by default including when the host supplies `colorScheme` or `rtfColors`. Set `rtfAppearance="theme"` to apply that palette, replace authored highlights and remap low-contrast text. Scroll wide Markdown tables within the preview.

## 0.3.0

### Minor Changes

- 952e827: Add an opt-in PDF.js reader with a same-origin worker, on-demand ranges, lazy and renewable grants, swipe navigation, a selectable text layer, page jumps, zoom and fit controls. Pass a stable `documentKey` to preserve the current page when signed URLs rotate. The original-file action is opt-in. Add `useDocumentPreview` for bounded text reads, cancellation, retry and automatic opening. Add Markdown typography and configurable RTF colors.

  In frame mode, Viewer now normalizes `src` against the document base URI and writes the absolute URL to the iframe. The frame shows loading feedback and offers Retry after a load timeout or browser error. The frame requires a verified PDF endpoint and accepts a verified `mime`. Its `onLoad` receives the native React iframe event and `onError` receives a preview reason. `viewerKind` excludes SVG and recognizes octet-stream PDF filenames only in PDF.js mode.

  `documentPreviewKind` now also classifies CSV, TSV, JSON, log and YAML files as text. Applications that sign URLs based on this classifier may authorize additional previews. Oversized text and Markdown display their first 2 MiB with a notice. The strict `readDocumentPreview` API keeps its previous size and HTTP error behavior. The exported `DocumentPreviewError.reason` type includes the new preview reasons.

## 0.2.0

### Minor Changes

- 4e5cf16: Add a shared React Viewer for responsive images, direct thumbnails, video, audio, PDF, Markdown,
  plain text and RTF. Export bounded document readers and signed-source media playback with HLS,
  MP4 fallback, exact-version grant renewal and cleanup so applications can share one preview
  implementation without moving authorization into the renderer.

  Markdown parser failures stay inside the preview and render the caller's error fallback.
  Playback recovery calls the latest `refresh` and `onPlaybackChange` callbacks. `play()` and
  `prepare()` report failure when the mounted media element's source has no primary `mediaUrl`.
  Direct image URL placeholders clear when the image finished loading before hydration.

## 0.1.0

### Minor Changes

- df7f1d8: Viewer now uses the direct-encode Storage previews: `builtin/storage-preview@0.0.4` for private
  delivery and `builtin/public-preview@0.0.3` for public delivery. Both preserve the exact asset and
  version, with no path-based fallback. Public previews retain their 4096px and quality-85 limits.

  Breaking (Viewer alpha): these replace the previous preview pins. Remove overrides for older
  Storage preview Built-ins; no legacy-version adapter is provided. Deploy the new API2 Built-ins and
  their worker/FileInfoReader dependencies before adopting this release. Custom non-Storage Templates
  and original/download delivery are unchanged.

### Patch Changes

- Updated dependencies [df7f1d8]
  - @transloadit/utils@4.10.1

## 0.0.8

### Patch Changes

- f02b313: Add an optional native React Video component for exact Storage receipts. Private range failures renew through the existing authorized app route while preserving position and playback intent; refused renewal and decode failures do not loop or fall back to public media.

## 0.0.7

### Patch Changes

- b0d0a7c: Keep image-preview blur and loading feedback visible until native image decoding completes, avoiding a blank frame between download and display. Ignore late decode results after navigation and preserve the error fallback for invalid images.

## 0.0.6

### Patch Changes

- b4a6160: Add an opt-in client ImagePreview with immediate ThumbHash/loading/error feedback and ImagePrefetch
  for warming one neighboring photo at low priority. Native React Image now forwards onLoad/onError.
  Prefetch waits for hydration and skips Save-Data/slow connections. Navigation, neighbor selection,
  current-image readiness and authorization remain owned by the consuming app.
  Previews preserve receipt geometry and centered feedback on errors, with quiet optional blur
  fallbacks. Invalid receipt errors name the field and expected format; the React guide includes a
  valid fixture and an explicit pre-release installation path.
  Prefetch attaches the complete picture before enabling eager loading, avoiding an extra JPEG
  fallback request in WebKit.

## 0.0.5

### Patch Changes

- 716a2fe: Add an optional `rotationIntervalMs` to `createStorageRoute` for longer reuse of signed CDN URLs.
  The default interval, maximum grant lifetime, and per-request authorization remain unchanged.
  The interval cannot exceed half the lifetime, keeping newly issued URLs usable for at least
  half their maximum lifetime. Viewer remains alpha.

## 0.0.4

### Patch Changes

- 215c286: Clarify native automatic image sizing in Safari 27 and preserve guidance for older-browser fallbacks and eager heroes. Rendering behavior is unchanged.

## 0.0.3

### Patch Changes

- dc7d42d: Add alpha React receipt images and a Web-standard Storage authorization route. Each preview,
  original, and download request checks live application access before redirecting to an exact
  retained version, with a finite rendition policy and private no-store responses.

  React receipt images support opt-in ThumbHash blur placeholders with the same bounded decoder
  as Next, without native dependencies or load handlers. Preview metadata must be authorized before
  returning it to the browser; alpha and letterboxed images stay empty, and request-authorized
  Next images continue to omit inline preview pixels.

  Expose strict, pure retained Assembly result extraction through narrow Zod v3/v4 entries and
  reuse it in the Node SDK, preserving receipt provenance and failed-Assembly errors. Utils and
  Viewer gain no runtime dependencies.

## 0.0.2

### Patch Changes

- be56c7f: Request server-generated image placeholders with `storeImage(..., { placeholder: 'blur' })`
  or `storage store --placeholder blur`, without adding a native image decoder to the SDK.
  Extraction is optional and best-effort; successful extraction adds metadata usage equal to 20%
  of the file's bytes. Omission performs no extraction.

  Preserve `thumbhash` and `has_alpha` in Storage receipts, native asset reads, Assembly recovery,
  batch results and catalog sync. Viewer remains alpha and accepts server alpha metadata as well
  as older `hasAlpha` catalogs. Private request-authorized delivery still omits inline preview pixels.
  Hashed upload replays never overwrite or re-upload an image to generate missing metadata.

  Release MCP alongside the SDK to keep its validated dependency versions aligned.

## 0.0.1

### Patch Changes

- 78de89e: Publish the first alpha of `@transloadit/viewer`: native responsive images from Transloadit Storage
  or an origin-pinned HTTP/S3 Smart CDN Template, with a Next.js Server Component and a resolved-model
  renderer. Image bytes go directly from Smart CDN to the browser.

  This is an early, images-only API that may change between releases. Install the `alpha` tag and pin
  the exact version. Storage and browser CLI login require the matching backend and Console rollout;
  an existing compatible HTTP/S3 Template does not require a Storage migration.

- Updated dependencies [a2c5dd7]
- Updated dependencies [a2c5dd7]
- Updated dependencies [a2c5dd7]
  - @transloadit/utils@4.9.0
