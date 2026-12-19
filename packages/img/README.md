# `@transloadit/viewer`

**The API may change before 1.0. Pin the exact version in production.**

Viewer renders responsive images directly from Smart CDN (`<workspace>.tlcdn.com`), bypassing
the Next.js image optimizer. It also previews media and documents in React.

- **Build-time Next images:** use the catalog Quickstart below.
- [**Hosted document shares**](#hosted-document-shares) for a frameable reader in JavaScript or React.
- [**Document previews**](#documents) for PDFs, plain text, Markdown and RTF.
- **Live uploads, gallery previews and private video:** [React receipts](docs/react-storage.md) (video requires 0.0.8+).
- **Plain JavaScript or another framework:** [framework-neutral core](docs/reference.md#framework-neutral-core).
- **HTTP/S3 assets:** use a [restricted Template](#existing-http-or-s3-assets).

## Quickstart

Next.js 16.3.3+ App Router, React 19, Node.js runtime.
Install the tested versions in your existing app:

```bash
npm install --save-exact @transloadit/viewer@0.5.2
npm install --save-dev --save-exact @transloadit/node@6.13.0
```

Keep your project's package manager and lockfile: Yarn uses `yarn add --exact` and
`yarn add --dev --exact`; pnpm uses `pnpm add --save-exact` and `pnpm add --save-dev --save-exact`.
Storage needs a matching API2 deployment; [existing HTTP/S3 assets](#existing-http-or-s3-assets) do not.

Run beside `package.json`. Start with `auth login` even without an account: choose Sign up in the
browser it opens, create a free workspace, and approve the CLI. For `./hero.jpg`, use any JPEG you have.

Prefer `--hashed` for images you will replace; use the printed JSX path with its immutable filename.

```bash
npx @transloadit/node@6.13.0 auth login
npx @transloadit/node@6.13.0 storage store ./hero.jpg website/hero.jpg --public --hashed
```

`--public` publishes the directory recursively, including future uploads. In `next.config.ts`:

```ts
import type { NextConfig } from 'next'
import { withTransloaditImages } from '@transloadit/viewer/next/config'
const nextConfig: NextConfig = { /* your existing Next config */ }
export default withTransloaditImages(nextConfig)
```

Render in `app/page.tsx` or any Server Component. If your app has `src/`, prefix the source paths:
Use the path printed by your upload as `src`; the hash below is only an example.

```tsx
import { Image } from '@transloadit/viewer/next'
export default function Page() {
  return <Image storage src="website/hero.fce9d56a.jpg" alt="A canal house" width={960} preload />
}
```

Run `npm run dev` and open `/`. Commit `transloadit.images.json` and `transloadit-images.d.ts`, then deploy.
Public images need no app secrets. The required plugin bundles the catalog, with no runtime lookup.

## Hosted document shares

Hosted embeds require **Viewer 0.7.0 or later**. Install with
`npm install --save-exact @transloadit/viewer@0.7.0`.

Use the canonical `https://<workspace>.tlcdn.com/d/<token>/` share URL. Anyone with the link can
open it. Allow your app’s origin in the Workspace’s framing settings, including every ancestor
origin for nested frames. The hosted page supplies the reader and PDF.js assets.

```js
import { preview } from '@transloadit/viewer/embed'

const reader = preview(document.getElementById('reading'), shareUrl, {
  title: 'Week 3 reading',
  page: 3,
  zoom: 'width',
  lang: 'en',
  onError: (reason) => showNotice(reason),
})
reader.on('pageChange', (page) => savePosition(page))
document.getElementById('close').addEventListener('click', () => reader.destroy())
```

For a plain script, call `window.transloadit.preview` with the same arguments. To self-host, copy
`node_modules/@transloadit/viewer/dist/embed.global.js` to your public scripts directory.

```html
<script src="https://cdn.jsdelivr.net/npm/@transloadit/viewer@0.7.0/dist/embed.global.js"></script>
```

With React 19, pass `src={shareUrl}` or supply the 43-character token and Workspace separately.

```tsx
import { DocumentEmbed } from '@transloadit/viewer/react'

<DocumentEmbed token={token} workspace="acme" title="Week 3 reading" height="70vh" />
```

- JavaScript also accepts `preview(el, token, { workspace: 'acme' })`. Set a descriptive `title`
  for screen readers. It defaults to “Document”.
- `lang` sets the query parameter. `page` starts at 1 and `zoom` accepts `'width'`, `'page'` or a
  scale from 0.1 to 64 (`1.5` means 150%). Both go in the fragment. Options override link settings.
  Changing these inputs in React opens a new frame.
- The iframe fills the available width. Without an explicit `height` (pixels or a CSS length),
  `aspectRatio` defaults to `'3 / 4'`, capped at 80vh with a 400px minimum.
- Both APIs accept `onPreparing()`, `onReady()`, `onPageChange(page)` and `onError(reason)`.
  The helper’s `on('preparing' | 'ready' | 'pageChange' | 'error', callback)` returns a function
  that removes just that listener. `destroy()` removes the frame and all listeners. React cleans
  up on unmount.
- The page reports `unavailable`, `failed`, `expired` or `network`. A visible frame that stays
  silent for 15 seconds reports `blocked`. Check the framing settings and connectivity. A slow
  page can still become ready. A `preparing` message cancels this timeout.

## Documents

In an app with `react` and `react-dom` 19, run `npm install --save-exact @transloadit/viewer@0.5.2`.
The PDF.js reader and `useDocumentPreview` require Viewer **0.3.0 or later**. Your app authorizes
access to each file. Import the [default document styles](docs/react-storage.md#document-styles)
and the React components and hooks you use.

```tsx
import '@transloadit/viewer/viewer.css'
import { useDocumentPreview, Viewer } from '@transloadit/viewer/react/viewer'
```

- **PDF** — Use `<Viewer kind="pdf" mode="pdfjs" src={url} title="Report" />` with an authorized
  URL from a separate origin that allows CORS. [Serve the worker and its assets](docs/react-storage.md#pdf-pages-on-phones)
  from your app’s origin.
- **Plain text, Markdown and RTF** — [Read the file with `useDocumentPreview`](docs/react-storage.md#choosing-and-opening-a-document)
  and pass `bytes`, `mime` and `truncated` from the hook to `Viewer` alongside a `title`.
  Use `kind="document"` and set `format` to `"text"`, `"markdown"` or `"rtf"`.
- **Office** — Convert Word, Excel or PowerPoint files to PDF before passing them to Viewer.

## Responsive

Catalog paths autocomplete. `width` caps responsive size; `preload` is eager with preload/high priority.
`storage store --placeholder blur` requests a server ThumbHash; `placeholder="blur"` renders it.
[Placeholders, extraction cost, layouts and art direction](./docs/reference.md#responsive).

## Existing HTTP or S3 assets

Use a [compatible Template](./docs/reference.md#custom-templates) that pins your origin or bucket:

```tsx
<Image workspace="my-shop" template="products" src="chairs/oak.jpg" alt="An oak chair" width={1200} height={800} />
```

No Storage upload or catalog. Supply intrinsic dimensions and that workspace's server-only signing
key. Images shrink to fit their container by default; `layout="none"` leaves sizing to your CSS.
For private assets, authorize in the calling Server Component or use the per-request route
below, checking workspace, template and path. [Setup, metadata and defaults](./docs/reference.md#custom-templates).

## Private

Wire `getSession` to your application's session and per-object permissions; it is not an SDK helper:

```ts
// transloadit.authorize.ts, beside next.config.ts
import type { AuthorizeTransloaditImage } from '@transloadit/viewer/next/server'
import { transloaditStoragePreviewTemplate } from '@transloadit/viewer'
import { getSession } from './lib/authorization'
export const authorize: AuthorizeTransloaditImage = async ({ asset_id, request, template }) =>
  template === transloaditStoragePreviewTemplate &&
  asset_id !== undefined && (await getSession(request))?.canReadAsset(asset_id) === true
```

```ts
// app/api/storage-images/route.ts (prefix with src/ if needed)
export { GET, HEAD } from '@transloadit/viewer/next/route'
```

Console → Credentials → New Auth Key → “Private image delivery”: Smart CDN on, `smart_cdn:sign`
(`assemblies:write` is also accepted, but grants broader Assembly access). Use this application key,
not the disposable login key that `auth logout` revokes, in `.env.local` and your host's server-only build/runtime env:

```dotenv
TRANSLOADIT_SMART_CDN_KEY=…
TRANSLOADIT_SMART_CDN_SECRET=…
```

Restart `next dev` after adding the authorizer. [Private setup and authorization contract](./docs/reference.md#private).

## Private uploads in Next.js

For [live Storage receipts](./docs/react-storage.md#nextjs-app-router), install the current
release with `npm install --save-exact @transloadit/viewer@latest`. Your app's `authorizeAsset`
checks the current user's access to the requested version and action and returns its stored
receipt or `null`.

```ts
// app/api/transloadit/media/route.ts
import { createNextStorageRoute } from '@transloadit/viewer/next'
import { authorizeAsset } from '../../../../lib/media-delivery'

export const { GET, HEAD } = createNextStorageRoute({ authorizeAsset })
```

Set `TRANSLOADIT_KEY`, `TRANSLOADIT_SECRET` and `TRANSLOADIT_WORKSPACE` on the server at runtime.
This route needs no credentials during `next build`. If you use the separate Smart CDN key
pair above, [pass it explicitly](./docs/react-storage.md#nextjs-app-router).

## When it breaks

Use `errorFallback` for failed delivery; development adds the HEAD result. See the terminal.
[`baseUrl` and `urlParams`, diagnostics and recovery](./docs/reference.md#when-it-breaks).
Lost metadata? Restore the committed catalog or [recover it from Storage](./docs/reference.md#recovery).

## Reference

[Store an image from your application server](https://github.com/transloadit/node-sdk/blob/main/packages/node/README.md#store-an-image).
[Full reference](./docs/reference.md) · [Version-pinned delivery](./docs/reference.md#cache-and-markup-cost) · [Maintainer dogfood setup](https://github.com/transloadit/node-sdk/blob/main/docs/img-dogfood.md).
