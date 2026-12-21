# Dynamic receipts in React

Run `npm install --save-exact @transloadit/viewer@latest` alongside React 19. The `/react` and
`/server` entries require Viewer 0.0.3 or newer. Storage requires a matching API2 deployment
with the pinned Built-ins.
Receipts come from your authenticated data layer. Keep credentials in your server route.
The optional `/react/preview` entry requires **0.0.6+**. The `/react/video` entry requires
**0.0.8+**; see [private video playback](#private-video-playback).
The `/react/viewer` and `/documents` entries require **0.2.0+**. The document hook, PDF.js mode, and stylesheet described below are introduced in **0.3.0**.

```tsx
import { Image, getStorageAssetHref } from '@transloadit/viewer/react'

<Image src={receipt} alt="Canal house" sizes="(min-width: 800px) 640px, 100vw"
  style={{ maxWidth: 640, width: '100%', height: 'auto' }} />
<a href={getStorageAssetHref(receipt, { action: 'download' })}>Download original</a>
```

`Image` derives dimensions from the canonical receipt and reuses `TransloaditPicture`. It accepts
the existing presentation props: `sizes`, `style`, `className`, `loading`, `preload`, `objectFit`,
`errorFallback`, `retryKey`, `placeholder`, and native serializable attributes. It accepts neither separate
dimensions nor arbitrary transforms. `TransloaditPicture` remains exported from `/react` and
`/next` for precomputed models. Change `retryKey` after sign-in to retry a failed image.
Client-side `Image` and `TransloaditPicture` also accept native `onLoad` and `onError` handlers.
These callbacks are not serializable Next.js server props.

### Receipt shape

Use the exact `workspace`, `asset_id`, and `version_id` from a saved Storage receipt, plus its
intrinsic `width` and `height`. Each ID is 16 bytes encoded as **22 canonical base64url characters**,
without `=` padding (the final character is `A`, `Q`, `g`, or `w`). Labels such as `photo-1` and
`version-1` are not IDs. The SDK names the invalid field if validation fails.

This syntactically valid fixture illustrates the shape; it does **not** identify a real asset:

```ts
import type { StorageImageReceipt } from '@transloadit/viewer/react'

const receipt = {
  workspace: 'my-album',
  asset_id: 'AAAAAAAAAAAAAAAAAAAAAA',
  version_id: 'BBBBBBBBBBBBBBBBBBBBBA',
  path: 'photos/canal-house.jpg',
  width: 1200,
  height: 800,
} satisfies StorageImageReceipt
```

Do not generate replacement IDs for production data. For an existing Storage prefix with missing
local receipts, use `transloadit storage receipts sync`. Optional `thumbhash` and `has_alpha` come
from the producing Step; neither is required to render a preview.

The shared default endpoint is `/api/transloadit/media`. Override `route` with a same-origin
absolute path without query/fragment; include your application's base path. Pass the same route
to the href helper, which requires `action: 'original' | 'download'`. Originals support non-image
receipts too. Downloads use the last path segment of the authoritative receipt as their filename.

## Next.js App Router

Connect the default endpoint to your application's permission check.
No image catalog or Next.js plugin is required for this route.

```ts
// app/api/transloadit/media/route.ts
import { createNextStorageRoute } from '@transloadit/viewer/next'
import { authorizeAsset } from '../../../../lib/media-delivery'

export const { GET, HEAD } = createNextStorageRoute({ authorizeAsset })
```

`authorizeAsset({ request, asset_id, version_id, action })` must return the authorized canonical
receipt or `null`, synchronously or asynchronously. Authorize `preview`, `original` and `download`
separately. The route checks the workspace, exact IDs, safe path and preview geometry.
Validate complete canonical receipts with Types/Zod at ingestion.

The server reads `TRANSLOADIT_KEY`, `TRANSLOADIT_SECRET` and `TRANSLOADIT_WORKSPACE` on each
request. You can override any of them with `authKey`, `authSecret` and `workspace`, respectively.
Use a key scoped to `smart_cdn:sign` where available. If you override only one credential, the
other must belong to the same pair.

If you already use `TRANSLOADIT_SMART_CDN_KEY` and `TRANSLOADIT_SMART_CDN_SECRET` for private
catalog images, pass them explicitly. Empty overrides prevent fallback to a broader key if
either setting is missing.

```ts
export const { GET, HEAD } = createNextStorageRoute({
  authorizeAsset,
  authKey: process.env.TRANSLOADIT_SMART_CDN_KEY ?? '',
  authSecret: process.env.TRANSLOADIT_SMART_CDN_SECRET ?? '',
})
```

`next build` needs no credentials for this route. Missing settings and credentials with
surrounding whitespace return a private, uncached 500 before authorization. The server logs
only the affected names. Static options such as `policy`, `baseUrl` and `lifetimeMs` are
validated when you create the route, as with `createStorageRoute`.

## Other server runtimes

Pass explicit credentials and the same authorizer contract to the Web handler.

```ts
import { createStorageRoute } from '@transloadit/viewer/server'

export const { GET, HEAD } = createStorageRoute({
  workspace: serverConfig.workspace,
  authKey: serverConfig.authKey,
  authSecret: serverConfig.authSecret,
  authorizeAsset: authorizeStoredReceipt,
})
```

The neutral handler uses Web Request/Response/WebCrypto with explicit configuration, no
environment reads, filesystem, Next, or Node SDK. Its `/server` export is unavailable to browser
bundles. Keep configuration in server modules.

Worker server conditions (`workerd`, `edge-light`) resolve the same Web handler before the
browser guard. See [Wrangler's conditional exports](https://developers.cloudflare.com/workers/wrangler/bundling/#conditional-exports).
Internal errors return a generic 500 and log only the failing stage (authorization or signing).
If your application needs richer diagnostics, record redacted details inside its authorizer.

## One authenticated Convex query

For an existing Next application configured with Convex Auth, use the request's
[session token](https://labs.convex.dev/auth/api_reference/nextjs/server#convexauthnextjstoken)
for [one authenticated query](https://docs.convex.dev/client/nextjs/app-router/server-rendering#authentication).
No bearer grants or capabilities belong in query arguments.

```ts
// app/api/transloadit/media/route.ts
import { convexAuthNextjsToken } from '@convex-dev/auth/nextjs/server'
import { createNextStorageRoute } from '@transloadit/viewer/next'
import { fetchQuery } from 'convex/nextjs'

import { api } from '../../../../convex/_generated/api'

export const { GET, HEAD } = createNextStorageRoute({
  async authorizeAsset({ asset_id, version_id, action }) {
    const token = await convexAuthNextjsToken()
    if (!token) return null
    return fetchQuery(api.media.authorizeReceipt, { asset_id, version_id, action }, { token })
  },
})
```

Adapt the following query to your tables. This minimal album example assumes `mediaVersions`
has a `by_asset_version` index on `asset_id, version_id`, an `albumId`, a canonical `receipt`, and
`deleted`. `albums` has `deleted`; `albumMembers` has a `by_album_user` index, `revoked`,
`expiresAt`, and `allowOriginals`. Accepted invites create memberships; invite revocation must
revoke them. If your application retains separate invite records, check them in this query too.
These live permission reads all happen in the same authenticated Convex query.

```ts
// convex/media.ts
import { getAuthSessionId } from '@convex-dev/auth/server'
import { storedAssetSchema } from '@transloadit/zod/v3/storageAsset'
import { v } from 'convex/values'

import { query } from './_generated/server'

export const authorizeReceipt = query({
  args: {
    asset_id: v.string(), version_id: v.string(),
    action: v.union(v.literal('preview'), v.literal('original'), v.literal('download')),
  },
  handler: async (ctx, { asset_id, version_id, action }) => {
    const sessionId = await getAuthSessionId(ctx)
    if (!sessionId) return null
    const session = await ctx.db.get(sessionId)
    if (!session || session.expirationTime <= Date.now()) return null
    const version = await ctx.db.query('mediaVersions')
      .withIndex('by_asset_version', q => q.eq('asset_id', asset_id).eq('version_id', version_id))
      .unique()
    if (!version || version.deleted) return null
    const album = await ctx.db.get(version.albumId)
    if (!album || album.deleted) return null
    const member = await ctx.db.query('albumMembers')
      .withIndex('by_album_user', q => q.eq('albumId', version.albumId).eq('userId', session.userId))
      .unique()
    if (!member || member.revoked || member.expiresAt <= Date.now()) return null
    if (action !== 'preview' && !member.allowOriginals) return null
    const receipt = storedAssetSchema.parse(version.receipt)
    if (receipt.asset_id !== asset_id || receipt.version_id !== version_id) return null
    if (action === 'preview' && (receipt.width === undefined || receipt.height === undefined)) return null
    return receipt
  },
})
```

Do not put `use cache`, React `cache()`, or a shared positive-auth cache around this query or route.
Session, invite, and album permission changes must participate in the query's live reads. Plain
React SPAs also need a same-origin cookie-authenticated endpoint: image elements cannot attach
arbitrary Authorization headers from local storage.

For ingestion, extract receipts from a fetched/verified Assembly bound to an authorized upload:

```ts
import { extractStoredAssemblyResults } from '@transloadit/zod/v3/storageResults'

const results = extractStoredAssemblyResults(verifiedAssembly, {
  assemblyId: authorizedUpload.assemblyId,
  workspace: configuredWorkspace,
})
// Persist each asset with assembly_id/step/result_id/original_id, idempotently.
```

`/v4/storageResults` has the same contract. Failed, unfinished, mismatched, and malformed
Assemblies throw; partial receipts never silently disappear. Node's `getStoredAssemblyResults`
reuses this source and retains failed-Assembly `ApiError`. The parser belongs to the existing Zod
package: Utils stays dependency-free, and Viewer installs/imports no generated schemas or SDK.

## Private video playback

The optional client entry `@transloadit/viewer/react/video` supplies a native `Video` element
for a stored playback receipt (requires Viewer 0.0.8+). The app still chooses the encoded rendition, poster, caption tracks and accessible
label. It uses the same authorized route as `Image`, without another signing endpoint.

```tsx
import { Video } from '@transloadit/viewer/react/video'

<Video src={playbackReceipt} poster={posterReceipt} aria-label="First dance" />
```

Native controls, inline playback and metadata preloading are on by default. Native attributes,
events, `<track>` children and React 19 refs are supported. For a gallery thumbnail use
`controls={false}` and `preload="none"`. Use `getStorageAssetHref(originalReceipt,
{ action: 'download' })` separately to download the original rather than the encoded rendition.

An expired CDN byte-range grant can surface as a native network error. After a successful
metadata load, `Video` reloads the **same authorized app route**, restoring playback position,
speed and intent, including a user-paused autoplay video. It retries neither initial failures nor decoding errors. A refused renewal stays
refused, and recovery is rearmed only after the restored media loads. Browser autoplay rules
can still require pressing Play. Recovery temporarily requests frame data even with `preload="none"`
or `"metadata"`, then restores that preload policy. Changing the exact source version or route resets the player
and cancels pending recovery. This is not automatic encoding, HLS selection, a permanent URL,
or an alternative to server-side album authorization.

Browser error reporting varies. Do not assume recovery for native production expiry or every
browser; test the target browsers and delivery route. Native controls remain available.

## Optional blur placeholders

```tsx
<Image src={receipt} alt="Canal house" placeholder="blur" />
```

The producing Step must request `output_meta: { thumbhash: true }` during upload, or use CLI
`storage store --placeholder blur`. API2 extracts and stores the optional `thumbhash` and
`has_alpha` metadata; Viewer does not decode your original or install a native image library.
Successful extraction adds metadata usage equal to 20% of the file's bytes. Extraction is
best-effort; missing or malformed metadata falls back to the normal empty placeholder with a
development-only note. No extraction is requested by default.

**A ThumbHash is recognizable image content.** Your authenticated data query must authorize
`preview` access before returning it, independently of the route's later access check. Do not
send hashes to a browser that may only download originals or is not allowed to see previews.
Already disclosed hashes, like downloaded images, cannot be revoked. Next's request-authorized
catalog renderer keeps blur disabled because authorization has not run at render time.

The small pure-JavaScript decoder runs wherever React renders (including the browser for a
live gallery). Next's catalog adapter decodes only on the server. The default is `"empty"`;
opting into `"blur"` adds a CSS background, no load handler or new image-loading state machine.
The final opaque image covers that background. Transparent images are a no-op, including when
the hash itself carries alpha but the receipt flag is missing. Canonical `has_alpha` takes
precedence over legacy `hasAlpha`.

Use the intrinsic aspect ratio or `objectFit="cover"`. `contain`, `none`, and `scale-down`
disable blur so it cannot remain visible in letterboxing. If a stylesheet sets `object-fit`,
also pass `objectFit` explicitly: React cannot inspect stylesheet rules during server rendering.
The placeholder uses cover sizing without stretching the source hash; it approximates the
original, not a separately encoded rendition of each crop. Use `errorFallback` to replace both
the image and its blur on delivery failure; without it, the native broken-image UI can retain
the background.

## Immediate photo previews and bounded preloading

The optional client entry `@transloadit/viewer/react/preview` provides a letterboxed preview
with a removable ThumbHash and explicit loading/error feedback. Unlike a background blur,
the placeholder disappears on load, including when an SSR image loads before hydration.
The frame reserves the receipt's aspect ratio, including during errors. Inside a container with
an explicit width and height it fills that container instead; loading and error feedback stay
centered. Missing, malformed, or transparent ThumbHashes quietly use your loading fallback.
Size the parent container rather than setting width/height through `className`, which is intended
for decoration: the preview's inline width/height always fill its parent.

```tsx
import { ImagePrefetch, ImagePreview } from '@transloadit/viewer/react/preview'
import type { StorageImageReceipt } from '@transloadit/viewer/react'
import { useState } from 'react'

function GallerySlide({ current, neighbor, description }: {
  current: StorageImageReceipt
  neighbor?: StorageImageReceipt
  description: string
}) {
  const [ready, setReady] = useState(false)
  return (
    <>
      <ImagePreview
        src={current}
        alt={description}
        sizes="100vw"
        loadingFallback={<span role="status">Loading photo…</span>}
        errorFallback={<p role="alert">This photo could not be loaded.</p>}
        onReady={() => setReady(true)}
      />
      {ready && neighbor ? <ImagePrefetch src={neighbor} sizes="100vw" /> : null}
    </>
  )
}

// App-owned: select one likely neighbor, using the gallery's order and navigation direction.
// This example keeps route/policy/sizes fixed; include them in the key if they are configurable.
<GallerySlide
  key={JSON.stringify([currentReceipt.workspace, currentReceipt.asset_id, currentReceipt.version_id])}
  current={currentReceipt}
  neighbor={neighborReceipt}
  description={description}
/>
```

Translate the fallbacks in your application. Change the selected receipt immediately on
navigation; do not wrap it in a transition that waits for images. Loading state resets for
each exact asset/version/route, rendition policy and `sizes`. Change `retryKey` after signing in
or an explicit retry to recover a failed preview. `onReady` fires once per reset after a successful load.
Missing ThumbHash metadata still shows your loading fallback. Keep the app's ready gate in a keyed
slide as above so each visit, changed delivery setting or explicit retry gets fresh readiness;
include `retryKey` in that slide's key when using it. `ImagePreview` never selects or loads a neighbor.

`ImagePrefetch` warms one browser-selected rendition at low priority, using the same
responsive candidates as the preview. Mount it only after the current image loads, and supply only
an image, not a video. On mount it waits for hydration, then suppresses prefetch when the browser
reports Save-Data or a `slow-2g`, `2g` or `3g` connection. Without connection information it allows
the one image. It does not subscribe to later connection changes or emit server-side image/preload
markup. Low priority is a browser hint; unmounting does not guarantee cancellation of an already
started request. Pass identical `route`, `policy`, and `sizes`
to both components. Permission checks, URL signing, and expiry remain unchanged; the receipt
and its ThumbHash must already be authorized before either component renders.

URL state, gallery ordering, album membership, and video controls remain application concerns.
These components do not introduce a router or an album data model.

### Testing local changes to the preview entry

To try unreleased changes, build and pack Viewer from your Node SDK checkout.

```bash
yarn install --immutable
yarn workspace @transloadit/viewer pack --out /tmp/transloadit-viewer-preview.tgz
```

In your React 19 application, install that tarball (packing runs the package's build):

```bash
npm install --save-exact /tmp/transloadit-viewer-preview.tgz
node --input-type=module -e "import('@transloadit/viewer/react/preview').then(m => console.log(Object.keys(m)))"
```

The export check must list `ImagePrefetch` and `ImagePreview`. Do not commit the temporary tarball
dependency. After publication, replace it with the exact released version containing this entry
(0.0.6+) and commit the normal dependency and lockfile changes.

## Policy, caching, and limits

Share one non-secret policy between the component and route:

```ts
import type { StorageRenditionPolicy } from '@transloadit/viewer/react'

export const mediaPolicy = {
  widths: [320, 640, 960, 1280], maximumWidth: 1920,
  formats: { avif: 45, webp: 75 }, fallbackQuality: 75, fallbackBackground: '#ffffff',
  crops: { square: { aspectRatio: 1, maximumWidth: 640 } },
} satisfies StorageRenditionPolicy
```

Pass `policy={mediaPolicy}` to `Image` and `policy: mediaPolicy` to the route. Select a crop with
`crop="square"`; display geometry uses the same rounded core candidate calculation. The server
policy remains authoritative even if a client tampers with its own copy. Defaults are widths
320/640/960/1280/1920/2560/3840, capped at 3840 and intrinsic geometry, AVIF 45/WebP 75, JPEG 75
on white, and no crops. Every ladder includes a capped terminal intrinsic width. Explicit ladders
allow 31 entries; at most eight crop profiles may use ratios from 1/8 through 8. Output dimensions
never exceed 8000. Unknown/duplicate parameters and unlisted candidates are denied. Templates,
origin, quality, background, dimensions, and crop ratios never come from request data.

`lifetimeMs` is the maximum CDN grant lifetime in milliseconds, defaulting to five minutes
(1000 through 172800000). By default, signatures rotate every minute, or every half-lifetime
when that is shorter, rounded down to whole milliseconds. Route URLs never expire and can
request fresh authorization from long-open pages.

To reuse CDN entries longer without extending the maximum lifetime, set `rotationIntervalMs`:

```ts
const { GET, HEAD } = createStorageRoute({
  workspace, authKey, authSecret, authorizeAsset,
  lifetimeMs: 5 * 60_000,
  rotationIntervalMs: 150_000,
})
```

The interval must be a positive integer no greater than half of `lifetimeMs`. Signing windows
align to the clock, not a visitor's session. A newly issued URL has more than
`lifetimeMs - rotationIntervalMs` and at most `lifetimeMs` remaining: the example gives
150–300 seconds, compared with 240–300 seconds at the default interval. There are 24 signing
windows per hour instead of 60; identical renditions reuse a URL within each window when
credentials and metadata stay unchanged. This can improve repeat-view cache reuse, not the first
cold transform. Every request still runs `authorizeAsset`; authorization results and redirects
are never cached by the route.
Bunny still keys on the full query, including authentication and expiry. Default Built-in
parameters retain the existing canonical spelling.

Every response is `private, no-store`. Redirects are 307 with an empty body; denied/malformed
requests share a safe 404, unsupported methods get 405, and internal failures get a sanitized 500.
GET/HEAD share authorization rules. No media byte proxy or per-rendition DAM lookup occurs.
A trusted server `baseUrl` can support local testing; never derive it from requests. A mock CDN
must handle the signed Built-in Template URL with asset/version IDs, not just `receipt.path`.
Use a local HTTP origin for an HTTP mock; `baseUrl` does not bypass route authorization. Set
`diagnostics: process.env.NODE_ENV === 'development'` in app configuration for redacted policy
drift guidance after authorization. Logs contain permitted candidates and the policy-sharing
remedy, never original URLs, IDs, paths, receipts, or credentials.

Permission loss blocks future route requests. Previously issued CDN URLs remain usable until
expiry, subject to CDN/browser caching; already downloaded/decoded bytes cannot be revoked.
This route cannot make public Storage private. Use server-declared public prefixes and the
existing public/Next adapter for intentionally public media. Existing sealed Next routes,
static catalogs, custom Templates, markup, and low-level models remain supported.

## Shared file previews and signed-source playback

`Viewer` from `@transloadit/viewer/react/viewer` serves applications that already authorize
and sign their media. It renders responsive image models, direct thumbnail URLs, native video
and audio, single-page or scrolling PDFs, browser PDF frames, Markdown, plain text, and RTF. The separate entry keeps document
parsers and playback code out of existing image-only entry points. The shared Viewer entry also
loads document parsers and HLS dynamically, so image and native-media previews do not load them.
Direct images default to lazy loading and asynchronous decoding; use `loading="eager"` for a
selected image that should load immediately. `objectFit` also sets the blur placeholder's fit.

The application owns admission, signed URLs, UI controls, translations, and grant refreshes.
Viewer never grants access to a file. Render originals only after the user asks to open or play
one. Image models still use `TransloaditPicture` internally for responsive source selection.

```tsx
import { Viewer, useMediaPlayback } from '@transloadit/viewer/react/viewer'
import type { PlaybackSource } from '@transloadit/viewer/react/viewer'

export function Movie({ source, refresh }: {
  source: PlaybackSource
  refresh: () => Promise<PlaybackSource | undefined>
}) {
  const player = useMediaPlayback<HTMLVideoElement>(source, refresh)
  return (
    <>
      <Viewer kind="video" ref={player.media} {...player.events}
        controls={player.started} aria-label="Movie" />
      <button type="button" onClick={player.play}>Play</button>
    </>
  )
}
```

A playback source identifies `asset_id` and `version_id`, an authorized `mediaUrl`, and an
`expiresAt` deadline in epoch milliseconds, compared with the browser's `Date.now()` with a
5-second expiry margin. Derive it from client receipt time plus the grant's remaining lifetime
rather than copying an absolute server timestamp, so client clock skew does not shift expiry
decisions. `mediaFormat: 'hls'` selects native or JavaScript HLS; `mp4` and omission use native
playback. JavaScript HLS is available only for `<video>` in browsers supported by hls.js.
For `<audio>` or an unsupported browser, non-native HLS uses `fallbackUrl` after the hls.js chunk
loads, or reports failure. If the chunk cannot load, playback reports failure.
An optional `fallbackUrl` supplies an already-authorized MP4 alternative. Refreshes
must return the same asset and version. During error recovery, return a newly signed URL;
an unchanged or missing selected playback URL ends the attempt as failed.
Recovery keeps playback position, refuses replacement versions, and stops detached media and HLS
requests when its owner unmounts. Applications must
unmount or key the player when changing the selected asset/version.

`useMediaPlayback` exposes a native element ref, event handlers, `play()`, `prepare()` (native
controls without autoplay), and `started`, `loading`, and `failed` state. `prepare()` selects the
authorized MP4 fallback when HLS requires JavaScript, keeping `preload="none"` without requesting
the HLS manifest. It reports failure if neither native playback nor an MP4 fallback is available;
use `play()` to start JavaScript HLS explicitly. HLS loads `hls.js` only when native playback cannot
handle the stream. The caller supplies retry and failure controls; `play()` starts a fresh attempt
after failure, and unmounting always releases its media.
`started` becomes true when `play()` starts an attempt with a primary URL and stays true for
the hook's lifetime. It does not indicate whether media is currently playing. `prepare()` and
native-control playback leave it unchanged; apps that use `prepare()` must enable controls
themselves instead of relying on the example's `controls={player.started}`.
Once the media element is mounted, calling `play()` or `prepare()` without a primary `mediaUrl`
reports failure, even if a fallback URL is present.
The existing receipt-backed `Video` component remains available for applications using Viewer's
same-origin authorization route.

When a new source arrives while HLS with a `fallbackUrl` is playing buffered media in the last
60 seconds before `expiresAt`, the hook adopts the new grant for the same asset and version.
Within a playback attempt, media-error recovery calls `refresh()` at most once until the element
plays again. Entering the MP4 fallback can separately refresh an expired grant. A fresh attempt
or a `playing` event resets the recovery limit. A source with a `fallbackUrl`, including playback
already on the MP4 fallback, can also trigger recovery when it waits for data within 5 seconds
of expiry. A source or refresh answer with `mediaFormat: 'mp4'`, a `mediaUrl` and no `fallbackUrl`
signals completed preparation. It replaces on-the-fly playback with that MP4
at the current position when renewal or fallback next adopts it. Native media may briefly rebuffer.

After a serious HLS error, the hook may send a background `HEAD` request with `mode: 'no-cors'`
to `fallbackUrl` to start preparing the MP4. Supply an endpoint that permits this request. MP4
fallback waits for it to finish without a client timeout. Unmounting, terminal failure or a new
`play()`/`prepare()` attempt aborts the warm-up request. The hook does not inspect the opaque
response or verify that the server prepared the MP4.

### Choosing and opening a document

`viewerKind(mime, filename)` from `/documents` or `/react/viewer` returns `image`, `video`, `audio`, `pdf`, `markdown`, `text`, `rtf`, or `null`. Use the last three as the `format` of a `kind="document"` Viewer. It recognizes CSV, JSON, logs, YAML and common Markdown extensions with missing or generic MIME. SVG returns `null` because an SVG opened as a document can contain active content. For the PDF.js reader, pass `viewerKind(mime, filename, 'pdfjs')` to also recognize an `application/octet-stream` file named `.pdf`. Frame classification requires `application/pdf`.

```tsx
import { useDocumentPreview, Viewer } from '@transloadit/viewer/react/viewer'
import type { DocumentSource } from '@transloadit/viewer/react/viewer'

function Notes({ source, renew, size }: {
  source: DocumentSource
  renew: (signal: AbortSignal) => Promise<DocumentSource | undefined>
  size: number
}) {
  const preview = useDocumentPreview({ source, renew, size, format: 'markdown' })
  return <>
    <button type="button" onClick={preview.open}>Open notes</button>
    {preview.status === 'loading' && <p role="status">Loading notes…</p>}
    {preview.status === 'error' && <p role="alert">Preview unavailable ({preview.reason}).
      <button type="button" onClick={preview.retry}>Retry</button></p>}
    {preview.bytes && <Viewer kind="document" format="markdown" title="Notes"
      bytes={preview.bytes} mime={preview.mime} truncated={preview.truncated} />}
    {preview.status !== 'idle' && <button type="button" onClick={preview.close}>Close</button>}
  </>
}
```

Opening fetches the authorized `mediaUrl` with omitted credentials and referrer. Cross-origin responses need CORS. The hook requires `asset_id`. Supply `version_id` to bind every renewal to that version. `expiresAt` is optional (epoch milliseconds), and `mediaUrl` may be omitted when `renew(signal)` resolves the initial grant. Set `autoOpen` to open on mount and asset/version changes. It renews once per attempt when the URL is missing, near expiry, or returns HTTP 401/403. Retry renews before reusing a denied grant. Closing, unmounting and changing the selection abort pending work. `timeoutMs` defaults to 30 seconds of inactivity. A 401 is `expired`, a 403 is `forbidden`, and a stall is `network`.

The hook reads at most 2 MiB of text or Markdown plus the stream chunk needed to detect overflow. Pass its `truncated` flag to Viewer for a visible notice and its response `mime` for decoding. When passing your own bytes, supply the corresponding MIME, including its charset. A Unicode BOM takes priority. Unknown encodings fall back to UTF-8. Markdown above 256 KiB displays a notice and literal text. Rich Markdown skips embedded HTML, shows images as alt text, and permits only absolute HTTP(S) and mailto links. RTF requires a complete document of at most 256 KiB. Its formatting-only output is rendered in a sandboxed iframe. RTF uses light paper in both light and dark applications. For a themed surface, set `rtfAppearance="theme"` and pass `colorScheme` (`'light'`, `'dark'` or `'auto'` to follow the OS). Use `rtfColors={{ text, background }}` to customize that palette. Themed RTF replaces document highlights with the surface color and substitutes the theme text color for runs below 4.5:1 contrast. RTF colors and formatting use inline styles in the sandboxed frame. A host policy of `style-src 'self'` blocks those inline styles. The default paper surface still provides a light backdrop. Wide Markdown tables scroll horizontally inside the preview.

Existing callers can still use `readDocumentPreview(url, signal)` from `/documents`. This strict reader returns an ArrayBuffer and rejects oversized reads. Its original HTTP error categories are preserved. Reopening a document remounts its lazy renderer after a chunk-load error.

### PDF pages on phones

```tsx
import '@transloadit/viewer/viewer.css'
import { Viewer } from '@transloadit/viewer/react/viewer'

<Viewer kind="pdf" mode="pdfjs" documentKey={asset.version_id} src={grant?.mediaUrl} title="Lecture slides"
  filename={asset.filename} expiresAt={grant?.expiresAt}
  renew={signal => resolvePdfGrant(asset, signal)}
  renderError={(reason, retry) => <button onClick={retry}>Retry ({reason})</button>}
  onLoad={onFirstPageRendered} onError={onPreviewError} />
```

Deploy the matching browser assets from the Viewer package to the application’s own origin. Copy the whole directory so scanned slides can load their JavaScript image decoders and text can use PDF character maps and fallback fonts. For a site that serves `public/` at its root, run this ESM build step:

```ts
import { cp } from 'node:fs/promises'

await cp(
  new URL('.', import.meta.resolve('@transloadit/viewer/pdf.worker.mjs')),
  'public/assets/transloadit-viewer',
  { recursive: true },
)
```

Serve the `.mjs` and `.js` files as JavaScript modules. The default worker URL is `/assets/transloadit-viewer/pdf.worker.min.mjs`. Set `workerSrc` if you serve the directory under a different public path. Character maps, fonts and image decoders resolve relative to the worker. Set `assetBaseUrl` if those subdirectories live elsewhere on the app origin. Deploy the assets together with each Viewer update.

The document reader supports Safari 17.0 and later on iPhone, iPad and Mac. It uses the packaged legacy PDF.js browser build.

Give PDF.js the final authorized HTTP(S) URL on a separate origin. The reader sends GET requests with omitted credentials and referrer, rejects redirects and validates each response MIME. For octet-stream PDFs, supply the verified candidate filename when the URL path lacks a `.pdf` extension. Use `allowSameOrigin` only for a trusted PDF-only application endpoint.

PDF.js requests the chunks it needs from servers supporting byte ranges. Serve `Accept-Ranges: bytes`, an accurate `Content-Length`, uncompressed PDF bytes and standard `206` range responses. For a separate file origin enable CORS, including on 401/403 responses, and expose `Accept-Ranges, Content-Length, Content-Range, Content-Encoding`. Without range support, PDF.js streams the GET to its worker. Both paths enforce a 64 MiB file limit.

Set `documentKey` to a stable identifier for the immutable asset version. Updates to `src` or `expiresAt` then apply to subsequent requests while preserving the current page, zoom and loaded document. Changing the key opens the new version at `initialPage` (default 1). Supply `page` and `onPageChange` to control the one-based position from the host. Without a key, the resolved initial URL identifies the document. Omit `src` to obtain the first grant from `renew(signal)`. Bind renewal to the same immutable version. Return `{ mediaUrl, expiresAt? }` on the original file origin. A 401/403 on a later range renews the grant and replays that range with the new URL. Concurrent ranges share a renewal. The optional `timeoutMs` (default 30 seconds) bounds inactivity through first paint and each page render, including text and fonts. Incoming bytes extend the deadline. Render timeouts pause while the tab is hidden. Retry keeps the requested page and zoom. `onLoad()` fires after the first page renders and `onError(reason)` receives a typed failure. Provide `renderError(reason, retry)` for an application-owned retry button. `invalid-url` and `invalid-mime` use error feedback. `unsupportedFallback` handles missing reader support.

Import the stylesheet for responsive controls, fullscreen layout and the positioned text layer. The live page and zoom announcement is available to screen readers. In an auto-height container the page area defaults to `70dvh`. The optional `--tl-viewer-pdf-height` adjusts the page area. Narrow readers move zoom, fit and download actions into More actions. Readers can select text, type a page number, zoom, fit width, fit the page or expand to fullscreen. Set `autoFocus` to focus the reader on opening. Escape closes More actions first, then exits fullscreen. Pass an `originalLink` element only when downloads are allowed. For short-lived URLs the app can resolve a fresh grant when the user activates that action.

#### PDF layouts and links

The default `layout="page"` shows one page at a time. A narrow reader follows the page aspect ratio. Fit page accounts for a lightbox clipping an auto-height wrapper. Each page keeps its old canvas and text until the replacement is ready. This layout uses up to 4 million pixels per canvas, with a 4096-pixel side limit on touch devices and an 8192-pixel limit elsewhere. Swipe horizontally to turn pages when the page fits the viewport width. Left/Right and PageUp/PageDown move one page, Home/End jump to the ends. On vertically overflowing pages, start a new wheel gesture at the top or bottom of the page to turn one page. Fitted pages leave wheel scrolling to the host.

Use `layout="scroll"` for continuous vertical reading. This layout opens at Fit width. Focus the named document region to scroll with PageUp, PageDown, Space, the arrow keys, Home and End. The page field and `onPageChange` follow the page with the most visible area. Enter a page number or update the controlled `page` to jump. With a controlled page, echo `onPageChange` into `page` promptly. If the host keeps the old value for 200 ms, the reader returns to the controlled page. For slower updates, let the reader own the page and use `onPageChange` to observe it. Zoom keeps the same point on the current page near the center of the viewport. Keep `documentKey` stable across grant rotations to preserve the scroll offset.

```tsx
<Viewer
  kind="pdf"
  mode="pdfjs"
  layout="scroll"
  syncFragment
  title="Lecture slides"
  documentKey={asset.version_id}
  src={grant.mediaUrl}
  expiresAt={grant.expiresAt}
  renew={signal => resolvePdfGrant(asset, signal)}
/>
```

Set `syncFragment` only when a single reader owns the window’s URL fragment. It defaults to false. A link ending in `#page=3&zoom=page` opens page 3 at Fit page. Zoom accepts `width`, `page` or a percentage such as `125` (1–6400). Linked numeric zoom levels are limited to that range. The reader follows fragment changes and updates the current history entry after navigation settles. Changing only `#page` preserves zoom and changing only `#zoom` preserves the page. A plain anchor such as `#intro` stays intact. Controlled `page` and `zoom` props take precedence. Put the fragment on the hosting page’s URL, separate from the signed PDF URL.

The scroll layout estimates sheet sizes from the first page and corrects them as pages load. Only nearby pages have canvases and selectable text, so browser Find covers only the rendered window. Spacing between very small slides grows to keep all visible sheets in the window. The reader reserves at most four page canvases, including work in progress. On touch devices, including iPhones and iPads, each gets at most 3 million pixels and 4096 pixels per side. That caps the reader’s page bitmaps at 12 million pixels (about 46 MiB of RGBA). Other devices use up to 4 million pixels and 8192 pixels per side, or 16 million pixels total. High zoom uses CSS scaling above these limits and can look softer. PDF.js decoding, fonts, browser memory and other viewers are separate from this budget.

The toolbar and the desk behind the paper follow the system light or dark preference. Set `--tl-viewer-desk` and `--tl-viewer-toolbar-background` on an ancestor to match a lightbox. The toolbar also uses `--tl-viewer-color`, `--tl-viewer-border` and `--tl-viewer-focus` for text and icons, separators and keyboard focus. Set `--tl-viewer-control-border` for the page-number field and More actions popover, and `--tl-viewer-page-edge` for the paper outline.

For an inline reader that opens a separate larger view, keep `page` and `zoom` in the host and pass `onPageChange` and `onZoomChange` to both readers. The exported `PdfZoom` type accepts `'width'`, `'page'`, or a positive absolute scale, where 1 is 100%. Without a controlled zoom or fragment override, the single-page reader starts at Fit page when its container is wider than tall and Fit width otherwise. Fit modes recalculate for each viewport. Manual zoom keeps the same text size. Zoom buttons step between one quarter and four times the starting fit scale. When a separate reader starts at a manual scale, its zoom steps use that scale as their starting point.

Entering fullscreen saves the inline fit or scale and its zoom-step limits. Zoom and fit choices made in fullscreen apply until exit, when the reader restores the saved inline setting. For controlled readers, echo each `onZoomChange` value into `zoom` to accept the choice for the current view. Supplying a different `zoom` while expanded is an explicit host override for both views and becomes the new inline setting. On exit, `onZoomChange` reports the restored setting if it differs from the displayed zoom.

Set `expandOnPageTap` to open fullscreen when the user taps the page in a reader up to 512 CSS pixels wide. With a mouse, clicking the page background requests native fullscreen immediately and double-clicking text selects a word. On touchscreens, a double tap leaves the reader inline. The option defaults to false.

A strict application CSP can allow `script-src 'self'`, `worker-src 'self'`, `style-src 'self'`, `font-src 'self'` and `connect-src 'self' https://your-file-origin.example`. Serve chunks, fonts and the worker on the app origin. The worker response also needs `connect-src 'self'` and `script-src 'self'` to load matching maps, fonts and scan decoders. This configuration uses PDF.js fallback colors for ICC profiles.

`mode="frame"` is the default. Point it at an endpoint verified to serve `application/pdf` throughout navigation, and allow that host in `frame-src`. Pass its verified `mime` when available. The frame shows `loadingFallback` while opening. A browser error or a load exceeding `timeoutMs` (30 seconds by default) shows Retry. Use `renderError(reason, retry)` to customize this feedback. The browser frame receives an absolute `src` resolved against the document base URI. `onLoad(event)` receives the React iframe load event. `onError(reason)` reports invalid inputs or browser-reported failures. Browsers hide cross-origin HTTP status from iframe callbacks. Set `unsupportedFallback` for browsers that report no inline PDF support. For a GET-only signed URL, resolve the grant from your data layer and pass it directly to PDF.js. Office documents require upstream conversion.

### Document styles

Import `@transloadit/viewer/viewer.css` to opt into default document typography, link colors, wrapping, and page controls. Override `--tl-viewer-font`, `--tl-viewer-color`, `--tl-viewer-background`, `--tl-viewer-padding`, and `--tl-viewer-link` on an ancestor. `className` styles the Markdown/text article or RTF iframe, `richClassName` styles rendered Markdown, and `textClassName` styles literal text. For Markdown, map `--tl-viewer-border`, `--tl-viewer-code-background`, `--tl-viewer-monospace`, `--tl-viewer-heading-weight` and `--tl-viewer-paragraph-gap` to app tokens. For localized PDF controls, pass `labels` with strings for `navigation`, `previous`, `next`, `pageInput`, `zoomIn`, `zoomOut`, `fitWidth`, `fitPage`, `more`, `expand`, `collapse` and `retry`, and formatters for `pageCount(number, count)`, `page(number)` and `position(number, count, percent)`. Zoom percentages use the optional `locale` or the inherited HTML language. Set document `notices.truncated` and `notices.rawMarkdown` to translate the visible notices.
