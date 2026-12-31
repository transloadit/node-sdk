[![Build Status](https://github.com/transloadit/node-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/transloadit/node-sdk/actions/workflows/ci.yml)
[![Coverage](https://codecov.io/gh/transloadit/node-sdk/branch/main/graph/badge.svg)](https://codecov.io/gh/transloadit/node-sdk)

<a href="https://transloadit.com/?utm_source=github&utm_medium=referral&utm_campaign=sdks&utm_content=node_sdk">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://assets.transloadit.com/assets/images/sponsorships/logo-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="https://assets.transloadit.com/assets/images/sponsorships/logo-default.svg">
    <img src="https://assets.transloadit.com/assets/images/sponsorships/logo-default.svg" alt="Transloadit Logo">
  </picture>
</a>

This is the official **Node.js** SDK for [Transloadit](https://transloadit.com)'s file uploading and encoding service.

## Intro

[Transloadit](https://transloadit.com) is a service that helps you handle file
uploads, resize, crop and watermark your images, make GIFs, transcode your
videos, extract thumbnails, generate audio waveforms, [and so much more](https://transloadit.com/demos/). In
short, [Transloadit](https://transloadit.com) is the Swiss Army Knife for your
files.

This is a **Node.js** SDK to make it easy to talk to the
[Transloadit](https://transloadit.com) REST API.

## Requirements

- [Node.js](https://nodejs.org/en/) version 20.10.0 or newer
- [A Transloadit account](https://transloadit.com/signup/) ([free signup](https://transloadit.com/pricing/))
- [Your API credentials](https://transloadit.com/c/template-credentials) (`authKey`, `authSecret`)

## Install

Inside your project, type:

```bash
yarn add @transloadit/node
```

or

```bash
npm install --save @transloadit/node
```

The legacy npm package name `transloadit` is kept as an alias for backward compatibility, but
`@transloadit/node` is the canonical package name.

## Versioning and dependency updates

The SDK surface follows strict SemVer. API contract types and schemas follow API2 and can change
in minor releases, including type-breaking updates. See the
[versioning policy](https://github.com/transloadit/node-sdk/blob/main/CONTRIBUTING.md#versioning-policy).

- Commit your lockfile and type-check dependency update PRs.
- Use `~` ranges for stable contract types within a minor; patch releases do not change contract
  types. Use `^` to follow the API as it evolves.
- Use input types for instructions you write, for example
  `const params = { steps } satisfies CreateAssemblyParams`.
- Narrow fields from responses and parsed output before use (`null`, `undefined`, unknown strings).
- Do not depend on Zod internals such as wrapper classes, `.shape` or parse-time defaults.

## Command Line Interface (CLI)

This package includes a full-featured CLI for interacting with Transloadit from your terminal.

### Quick Start

Try Storage and Smart CDN with one maintained, runnable example:

```bash
npx @transloadit/node@latest init upload-once my-gallery
cd my-gallery
npm run demo
```

The initializer creates local files and installs dependencies; only `npm run demo` logs in and
uploads. Change the sizes in `demo.ts` and rerun it without uploading the original again.
See the [canonical example](./examples/upload-once/README.md) for requirements, credential scope
and the path from a local demo to a real application. Existing projects are never overwritten.

Log in through your browser, then run a command:

```bash
npx -y @transloadit/node auth login
npx -y @transloadit/node auth status
npx -y @transloadit/node --help
```

No account yet? Choose Sign up in the browser, create your workspace, then approve the code from
your terminal. Login saves a dedicated CLI key in the owner-only `~/.transloadit/credentials` file.
Use `auth login --no-browser` to open the printed link yourself; `auth login --stdin` imports dotenv
credentials without browser approval. Existing saved credentials require `--replace`.

### CI and manual credentials

For automation, provide an appropriately scoped key through your CI secret manager:

```bash
export TRANSLOADIT_KEY="YOUR_TRANSLOADIT_KEY"
export TRANSLOADIT_SECRET="YOUR_TRANSLOADIT_SECRET"
```

For application servers, provision a separate deployment key rather than copying your CLI login.
`auth logout` revokes the saved CLI key; it should not interrupt a deployed application.

The CLI binary is still called `transloadit`, so command examples below may use
`npx transloadit ...`.

### Credential Resolution

The CLI resolves authentication in this order:

1. Shell environment variables such as `TRANSLOADIT_KEY`, `TRANSLOADIT_SECRET`, and `TRANSLOADIT_AUTH_TOKEN`
2. The current working directory `.env`
3. `~/.transloadit/credentials`

The home credentials file uses dotenv syntax. It is meant for user-level CLI use, so Intents and
other commands work from any directory on your machine without having to export credentials first.

Example `~/.transloadit/credentials`:

```env
TRANSLOADIT_KEY="YOUR_TRANSLOADIT_KEY"
TRANSLOADIT_SECRET="YOUR_TRANSLOADIT_SECRET"
# Optional:
# TRANSLOADIT_ENDPOINT="https://api2.transloadit.com"
# TRANSLOADIT_AUTH_TOKEN="YOUR_BEARER_TOKEN"
```

If you want to use a different path, set `TRANSLOADIT_CREDENTIALS_FILE=/abs/path/to/credentials.env`.

Most commands can authenticate with either `TRANSLOADIT_AUTH_TOKEN` or `TRANSLOADIT_KEY` +
`TRANSLOADIT_SECRET`. Commands that mint bearer tokens or generate signatures still require
`TRANSLOADIT_KEY` and `TRANSLOADIT_SECRET`.

### Run a Prompt

`run` compiles a natural-language prompt into validated Assembly Instructions and runs them
immediately:

```bash
npx -y @transloadit/node run "resize uploaded images to 400px wide" --input image.jpg --output result.jpg

# Print result URLs instead of downloading the output
npx -y @transloadit/node run "extract a waveform image from this audio" --input audio.mp3 --print-urls
```

Repeat `--input` for multiple files, or pass a directory. Use `--single-assembly` to process the
inputs together. `run` also supports `--watch`, `--recursive`, `--concurrency`, and
`--url-download-timeout` (milliseconds per URL input, default: `300000`).

### Compile Assembly Instructions

`assembly-instructions compile` prints validated Assembly Instructions JSON with a top-level
`steps` property to stdout. Save it to inspect, lint, or reuse the instructions before processing
files:

```bash
npx -y @transloadit/node assembly-instructions compile "resize uploaded images to 400px wide" > instructions.json
npx -y @transloadit/node assemblies lint --steps instructions.json
npx -y @transloadit/node assemblies create --steps instructions.json --input image.jpg --output result.jpg
```

`assemblies create --steps` accepts steps-only JSON or a wrapper containing only `steps`. Set
Template fields separately with `--field NAME=VALUE`; other wrapper properties are rejected.

Both prompt commands use the credential resolution above and support these compiler options:

| Flag | Description |
| --- | --- |
| `--model` | Select the AI model used to compile the instructions. |
| `--max-attempts` | Limit the number of validation attempts. |
| `--timeout` | Set the compiler Assembly timeout in milliseconds. |
| `--mcp-server` | Set the MCP server URL used for Robot documentation and instruction linting. |

### Storage images for Next.js

Follow the [Viewer Quickstart](https://github.com/transloadit/node-sdk/blob/main/packages/img/README.md)
to install `@transloadit/viewer`. In a Next.js 16.3.3+ App Router project with Storage enabled, run:

```bash
npx @transloadit/node@6.13.0 auth login
npx @transloadit/node@6.13.0 storage store ./hero.jpg website/hero.jpg --public --hashed
npm run dev
```

Follow the image package Quickstart to add its Next plugin and import Image from the package.
`--hashed` creates an immutable filename; use the printed JSX path, including its content hash.
Start with `auth login` even without an account: choose Sign up in the browser it opens, then approve
the CLI. For application-server uploads instead of CLI seeding, see [Store an image](#store-an-image).
Login opens browser approval (on Windows, open the printed URL) and saves one combined Auth Key,
workspace and signing algorithm in the owner-only credentials file. `--no-browser` prints the
approval URL; `--stdin` accepts dotenv credentials for automation. Existing credentials require
`--replace`. Login also checks Storage policy access with a bounded read-only request; if that
fails, it saves the login and prints a Console link. This check does not prove upload availability.

Store creates `transloadit.images.json` and derived `transloadit-images.d.ts`; commit both. The
catalog carries workspace, public prefixes, image receipts and other file receipts: no public
app env is needed. Viewer reads its `images` entries; see [Mixed-media originals](#mixed-media-originals)
for other media and the original-byte verification contract.
`--public` declares the destination directory recursively, including future uploads, after saving
the receipt. Plain store never publishes. `image init website/ --example` is an optional example
generator; private init (`image init uploads/ --private`) creates `transloadit.authorize.ts` and a
route that denies access until you connect per-object authorization. Use a separate deployment key.
Existing code/env files are never overwritten. Missing trailing directory slashes are accepted.

Store uploads originals and appends validated receipts to `transloadit.images.json`; commit it.
`storage store ./images/*.jpg website/` stores shell-expanded files, checkpointing each success.
It prints `width={960}` (bounded by the original), with a filename-derived alt and a reminder.
Images are never decoded locally. Add `--placeholder blur` to request a server ThumbHash;
omission or `--placeholder empty` performs no extraction. Successful extraction adds metadata
usage equal to 20% of the file's bytes. Viewer's separate `placeholder="blur"` opts into rendering.
Extraction is best-effort: a missing hash does not fail the upload or trigger another one.
For live user-upload galleries, use [dynamic React receipts](https://github.com/transloadit/node-sdk/blob/main/packages/img/docs/react-storage.md)
instead of a committed catalog. Authorize preview access before returning a receipt's ThumbHash;
the hash contains recognizable image data.
An occupied path conflicts unless `--overwrite` is explicit; prefer `--hashed` for immutable
filenames. Matching receipts skip repeat uploads; changed bytes get a new name.
Storage receipts pin the returned `asset_id` and `version_id`. The image URL selects that exact
retained version, including after rename or overwrite; `v` is a real version, not a cache-busting hash.
Publication can also be managed explicitly:

```bash
yarn transloadit storage publish website/
yarn transloadit storage publications
yarn transloadit storage unpublish website/
yarn transloadit auth status
yarn transloadit auth logout
```

Logout revokes browser-login keys, including their use by any application. Imported (`--stdin`)
and legacy keys are only forgotten locally; `auth logout --revoke` explicitly revokes those too.

Unpublishing stops origin access but cannot recall cached/downloaded bytes. For lost metadata,
restore the committed catalog or use the signed native catalog API with `dam:read` or `dam:write`.
Older API deployments may not yet expose these reads; see [Recovery options and prerequisites](https://github.com/transloadit/node-sdk/blob/main/packages/img/docs/reference.md#recovery).

Storage commands report the selected credential source on stderr before operating. Ordinary
commands retain shell → project `.env` → saved login precedence; init prefers the saved login.
Store, list, sync and publication verify the selected key against the catalog workspace and stop
before acting on a mismatch. An explicit `--workspace` opts out, but never mixes catalogs: use
`--receipts` for a separate workspace's catalog. Status shows the saved workspace/key description;
logout revokes that key before deleting the credentials file and preserves it if revocation fails.
The endpoint stays bound to those credentials unless explicitly overridden. JSON result output
stays on stdout; credentials are never printed. See the
[image Quickstart](https://github.com/transloadit/node-sdk/blob/main/packages/img/README.md)
and [reference](https://github.com/transloadit/node-sdk/blob/main/packages/img/docs/reference.md).

### Minting Bearer Tokens (Hosted MCP)

If you want to connect an agent to the Transloadit-hosted MCP endpoint, mint a short-lived bearer
token via `POST /token`. This command also uses the same credential resolution order above:

```bash
# Prints JSON to stdout (stderr may include npx/npm noise)
npx -y transloadit auth token --aud mcp
```

To reduce blast radius, you can request a narrower set of scopes. The server will only grant scopes
that your Auth Key already has (it applies an intersection), and will error if you request scopes
you are not allowed to use.

```bash
# Request a narrower token (comma-separated scopes)
npx -y transloadit auth token --aud mcp --scope assemblies:write,templates:read
```

### Processing Media

Assembly runs print their ID and status URL to stderr, including when processing fails.
`--json` writes newline-delimited JSON summaries for terminal Assembly statuses, with their
reference, final status, and `ignored_errors`. Ignored errors also produce a warning with their
count and up to five details.
If polling fails before a terminal status is retrieved, the error and known Assembly reference
are reported on stderr.
With `--print-urls`, JSON remains a single object containing `urls` and `assemblies`.
This document is written after the batch finishes; an input or watch error that aborts the batch
can prevent it from being written.
`--output -` keeps Assembly summaries off stdout; the reference stays on stderr.
When creating Assemblies, invalid Robot parameters and API failures produce a short diagnostic and
a nonzero exit status.

For common one-off tasks, prefer the intent-first commands:

The full generated intent reference also lives in [`docs/intent-commands.md`](./docs/intent-commands.md).

<!-- GENERATED_INTENT_DOCS:START -->

#### At a glance

Intent commands are the fastest path to common one-off tasks from the CLI.
Authentication is resolved in this order: shell environment, the current working directory `.env`, then `~/.transloadit/credentials`.
The home credentials file uses dotenv syntax and can include `TRANSLOADIT_KEY`, `TRANSLOADIT_SECRET`, `TRANSLOADIT_ENDPOINT`, and `TRANSLOADIT_AUTH_TOKEN`.
Use `--print-urls` when you want temporary result URLs without downloading locally.
All intent commands also support the global CLI flags `--json`, `--log-level`, `--endpoint`, and `--help`.

| Command | What it does | Input | Output |
| --- | --- | --- | --- |
| `image generate` | Generate images from text prompts | file, dir, URL, base64 | file |
| `preview generate` | Generate a preview thumbnail | file, dir, URL, base64 | file |
| `image remove-background` | Remove the background from images | file, dir, URL, base64 | file |
| `image merge` | Merge several images into a single image | file, dir, URL, base64 | file |
| `image optimize` | Optimize image file sizes | file, dir, URL, base64 | file |
| `image resize` | Convert, resize, or watermark images | file, dir, URL, base64 | file |
| `image upscale` | Upscale images | file, dir, URL, base64 | file |
| `document convert` | Convert documents into different formats | file, dir, URL, base64 | file |
| `document optimize` | Reduce PDF file size | file, dir, URL, base64 | file |
| `document auto-rotate` | Auto-rotate documents to the correct orientation | file, dir, URL, base64 | file |
| `document thumbs` | Extract thumbnail images from documents | file, dir, URL, base64 | directory |
| `audio waveform` | Generate waveform images from audio | file, dir, URL, base64 | file |
| `speech transcribe` | Transcribe speech in audio or video files | file, dir, URL, base64 | file |
| `text speak` | Speak text | file, dir, URL, base64 | file |
| `video thumbs` | Extract thumbnails from videos | file, dir, URL, base64 | directory |
| `video encode-hls` | Run builtin/encode-hls-video@latest | file, dir, URL, base64 | directory |
| `image describe` | Describe images as labels or publishable text fields | file, dir, URL, base64 | file |
| `markdown pdf` | Render Markdown files as PDFs | file, dir, URL, base64 | file |
| `markdown docx` | Render Markdown files as DOCX documents | file, dir, URL, base64 | file |
| `file compress` | Compress files | file, dir, URL, base64 | file |
| `file decompress` | Decompress archives | file, dir, URL, base64 | directory |

> If you omit `--output`, the CLI writes next to a single local file input when it can, otherwise it falls back to the current working directory. Use `--print-urls` alone when you want URLs without downloading locally.

#### Shared flags

These flags are available across many intent commands, so the per-command sections below focus on differences.

**Shared file input & output flags**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--input, -i` | `path \| dir \| url \| -` | varies | `input.file` | Provide an input path, directory, URL, or - for stdin |
| `--input-base64` | `base64 \| data URL` | no | `data:text/plain;base64,SGVsbG8=` | Provide base64-encoded input content directly |
| `--output, -o` | `path` | no | `output.file` | Write the result to this path or directory. If omitted, the CLI infers a local output path. |
| `--print-urls` | `boolean` | no | `false` | Print temporary result URLs after completion |

**Shared no-input output flags**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--output, -o` | `path` | no | `output.file` | Write the result to this path. If omitted, the CLI infers a local output path. |
| `--print-urls` | `boolean` | no | `false` | Print temporary result URLs after completion |

**Shared processing flags**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--recursive, -r` | `boolean` | no | `false` | Enumerate input directories recursively |
| `--delete-after-processing, -d` | `boolean` | no | `false` | Delete input files after they are processed |
| `--reprocess-stale` | `boolean` | no | `false` | Process inputs even if output is newer |

**Shared watch flags**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--watch, -w` | `boolean` | no | `false` | Watch inputs for changes |
| `--concurrency, -c` | `number` | no | `5` | Maximum number of concurrent assemblies (default: 5) |

**Shared bundling flags**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--single-assembly` | `boolean` | no | `false` | Pass all input files to a single assembly instead of one assembly per file |

#### `image generate`

Generate images from text prompts

Runs `/image/generate`. Without inputs, this is text-to-image. With one or more `--input` files, the inputs are bundled into a single assembly so the prompt can refer to them by filename.

**Usage**

```bash
npx transloadit image generate [--input <path|dir|url|->] [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: single assembly
- Backend: semantic alias `image-generate`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--prompt` | `string` | yes | `"A red bicycle in a studio"` | The prompt describing the desired image content. |
| `--model` | `string` | no | `openai/gpt-image-2.5-flare` | Defaults to openai/gpt-image-2.5-flare. Choose openai/gpt-image-2.5-sunburst for precision. Explicit older models remain supported. |
| `--format` | `string` | no | `jpg` | Format of the generated image. |
| `--seed` | `number` | no | — | Seed for the random number generator. |
| `--aspect-ratio` | `string` | no | — | Aspect ratio of the generated image. |
| `--height` | `number` | no | — | Height of the generated image. |
| `--width` | `number` | no | — | Width of the generated image. |
| `--style` | `string` | no | — | Style of the generated image. |
| `--num-outputs` | `number` | no | — | Number of image variants to generate. |

**Examples**

```bash
# Generate an image from text
transloadit image generate --prompt "A red bicycle in a studio" --output output.png
# Generate with OpenAI Images 2.5 Sunburst
transloadit image generate --model openai/gpt-image-2.5-sunburst --width 1024 --height 1024 --prompt "A ceramic coffee mug on a white sweep" --output output.png
# Guide generation with one input image
transloadit image generate --input subject.jpg --prompt "Place subject.jpg on a magazine cover" --output output.png
# Guide generation with multiple input images
transloadit image generate --input person1.jpg --input person2.jpg --input background.jpg --prompt "Place person1.jpg feeding person2.jpg in front of background.jpg" --output output.png
```

#### `preview generate`

Generate a preview thumbnail

Runs `/file/preview` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit preview generate --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/file/preview`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--format` | `string` | no | `jpg` | The output format for the generated thumbnail image. If a short video clip is generated using the clip strategy, its format is defined by clip_format. |
| `--quality` | `number` | no | `1` | Compression quality for still previews, from 1 to 100. When specified, the final image resize encodes directly into the requested format at this quality and strips embedded… |
| `--width` | `number` | no | `1` | Width of the thumbnail, in pixels. |
| `--height` | `number` | no | `1` | Height of the thumbnail, in pixels. |
| `--resize-strategy` | `string` | no | `crop` | To achieve the desired dimensions of the preview thumbnail, the Robot might have to resize the generated image. |
| `--background` | `string` | no | `value` | The hexadecimal code of the color used to fill the background (only used for the pad resize strategy). |
| `--zoom` | `boolean` | no | `true` | If set to false, smaller images will not be stretched to the desired width and height. |
| `--strategy` | `json` | no | `value` | Definition of the thumbnail generation process per file category. |
| `--artwork-outer-color` | `string` | no | `value` | The color used in the outer parts of the artwork's gradient. |
| `--artwork-center-color` | `string` | no | `value` | The color used in the center of the artwork's gradient. |
| `--waveform-center-color` | `string` | no | `value` | The color used in the center of the waveform's gradient. The format is #rrggbb[aa] (red, green, blue, alpha). Only used if the waveform strategy for audio files is applied. |
| `--waveform-outer-color` | `string` | no | `value` | The color used in the outer parts of the waveform's gradient. The format is #rrggbb[aa] (red, green, blue, alpha). Only used if the waveform strategy for audio files is applied. |
| `--waveform-height` | `number` | no | `1` | Height of the waveform, in pixels. Only used if the waveform strategy for audio files is applied. It can be utilized to ensure that the waveform only takes up a section of the… |
| `--waveform-width` | `number` | no | `1` | Width of the waveform, in pixels. Only used if the waveform strategy for audio files is applied. It can be utilized to ensure that the waveform only takes up a section of the… |
| `--icon-style` | `string` | no | `square` | The style of the icon generated if the icon strategy is applied. |
| `--icon-text-color` | `string` | no | `value` | The color of the text used in the icon. The format is #rrggbb[aa]. Only used if the icon strategy is applied. |
| `--icon-text-font` | `string` | no | `value` | The font family of the text used in the icon. Only used if the icon strategy is applied. Here is a list of all supported fonts. |
| `--icon-text-content` | `string` | no | `extension` | The content of the text box in generated icons. Only used if the icon_style parameter is set to with-text. The default value, extension, adds the file extension (e.g. MP4, JPEG)… |
| `--optimize` | `boolean` | no | `true` | Specifies whether the generated preview image should be optimized to reduce its file size while maintaining visual quality. |
| `--optimize-priority` | `string` | no | `compression-ratio` | Specifies whether conversion speed or compression ratio is prioritized when optimizing images. |
| `--optimize-progressive` | `boolean` | no | `true` | Specifies whether images should be interlaced, which makes the result image load progressively in browsers. |
| `--clip-format` | `string` | no | `apng` | The animated image format for the generated video clip. Only used if the clip strategy for video files is applied. Please consult the MDN Web Docs for detailed information about… |
| `--clip-offset` | `number` | no | `1` | The start position in seconds of where the clip is cut. Only used if the clip strategy for video files is applied. For large videos, only portions of the file may be imported to… |
| `--clip-duration` | `number` | no | `1` | The duration in seconds of the generated video clip. Only used if the clip strategy for video files is applied. Be aware that a longer clip duration also results in a larger file… |
| `--clip-framerate` | `number` | no | `1` | The framerate of the generated video clip. Only used if the clip strategy for video files is applied. Be aware that a higher framerate appears smoother but also results in a… |
| `--clip-loop` | `boolean` | no | `true` | Specifies whether the generated animated image should loop forever (true) or stop after playing the animation once (false). |

**Examples**

```bash
transloadit preview generate --input input.file --output output.file
```

#### `image remove-background`

Remove the background from images

Runs `/image/bgremove` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit image remove-background --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/image/bgremove`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--select` | `string` | no | `foreground` | Region to select and keep in the image. The other region is removed. |
| `--format` | `string` | no | `png` | Format of the generated image. Defaults to PNG when not provided. |
| `--provider` | `string` | no | `aws` | Chooses the best provider based on your request. Select a specific provider to override automatic selection. |
| `--model` | `string` | no | `value` | Provider-specific model to use for removing the background. Mostly intended for testing and evaluation. |

**Examples**

```bash
transloadit image remove-background --input input.png --output output.png
```

#### `image merge`

Merge several images into a single image

Runs `/image/merge` for the provided inputs and writes the result to `--output`.

**Usage**

```bash
npx transloadit image merge --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: single assembly
- Backend: `/image/merge`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--format` | `string` | no | `jpg` | The output format for the modified image. |
| `--direction` | `string` | no | `horizontal` | Specifies the direction which the images are displayed. Use grid to arrange inputs left-to-right and top-to-bottom. Only applies to the default spritesheet layout. Ignored when… |
| `--effect` | `string` | no | `mosaic` | Applies a styled collage layout instead of a plain horizontal or vertical spritesheet. |
| `--columns` | `number` | no | `1` | Number of columns in the grid layout. Only applies when direction is grid. If omitted, columns are calculated automatically from the number of inputs and requested rows. |
| `--rows` | `number` | no | `1` | Number of rows in the grid layout. Only applies when direction is grid. If omitted, rows are calculated automatically from the number of inputs and requested columns. |
| `--cell-width` | `number` | no | `1` | Uniform width for each grid cell in pixels. Only applies when direction is grid. Images are resized to fit within the cell while preserving aspect ratio. |
| `--cell-height` | `number` | no | `1` | Uniform height for each grid cell in pixels. Only applies when direction is grid. Images are resized to fit within the cell while preserving aspect ratio. |
| `--border` | `number` | no | `1` | An integer value which defines the gap between images on the spritesheet. |
| `--background` | `string` | no | `transparent` | Either the hexadecimal code or name of the color used to fill the background (only shown with a border > 1). |
| `--width` | `number` | no | `1` | The output canvas width in pixels. This is mainly used by styled effects such as polaroid-stack and mosaic. |
| `--height` | `number` | no | `1` | The output canvas height in pixels. This is mainly used by styled effects such as polaroid-stack and mosaic. |
| `--seed` | `number` | no | `1` | Optional deterministic seed used by styled effects such as polaroid-stack and mosaic. |
| `--shuffle` | `boolean` | no | `true` | Whether styled effects such as polaroid-stack and mosaic may shuffle the input order before laying out the canvas. |
| `--sort-by` | `string` | no | `auto` | Controls how bundled inputs are ordered when no explicit numbered alias for the input type is used. |
| `--coverage` | `number` | no | `1` | Area-coverage multiplier for the polaroid-stack effect. Controls how large each polaroid is relative to the canvas and consequently how much of the canvas is covered by photos.… |
| `--adaptive-filtering` | `boolean` | no | `true` | Controls the image compression for PNG images. Setting to true results in smaller file size, while increasing processing time. It is encouraged to keep this option disabled. |
| `--quality` | `number` | no | `1` | Controls the image compression for JPG, PNG, and WebP images. Please also take a look at 🤖/image/optimize. |

**Examples**

```bash
transloadit image merge --input input.png --output output.png
```

#### `image optimize`

Optimize image file sizes

Runs `/image/optimize` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit image optimize --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/image/optimize`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--priority` | `string` | no | `compression-ratio` | Selects the JPEG and PNG optimization tools. The default, "compression-ratio", favors smaller files. For JPEGs, it can use lossy re-encoding at quality 75 when… |
| `--progressive` | `boolean` | no | `true` | Requests progressive or interlaced output from the selected tools when set to true. |
| `--preserve-meta-data` | `boolean` | no | `true` | Specifies if the image's metadata should be preserved during the optimization, or not. |
| `--fix-breaking-images` | `boolean` | no | `true` | If set to true this parameter tries to fix images that would otherwise make the underlying tool error out and thereby break your Assemblies . |
| `--lossy` | `boolean` | no | `true` | When set to false (the default), only lossless PNG optimizers are used, disabling pngquant to preserve color accuracy. |

**Examples**

```bash
transloadit image optimize --input input.png --output output.png
```

#### `image resize`

Convert, resize, or watermark images

Runs `/image/resize` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit image resize --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/image/resize`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--format` | `string` | no | `value` | The output format for the modified image. Some of the most important available formats are "jpg", "png", "gif", "tiff", and "jxl" for JPEG XL. For a complete list of all formats… |
| `--width` | `number` | no | `1` | Width of the result in pixels. If not specified, will default to the width of the original. |
| `--height` | `number` | no | `1` | Height of the new image, in pixels. If not specified, will default to the height of the input image. |
| `--resize-strategy` | `string` | no | `crop` | See the list of available resize strategies. |
| `--zoom` | `boolean` | no | `true` | If this is set to false, smaller images will not be stretched to the desired width and height. |
| `--crop` | `auto` | no | `value` | Specify an object containing coordinates for the top left and bottom right corners of the rectangle to be cropped from the original image(s). |
| `--gravity` | `string` | no | `bottom` | Sets crop direction for crop or fillcrop without explicit coordinates. |
| `--strip` | `boolean` | no | `true` | Strips all metadata from the image. This is useful to keep thumbnails as small as possible. |
| `--alpha` | `string` | no | `Activate` | Gives control of the alpha/matte channel of an image. |
| `--preclip-alpha` | `string` | no | `Activate` | Gives control of the alpha/matte channel of an image before applying the clipping path via clip: true. |
| `--flatten` | `boolean` | no | `true` | Flattens all layers onto the specified background to achieve better results from transparent formats to non-transparent formats, as explained in the ImageMagick documentation. |
| `--correct-gamma` | `boolean` | no | `true` | Prevents gamma errors common in many image scaling algorithms. |
| `--quality` | `number` | no | `1` | Controls the image compression for JPG and PNG images. Please also take a look at 🤖/image/optimize. |
| `--adaptive-filtering` | `boolean` | no | `true` | Controls the image compression for PNG images. Setting to true results in smaller file size, while increasing processing time. It is encouraged to keep this option disabled. |
| `--background` | `string` | no | `transparent` | Either the hexadecimal code or name of the color used to fill the background (used for the pad resize strategy). |
| `--frame` | `number` | no | `1` | Use this parameter when dealing with animated GIF files to specify which frame of the GIF is used for the operation. |
| `--colorspace` | `string` | no | `CMY` | Sets the image colorspace. For details about the available values, see the ImageMagick documentation. Please note that if you were using "RGB", we recommend using "sRGB" instead… |
| `--type` | `string` | no | `Bilevel` | Sets the image color type. For details about the available values, see the ImageMagick documentation. If you're using colorspace, ImageMagick might try to find the most efficient… |
| `--sepia` | `number` | no | `1` | Applies a sepia tone effect in percent. |
| `--rotation` | `auto` | no | `auto` | Determines whether the image should be rotated. Use any number to specify the rotation angle in degrees (e.g., 90, 180, 270, 360, or precise values like 2.9). Use the value true… |
| `--compress` | `string` | no | `BZip` | Specifies pixel compression for when the image is written. Compression is disabled by default. Please also take a look at 🤖/image/optimize. |
| `--blur` | `string` | no | `value` | Specifies gaussian blur, using a value with the form {radius}x{sigma}. |
| `--blur-regions` | `json` | no | `value` | Specifies an array of ellipse objects that should be blurred on the image. |
| `--brightness` | `number` | no | `1` | Increases or decreases the brightness of the image by using a multiplier. For example 1.5 would increase the brightness by 50%, and 0.75 would decrease the brightness by 25%. |
| `--saturation` | `number` | no | `1` | Increases or decreases the saturation of the image by using a multiplier. For example 1.5 would increase the saturation by 50%, and 0.75 would decrease the saturation by 25%. |
| `--hue` | `number` | no | `1` | Changes the hue by rotating the color of the image. The value 100 would produce no change whereas 0 and 200 will negate the colors in the image. |
| `--contrast` | `number` | no | `1` | Adjusts the contrast of the image. A value of 1 produces no change. Values below 1 decrease contrast, and values above 1 increase it. Start with small adjustments, such as 0.9 or… |
| `--watermark-url` | `string` | no | `value` | A URL indicating a PNG image to be overlaid above this image. |
| `--watermark-position` | `string[]` | no | `bottom` | The position at which the watermark is placed. The available options are "center", "top", "bottom", "left", and "right". You can also combine options, such as "bottom-right". An… |
| `--watermark-x-offset` | `number` | no | `1` | The x-offset in number of pixels at which the watermark will be placed in relation to the position it has due to watermark_position. |
| `--watermark-y-offset` | `number` | no | `1` | The y-offset in number of pixels at which the watermark will be placed in relation to the position it has due to watermark_position. |
| `--watermark-size` | `string` | no | `value` | The size of the watermark, as a percentage. For example, a value of "50%" means that size of the watermark will be 50% of the size of image on which it is placed. The exact… |
| `--watermark-resize-strategy` | `string` | no | `area` | Available values are "fit", "min_fit", "stretch" and "area". |
| `--watermark-opacity` | `number` | no | `1` | The opacity of the watermark, where 0.0 is fully transparent and 1.0 is fully opaque. |
| `--watermark-repeat-x` | `boolean` | no | `true` | When set to true, the watermark will be repeated horizontally across the entire width of the image. |
| `--watermark-repeat-y` | `boolean` | no | `true` | When set to true, the watermark will be repeated vertically across the entire height of the image. |
| `--text` | `json` | no | `value` | Text overlays to be applied to the image. Can be either a single text object or an array of text objects. Each text object contains text rules. The following text parameters are… |
| `--progressive` | `boolean` | no | `true` | Interlaces the image if set to true, which makes the image load progressively in browsers. |
| `--transparent` | `string` | no | `transparent` | Make this color transparent within the image. Example: "255,255,255". |
| `--trim-whitespace` | `boolean` | no | `true` | This determines if additional whitespace around the image should first be trimmed away. |
| `--clip` | `auto` | no | `value` | Apply the clipping path to other operations in the resize job, if one is present. |
| `--negate` | `boolean` | no | `true` | Replace each pixel with its complementary color, effectively negating the image. Especially useful when testing clipping. |
| `--clut` | `boolean` | no | `true` | Applies a Color Look-Up Table (CLUT) image to remap the colors of the input image using ImageMagick's -clut operator. |
| `--density` | `string` | no | `value` | While in-memory quality and file format depth specifies the color resolution, the density of an image is the spatial (space) resolution of the image. |
| `--monochrome` | `boolean` | no | `true` | Transform the image to black and white. This is a shortcut for setting the colorspace to Gray and type to Bilevel. |
| `--shave` | `auto` | no | `value` | Shave pixels from the image edges. The value should be in the format width or widthxheight to specify the number of pixels to remove from each side. |

**Examples**

```bash
transloadit image resize --input input.png --output output.png
```

#### `image upscale`

Upscale images

Runs `/image/upscale` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit image upscale --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/image/upscale`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--model` | `string` | no | `nightmareai/real-esrgan` | The AI model to use for image upscaling. Defaults to nightmareai/real-esrgan. Real-ESRGAN inputs exceeding 2,096,704 pixels are resized proportionally before upscaling. |
| `--scale` | `number` | no | `2` | Upscale factor, applied after any input resizing. Defaults to 2. GFPGAN results are resized after restoration to match this factor. |
| `--face-enhance` | `boolean` | no | `true` | Enable face enhancement with Real-ESRGAN or face upsampling with CodeFormer. GFPGAN always performs face restoration and ignores this parameter. Defaults to false. |

**Examples**

```bash
transloadit image upscale --input input.png --output output.png
```

#### `document convert`

Convert documents into different formats

Runs `/document/convert` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit document convert --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/document/convert`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--format` | `string` | yes | `pdf` | The desired format for document conversion. |
| `--markdown-format` | `string` | no | `commonmark` | Markdown can be represented in several variants, so when using this Robot to transform Markdown into HTML please specify which revision is being used. |
| `--markdown-theme` | `string` | no | `bare` | This parameter overhauls your Markdown files styling based on several canned presets. |
| `--pdf-margin` | `string` | no | `value` | PDF Paper margins, separated by , and with units. We support the following unit values: px, in, cm, mm. Currently this parameter is only supported when converting from html. |
| `--pdf-print-background` | `boolean` | no | `true` | Print PDF background graphics. Currently this parameter is only supported when converting from html. |
| `--pdf-format` | `string` | no | `A0` | PDF paper format. Values are case-insensitive. Currently this parameter is only supported when converting from html. |
| `--pdf-display-header-footer` | `boolean` | no | `true` | Display PDF header and footer. Currently this parameter is only supported when converting from html. |
| `--pdf-header-template` | `string` | no | `value` | HTML template for the PDF print header. Should be valid HTML markup with following classes used to inject printing values into them: - date formatted print date - title document… |
| `--pdf-footer-template` | `string` | no | `value` | HTML template for the PDF print footer. Should use the same format as the pdf_header_template. Currently this parameter is only supported when converting from html, and requires… |

**Examples**

```bash
transloadit document convert --input input.pdf --format pdf --output output.pdf
```

#### `document optimize`

Reduce PDF file size

Runs `/document/optimize` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit document optimize --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/document/optimize`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--preset` | `string` | no | `screen` | The quality preset to use for optimization. Each preset provides a different balance between file size and quality: - screen - Lowest quality, smallest file size. Best for screen… |
| `--image-dpi` | `number` | no | `1` | Target DPI (dots per inch) for embedded images. When specified, this overrides the DPI setting from the preset. Higher DPI values result in better image quality but larger file… |
| `--compress-fonts` | `boolean` | no | `true` | Whether to compress embedded fonts. When enabled, fonts are compressed to reduce file size. |
| `--subset-fonts` | `boolean` | no | `true` | Whether to subset embedded fonts, keeping only the glyphs that are actually used in the document. |
| `--remove-metadata` | `boolean` | no | `true` | Whether to strip document metadata (title, author, keywords, etc.) from the PDF. This can provide a small reduction in file size and may be useful for privacy. |
| `--linearize` | `boolean` | no | `true` | Whether to linearize (optimize for Fast Web View) the output PDF. |
| `--compatibility` | `string` | no | `1.4` | The PDF version compatibility level. Lower versions have broader compatibility but fewer features. Higher versions support more advanced features but may not open in older PDF… |

**Examples**

```bash
transloadit document optimize --input input.pdf --output output.pdf
```

#### `document auto-rotate`

Auto-rotate documents to the correct orientation

Runs `/document/autorotate` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit document auto-rotate --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/document/autorotate`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Examples**

```bash
transloadit document auto-rotate --input input.pdf --output output.pdf
```

#### `document thumbs`

Extract thumbnail images from documents

Runs `/document/thumbs` on each input file and writes the results to `--output`.

**Usage**

```bash
npx transloadit document thumbs --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: directory
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/document/thumbs`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--page` | `number` | no | `1` | The PDF page that you want to convert to an image. By default the value is null which means that all pages will be converted into images. |
| `--page-range` | `string` | no | `value` | A page range to extract, in the format "start-end" (e.g., "1-20"). |
| `--format` | `string` | no | `jpg` | The format of the extracted image(s). If you specify the value "gif", then an animated gif cycling through all pages is created. Please check out this demo to learn more about… |
| `--delay` | `number` | no | `1` | If your output format is "gif" then this parameter sets the number of 100th seconds to pass before the next frame is shown in the animation. |
| `--width` | `number` | no | `1` | Width of the new image, in pixels. If not specified, will default to the width of the input image |
| `--height` | `number` | no | `1` | Height of the new image, in pixels. If not specified, will default to the height of the input image |
| `--resize-strategy` | `string` | no | `crop` | One of the available resize strategies. |
| `--background` | `string` | no | `value` | Either the hexadecimal code or name of the color used to fill the background (only used for the pad resize strategy). |
| `--alpha` | `string` | no | `Remove` | Change how the alpha channel of the resulting image should work. |
| `--density` | `string` | no | `value` | While in-memory quality and file format depth specifies the color resolution, the density of an image is the spatial (space) resolution of the image. |
| `--antialiasing` | `boolean` | no | `true` | Controls whether or not antialiasing is used to remove jagged edges from text or images in a document. |
| `--colorspace` | `string` | no | `CMY` | Sets the image colorspace. For details about the available values, see the ImageMagick documentation. Please note that if you were using "RGB", we recommend using "sRGB".… |
| `--trim-whitespace` | `boolean` | no | `true` | This determines if additional whitespace around the PDF should first be trimmed away before it is converted to an image. |
| `--pdf-use-cropbox` | `boolean` | no | `true` | Some PDF documents lie about their dimensions. For instance they'll say they are landscape, but when opened in decent Desktop readers, it's really in portrait mode. This can… |
| `--turbo` | `boolean` | no | `true` | Enables high-performance mode for faster document processing. |

**Examples**

```bash
transloadit document thumbs --input input.pdf --output output/
```

#### `audio waveform`

Generate waveform images from audio

Runs `/audio/waveform` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit audio waveform --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/audio/waveform`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--ffmpeg` | `json` | no | `value` | A parameter object to be passed to FFmpeg. If a preset is used, the options specified are merged on top of the ones from the preset. For available options, see the FFmpeg… |
| `--format` | `string` | no | `image` | The format of the result file. Can be "image" or "json". If "image" is supplied, a PNG image will be created, otherwise a JSON file. When style is "spectrogram", only "image" is… |
| `--width` | `number` | no | `1` | The width of the resulting image if the format "image" was selected. |
| `--height` | `number` | no | `1` | The height of the resulting image if the format "image" was selected. |
| `--antialiasing` | `auto` | no | `0` | Either a value of 0 or 1, or true/false, corresponding to if you want to enable antialiasing to achieve smoother edges in the waveform graph or not. |
| `--background-color` | `string` | no | `value` | The background color of the resulting image in the "rrggbbaa" format (red, green, blue, alpha), if the format "image" was selected. |
| `--center-color` | `string` | no | `value` | The color used in the center of the gradient. The format is "rrggbbaa" (red, green, blue, alpha). |
| `--outer-color` | `string` | no | `value` | The color used in the outer parts of the gradient. The format is "rrggbbaa" (red, green, blue, alpha). |
| `--style` | `string` | no | `v0` | Waveform style version. - "v0": Legacy waveform generation (default). - "v1": Advanced waveform generation with additional parameters. - "spectrogram": Spectrogram visualization… |
| `--split-channels` | `boolean` | no | `true` | Available when style is "v1". If set to true, outputs multi-channel waveform data or image files, one per channel. |
| `--zoom` | `number` | no | `1` | Available when style is "v1". Zoom level in samples per pixel. This parameter cannot be used together with pixels_per_second. |
| `--pixels-per-second` | `number` | no | `1` | Available when style is "v1". Zoom level in pixels per second. This parameter cannot be used together with zoom. |
| `--bits` | `number` | no | `8` | Available when style is "v1". Bit depth for waveform data. Can be 8 or 16. |
| `--start` | `number` | no | `1` | Available when style is "v1". Start time in seconds. |
| `--end` | `number` | no | `1` | Available when style is "v1". End time in seconds (0 means end of audio). |
| `--colors` | `string` | no | `audition` | Available when style is "v1". Color scheme to use. Can be "audition" or "audacity". |
| `--border-color` | `string` | no | `value` | Available when style is "v1". Border color in "rrggbbaa" format. |
| `--waveform-style` | `string` | no | `normal` | Available when style is "v1". Waveform style. Can be "normal" or "bars". |
| `--bar-width` | `number` | no | `1` | Available when style is "v1". Width of bars in pixels when waveform_style is "bars". |
| `--bar-gap` | `number` | no | `1` | Available when style is "v1". Gap between bars in pixels when waveform_style is "bars". |
| `--bar-style` | `string` | no | `square` | Available when style is "v1". Bar style when waveform_style is "bars". |
| `--axis-label-color` | `string` | no | `value` | Available when style is "v1". Color for axis labels in "rrggbbaa" format. |
| `--no-axis-labels` | `boolean` | no | `true` | Available when style is "v1". If set to true, renders waveform image without axis labels. |
| `--with-axis-labels` | `boolean` | no | `true` | Available when style is "v1". If set to true, renders waveform image with axis labels. |
| `--amplitude-scale` | `number` | no | `1` | Available when style is "v1". Amplitude scale factor. |
| `--compression` | `number` | no | `1` | Available when style is "v1". PNG compression level: 0 (none) to 9 (best), or -1 (default). Only applicable when format is "image". |
| `--color-map` | `string` | no | `viridis` | Available when style is "spectrogram". Color scheme for the spectrogram visualization. Defaults to "viridis". |
| `--frequency-scale` | `string` | no | `linear` | Available when style is "spectrogram". Frequency scale for the spectrogram. "linear" shows frequencies evenly spaced, "logarithmic" emphasizes lower frequencies. Defaults to… |
| `--frequency-min` | `number` | no | `1` | Available when style is "spectrogram". Minimum frequency in Hz to display. Defaults to 0. |
| `--frequency-max` | `number` | no | `1` | Available when style is "spectrogram". Maximum frequency in Hz to display. Defaults to half the sample rate (Nyquist frequency). |
| `--legend` | `boolean` | no | `true` | Available when style is "spectrogram". Whether to include a legend showing the frequency and time scales. Defaults to false. |
| `--gain` | `number` | no | `1` | Available when style is "spectrogram". Linear gain factor for spectrogram intensity. Defaults to 1. |
| `--orientation` | `string` | no | `vertical` | Available when style is "spectrogram". Orientation of the spectrogram. "horizontal" shows time on the x-axis (default), "vertical" shows time on the y-axis. |

**Examples**

```bash
transloadit audio waveform --input input.mp3 --output output.png
```

#### `speech transcribe`

Transcribe speech in audio or video files

Runs `/speech/transcribe` with a text-first default and writes the transcript to `--output`.

`--target-language`: Sets the spoken language hint for the `"replicate"` provider. Omit this parameter to detect the spoken language automatically. Set it to the full lowercase English language name, such as `"french"`, when the spoken language is known. Despite its name, this parameter does not translate speech. For the `"aws"` and `"gcp"` providers, use `--source-language` instead.

**Usage**

```bash
npx transloadit speech transcribe --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--watch`
- Backend: semantic alias `speech-transcribe`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--provider` | `string` | no | `replicate` | Provider to use for transcription. Defaults to replicate, or to aws with --speaker-labels. |
| `--format` | `string` | no | `text` | Output format. Defaults to text. |
| `--source-language` | `string` | no | `en-US` | Spoken language as a BCP-47 code, for providers that support explicit source languages. |
| `--target-language` | `string` | no | `french` | Sets the spoken language hint for the "replicate" provider. Omit this parameter to detect the spoken language automatically. Set it to the full lowercase English language name,… |
| `--speaker-labels` | `boolean` | no | — | Label who is speaking: one paragraph per speaker in text, voice spans in WebVTT. Uses aws or gcp. |
| `--max-speakers` | `number` | no | — | Maximum number of speakers to label, from 1 to 10. Requires --speaker-labels. |

**Examples**

```bash
# Transcribe an audio file to text
transloadit speech transcribe --input voice.opus --output voice.txt
# Generate subtitles
transloadit speech transcribe --input clip.mp4 --format webvtt --output captions.vtt
# Label who is speaking in an interview
transloadit speech transcribe --input interview.mp4 --speaker-labels --output interview.txt
```

#### `text speak`

Speak text

Runs `/text/speak` on each input file and writes the result to `--output`.

**Usage**

```bash
npx transloadit text speak [--input <path|dir|url|->] [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/text/speak`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--prompt` | `string` | no | `"A red bicycle in a studio"` | Which text to speak. You can also set this to null and supply an input text file. |
| `--provider` | `string` | no | `aws` | Chooses the best provider based on your request. Select a specific provider to override automatic selection. "auto" uses "aws" and never selects "elevenlabs". |
| `--credentials` | `string` | no | `value` | The name of a Template Credential of the AI Providers type that holds your own elevenlabs_api_key. Only the "elevenlabs" provider uses it. |
| `--target-language` | `string` | no | `en-US` | The written language of the document. This will also be the language of the spoken text. The language should be specified in the BCP-47 format, such as "en-GB", "de-DE" or… |
| `--voice` | `string` | no | `female-1` | The gender to be used for voice synthesis. Please consult the list of supported languages and voices. |
| `--ssml` | `boolean` | no | `true` | Supply Speech Synthesis Markup Language instead of raw text, in order to gain more control over how your text is voiced, including rests and pronounciations. |

**Examples**

```bash
transloadit text speak --input input.pdf --output output.mp3
```

#### `video thumbs`

Extract thumbnails from videos

Runs `/video/thumbs` on each input file and writes the results to `--output`.

**Usage**

```bash
npx transloadit video thumbs --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: directory
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/video/thumbs`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--ffmpeg` | `json` | no | `value` | A parameter object to be passed to FFmpeg. If a preset is used, the options specified are merged on top of the ones from the preset. For available options, see the FFmpeg… |
| `--count` | `number` | no | `1` | The number of thumbnails to be extracted. As some videos have incorrect durations, the actual number of thumbnails generated may be less in rare cases. The maximum number of… |
| `--offsets` | `auto` | no | `value` | An array of offsets representing seconds of the file duration, such as [ 2, 45, 120 ]. |
| `--format` | `string` | no | `jpg` | The format of the extracted thumbnail. Supported values are "jpg", "jpeg" and "png". Even if you specify the format to be "jpeg" the resulting thumbnails will have a "jpg" file… |
| `--width` | `number` | no | `1` | The width of the thumbnail, in pixels. Omit or use null for the original width of the video. |
| `--height` | `number` | no | `1` | The thumbnail height in pixels, capped like width. Omit or use null for the original height. |
| `--resize-strategy` | `string` | no | `crop` | One of the available resize strategies. |
| `--background` | `string` | no | `value` | The background color of the resulting thumbnails in the "rrggbbaa" format (red, green, blue, alpha) when used with the "pad" resize strategy. The default color is opaque black. |
| `--rotate` | `number` | no | `0` | Forces the video to be rotated by the specified degree integer. |
| `--input-codec` | `string` | no | `value` | Specifies the input codec to use when decoding the video. This is useful for videos with special codecs that require specific decoders. |
| `--smart` | `boolean` | no | `true` | When set to true, enables AI-powered smart thumbnail selection. |
| `--smart-max-candidates` | `number` | no | `1` | The maximum size of the candidate pool when smart is true. The Robot analyzes up to three candidates per requested thumbnail, capped by this value, but it will never analyze… |

**Examples**

```bash
transloadit video thumbs --input input.mp4 --output output/
```

#### `video encode-hls`

Run builtin/encode-hls-video@latest

Runs the `builtin/encode-hls-video@latest` template and writes the outputs to `--output`.

**Usage**

```bash
npx transloadit video encode-hls --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: directory
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `builtin/encode-hls-video@latest`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Examples**

```bash
transloadit video encode-hls --input input.mp4 --output output/
```

#### `image describe`

Describe images as labels or publishable text fields

Generates image labels through `/image/describe`, or structured altText/title/caption/description through `/ai/chat`, then writes the JSON result to `--output`.

**Usage**

```bash
npx transloadit image describe --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--watch`
- Backend: semantic alias `image-describe`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--fields` | `string[]` | no | — | Describe output fields to generate, for example labels or altText,title,caption,description |
| `--for` | `string` | no | — | Use a named output profile, currently: wordpress |
| `--model` | `string` | no | — | Model to use for generated text fields (default: anthropic/claude-sonnet-5) |

**Examples**

```bash
# Describe an image as labels
transloadit image describe --input hero.jpg --output labels.json
# Generate WordPress-ready fields
transloadit image describe --input hero.jpg --for wordpress --output fields.json
# Request a custom field set
transloadit image describe --input hero.jpg --fields altText,title,caption --output fields.json
```

#### `markdown pdf`

Render Markdown files as PDFs

Runs `/document/convert` with `format: pdf`, letting the backend render Markdown and preserve features such as internal heading links in the generated PDF.

**Usage**

```bash
npx transloadit markdown pdf --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--watch`
- Backend: semantic alias `markdown-pdf`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--markdown-format` | `string` | no | — | Markdown variant to parse, either commonmark or gfm |
| `--markdown-theme` | `string` | no | — | Markdown theme to render, either github or bare |

**Examples**

```bash
# Render a Markdown file as a PDF file
transloadit markdown pdf --input README.md --output README.pdf
# Print a temporary result URL without downloading locally
transloadit markdown pdf --input README.md --print-urls
```

#### `markdown docx`

Render Markdown files as DOCX documents

Runs `/document/convert` with `format: docx`, letting the backend render Markdown and convert it into a Word document.

**Usage**

```bash
npx transloadit markdown docx --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: per-file; supports `--watch`
- Backend: semantic alias `markdown-docx`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--markdown-format` | `string` | no | — | Markdown variant to parse, either commonmark or gfm |
| `--markdown-theme` | `string` | no | — | Markdown theme to render, either github or bare |

**Examples**

```bash
# Render a Markdown file as a DOCX file
transloadit markdown docx --input README.md --output README.docx
# Print a temporary result URL without downloading locally
transloadit markdown docx --input README.md --print-urls
```

#### `file compress`

Compress files

Runs `/file/compress` for the provided inputs and writes the result to `--output`.

**Usage**

```bash
npx transloadit file compress --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: file
- Execution: single assembly
- Backend: `/file/compress`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--format` | `string` | no | `zip` | The format of the archive to be created. Supported values are "tar" and "zip". Note that "tar" without setting gzip to true results in an archive that's not compressed in any way. |
| `--gzip` | `boolean` | no | `true` | Determines if the result archive should also be gzipped. Gzip compression is only applied if you use the "tar" format. |
| `--password` | `string` | no | `value` | This allows you to encrypt all archive contents with a password and thereby protect it against unauthorized use. |
| `--compression-level` | `number` | no | `1` | Determines how fiercely to try to compress the archive. -0 is compressionless, which is suitable for media that is already compressed. -1 is fastest with lowest compression. -9… |
| `--file-layout` | `string` | no | `advanced` | Determines if the result archive should contain all files in one directory (value for this is "simple") or in subfolders according to the explanation below (value for this is… |
| `--archive-name` | `string` | no | `value` | The name of the archive file to be created (without the file extension). |
| `--path` | `string` | no | `value` | The path at which each file is to be placed inside the archive. |

**Examples**

```bash
transloadit file compress --input input.file --output output.file
```

#### `file decompress`

Decompress archives

Runs `/file/decompress` on each input file and writes the results to `--output`.

**Usage**

```bash
npx transloadit file decompress --input <path|dir|url|-> [options]
```

**Quick facts**

- Input: file, dir, URL, base64
- Output: directory
- Execution: per-file; supports `--single-assembly` and `--watch`
- Backend: `/file/decompress`

**Shared flags**

- Uses the shared file input and output flags listed above.
- Also supports the shared base processing flags, watch flags, bundling flags listed above.

**Command options**

| Flag | Type | Required | Example | Description |
| --- | --- | --- | --- | --- |
| `--password` | `string` | no | `value` | The password to use for decrypting password-protected archives. |
| `--turbo` | `boolean` | no | `true` | Enables Turbo Mode for /file/decompress. This setting defaults to true. Set it to false to disable Turbo Mode. When enabled, extracted files are emitted as soon as they are… |

**Examples**

```bash
transloadit file decompress --input input.file --output output/
```

<!-- GENERATED_INTENT_DOCS:END -->

For full control, create Assemblies directly using Assembly Instructions (steps) or Templates:

```bash
# Process a file using a steps file
npx transloadit assemblies create --steps steps.json --input image.jpg --output result.jpg

# Download results from import-only or prompt-only Steps (no local upload)
npx transloadit assemblies create --steps steps.json --output out/

# Process using a Template
npx transloadit assemblies create --template YOUR_TEMPLATE_ID --input image.jpg --output result.jpg

# Process with custom fields
npx transloadit assemblies create --template YOUR_TEMPLATE_ID --field size=100 --input image.jpg --output thumb.jpg

# Save every result from a Template, creating the output directory
npx transloadit assemblies create --template builtin/caption-video@0.0.2 --field style=social --field vocabulary=Transloadit --input video.mp4 --output out/

# Process a directory of files
npx transloadit assemblies create --template YOUR_TEMPLATE_ID --input images/ --output thumbs/

# Process recursively with file watching
npx transloadit assemblies create --template YOUR_TEMPLATE_ID --input images/ --output thumbs/ --recursive --watch

# Process multiple files in a single assembly
npx transloadit assemblies create --template YOUR_TEMPLATE_ID --input file1.jpg --input file2.jpg --output results/ --single-assembly

# Limit concurrent processing (default: 5)
npx transloadit assemblies create --template YOUR_TEMPLATE_ID --input images/ --output thumbs/ --concurrency 2
```

### Managing Assemblies

```bash
# List recent assemblies
npx transloadit assemblies list

# List assemblies with filters
npx transloadit assemblies list --after 2024-01-01 --before 2024-12-31

# Get assembly status
npx transloadit assemblies get ASSEMBLY_ID

# Cancel an assembly
npx transloadit assemblies delete ASSEMBLY_ID

# Replay an assembly (re-run with original instructions)
npx transloadit assemblies replay ASSEMBLY_ID

# Replay with different steps
npx transloadit assemblies replay --steps new-steps.json ASSEMBLY_ID

# Replay using latest template version
npx transloadit assemblies replay --reparse-template ASSEMBLY_ID
```

### Linting Assembly Instructions

Lint Assembly Instructions locally using the same linter as the API.

```bash
# From a JSON file (full instructions or steps-only)
npx transloadit assemblies lint --steps steps.json

# From stdin
cat steps.json | npx transloadit assemblies lint

# Merge template content before linting
npx transloadit assemblies lint --template TEMPLATE_ID --steps steps.json

# Treat warnings as fatal; apply fixes (overwrites files / stdout for stdin)
npx transloadit assemblies lint --fatal warning --fix --steps steps.json
```

When both `--template` and steps input are provided, Transloadit merges the template content with
the provided steps before linting, matching the API's runtime behavior. If the template sets
`allow_steps_override=false`, providing steps will fail with `TEMPLATE_DENIES_STEPS_OVERRIDE`.

### File Library Portals

A Portal is a branded page that shares File Library folders or files with guests outside your
Workspace. These commands need an Auth Key with the `dam_portals:read` scope for reads, or
`dam_portals:write` for changes.

```bash
# Share a folder; guests always see its current files
npx transloadit portals create --title "Spring campaign" --folder campaigns/spring

# Or share a selection of files behind a password read from stdin
printf %s "$PORTAL_PASSWORD" | npx transloadit portals create --title "Brief" --file briefs/q1.pdf --password-stdin

# List, inspect and change Portals
npx transloadit portals list
npx transloadit portals get PORTAL_ID
npx transloadit portals add-files PORTAL_ID briefs/q2.pdf briefs/q3.pdf

# Publish a password-protected Portal
npx transloadit portals update PORTAL_ID --state published

# Publishing without a password lets anyone with the URL open it, so it needs explicit consent
npx transloadit portals update PORTAL_ID --state published --allow-passwordless

# Guest links open the Portal without its password; the URL is printed once
npx transloadit portals links create PORTAL_ID --download --expires-at 2027-01-31T23:59:59Z
npx transloadit portals links list PORTAL_ID
npx transloadit portals links revoke PORTAL_ID LINK_ID

npx transloadit portals delete PORTAL_ID
```

A new Portal is a draft that guests cannot open. Treat guest link URLs like passwords: anyone who
has one can open the Portal with that link’s permissions until it expires or is revoked. Pass
`--revision` from `portals get` to `update`, `add-files` or `delete` to refuse the change when
someone else changed the Portal meanwhile.

## SDK Helpers

### prepareInputFiles

`prepareInputFiles()` converts mixed file inputs into `files`, `uploads`, and optional
`/http/import` steps so you can pass them directly into `createAssembly()` or
`resumeAssemblyUploads()`.

```ts
import { prepareInputFiles } from '@transloadit/node'

const prepared = await prepareInputFiles({
  inputFiles: [
    { kind: 'path', field: 'video', path: '/tmp/video.mp4' },
    { kind: 'base64', field: 'logo', filename: 'logo.png', base64: '...' },
    { kind: 'url', field: 'remote', url: 'https://example.com/file.jpg' },
  ],
  params: {
    steps: {
      ':original': { robot: '/upload/handle' },
      encode: { robot: '/video/encode', use: ':original' },
    },
  },
  base64Strategy: 'tempfile',
  urlStrategy: 'import-if-present',
  maxBase64Bytes: 512_000,
  allowPrivateUrls: true,
})

await client.createAssembly({
  params: prepared.params,
  files: prepared.files,
  uploads: prepared.uploads,
})
```

Options:

- `inputFiles` – Array of `{ kind, field, ... }` entries for `path`, `base64`, or `url` inputs.
- `params` – Assembly instructions; steps will be extended when URL imports are injected.
- `fields` – Extra form fields to merge into `params.fields`.
- `base64Strategy` – `'buffer'` (default) or `'tempfile'` for base64 inputs.
- `urlStrategy` – `'import'`, `'download'`, or `'import-if-present'` (default `'import'`).
- `maxBase64Bytes` – Optional size cap (decoded bytes). Overages throw before decoding.
- `allowPrivateUrls` – Allow downloading private/loopback URLs when using `urlStrategy: 'download'`
  (default `true`). Hosted deployments should disable this.
- `tempDir` – Optional temp directory base when `base64Strategy: 'tempfile'`.

### Managing Templates

```bash
# List all templates
npx transloadit templates list

# Get template content
npx transloadit templates get TEMPLATE_ID

# Create a template from a JSON file
npx transloadit templates create my-template template.json

# Modify a template
npx transloadit templates modify TEMPLATE_ID template.json

# Rename a template
npx transloadit templates modify TEMPLATE_ID --name new-name

# Delete a template
npx transloadit templates delete TEMPLATE_ID

# Sync local template files with Transloadit (bidirectional)
npx transloadit templates sync templates/*.json
npx transloadit templates sync --recursive templates/
```

### Billing

```bash
# Get bill for a month
npx transloadit bills get 2024-01

# Get detailed bill as JSON
npx transloadit bills get 2024-01 --json
```

### Assembly Notifications

```bash
# Replay a notification
npx transloadit assembly-notifications replay ASSEMBLY_ID

# Replay to a different URL
npx transloadit assembly-notifications replay --notify-url https://example.com/hook ASSEMBLY_ID
```

### Signature Generation

```bash
# Generate a signature for assembly params
echo '{"steps":{}}' | npx transloadit auth signature

# Generate with specific algorithm
echo '{"steps":{}}' | npx transloadit auth signature --algorithm sha256

# Generate a signed Smart CDN URL
echo '{"workspace":"my-workspace","template":"my-template","input":"image.jpg"}' | npx transloadit auth smart-cdn
```

### CLI Options

All commands support these common options:

- `--json, -j` - Output results as JSON (useful for scripting)
- `--log-level, -l` - Set log verbosity level by name or number (default: notice)
- `--endpoint` - Custom API endpoint URL (or set `TRANSLOADIT_ENDPOINT` env var)
- `--help, -h` - Show help for a command

The `assemblies create` command additionally supports:

- `--output, -o` - Write to a file or directory, or use `-` for stdout. A trailing `/` or `\`
  marks a directory and creates it recursively when needed. Existing directories accept all results.
  A missing path without a trailing separator stays a single-file output; if the Template returns
  multiple results, use `-o <dir>/`. Stdout accepts a single result.
  Without uploads (for example, `/vimeo/import`, `/http/import`, or prompt-only `/image/generate`
  Steps), results are saved as `<dir>/<step>/<result name>`, with no input folder, including with
  `--single-assembly`.
  Downloaded filenames come from the Assembly results, including their extensions. Ordinary
  downloads retain the existing input-relative directories and `<input>/<step>/…` layout for
  multiple results. Directory inputs retain subfolders relative to that directory. Existing
  time-based checks skip inputs with newer outputs; use `--reprocess-stale` to process them again.
  HLS results retain the directories in `meta.relative_path`, so playlists can find their
  renditions and segments. Multiple HLS bundles in one Step get separate source folders. On
  collisions, a linked bundle moves together to a new folder, preserving playlist references.
  Watch updates refresh their existing result files.
- `--input, -i` - Provide a local upload or a public HTTP(S) URL, or use `-i -` to read stdin explicitly.
  URLs are downloaded to temporary files for upload and cleaned up after processing; `--watch`
  requires local inputs. When `--steps` is used without `-i`, stdin is read only when it is a pipe
  or a redirected file. Other non-TTY stdin (such as an agent shell or `/dev/null`) runs the Assembly
  without uploads. With `--template`, stdin always requires `-i -`.
- `--single-assembly` - Pass all input files to a single assembly instead of one assembly per file
- `--url-download-timeout` - Limit each URL input download to this many milliseconds (default:
  `300000`, or five minutes). DNS checks and redirects share the same deadline.

#### Log Levels

The CLI uses [syslog severity levels](https://en.wikipedia.org/wiki/Syslog#Severity_level). Lower = more severe, higher = more verbose:

| Level    | Value | Description                           |
| -------- | ----- | ------------------------------------- |
| `err`    | 3     | Error conditions                      |
| `warn`   | 4     | Warning conditions                    |
| `notice` | 5     | Normal but significant **(default)**  |
| `info`   | 6     | Informational messages                |
| `debug`  | 7     | Debug-level messages                  |
| `trace`  | 8     | Most verbose/detailed                 |

You can use either the level name or its numeric value:

```bash
# Show only errors and warnings
npx transloadit assemblies list -l warn
npx transloadit assemblies list -l 4

# Show debug output
npx transloadit assemblies list -l debug
npx transloadit assemblies list -l 7
```

## SDK Usage

### Migrating Assembly and Robot schema consumers

The updated Assembly schemas accept historical responses with null URLs and identity fields,
reserved uploads, and numeric metadata. These are breaking TypeScript changes for consumers of
`@transloadit/node`, `transloadit`, `@transloadit/types`, and `@transloadit/zod` (both Zod versions).

- Check Assembly URLs, account/instance identifiers, and `bytes_usage` for null or undefined before
  using them. Some upload names can also be null, and historical upload fields can be absent.
- Distinguish reserved uploads with `upload.id !== undefined` before treating an entry as a
  completed upload. A reservation can contain only `original_id`.
- Narrow metadata before string operations: fields such as `album`, `artist`, and `create_date`
  can be numbers; `creator` can also contain string arrays, and `keywords` can contain booleans
  in arrays. Validate individual `user_meta` values before accessing their properties.
- Check `typeof assembly.reason === 'string'` before string operations on Assembly errors.
  Stored reasons can also be null, numbers, booleans, arrays, or objects. Ignored errors can omit
  `phase`, `message`, and `error`, and their `step` can be null.

`ApiError.reason` remains `string | undefined`; existing string consumers need no migration.
Use the additive `ApiError.rawReason` property when you need the original structured diagnostic.

Robot metadata no longer exposes `bytescount`, `discount_factor`, `discount_pct`, `minimum_charge`,
`minimum_charge_usd`, `minimum_charge_usd_note`, `output_factor`, or `slot_count`. Remove code that
depends on these billing estimates. Existing camelCase metadata fields, where present, are not
equivalent replacements for the removed pricing values. Validate `example_code` before accessing
its properties because its type is now `unknown`.

Update Robot category filters from `image-manipulation` to `image-processing`, including calls to
`listRobots()` and the MCP `transloadit_list_robots` tool.

For `/ai/chat`, use whole-value model interpolation such as `${fields.model}`, with the variable
containing the complete provider/model value. Partial expressions such as `openai/${fields.model}`
are now rejected, matching the API. `vendorModelSchema` is a finite enum rather than a refined
string, so consumers inspecting Zod schema classes or validation issues must handle native enum
validation. The exported `MODEL_CAPABILITIES` registry is read-only and frozen at the top level;
do not mutate its entries.

### Mixed-media originals

`storeAsset()` stores one original of any media type without a conversion step:

```ts
const asset = await client.storeAsset('./beach-waves.mp4', {
  path: 'website/blog-previews/beach-waves.mp4',
})
await saveAsset(asset)
```

It verifies the returned size and MD5 against the local file; dimensions are optional. Existing
paths fail unless `overwrite: true` is deliberate. If stored bytes differ, the call rejects with
the completed receipt and Assembly ID in the error's `cause`; `onReceipt` also receives them.
That is a completed write, not a reason to retry. `getStoredAssetReceipt({ assemblyId, expected:
{ path, size, md5hash } })` recovers a receipt without uploading and verifies the same byte facts.
Neither method publishes files or edits a local catalog.

The existing CLI accepts shell-expanded local files of different types:

```console
transloadit storage store ./photo.jpg ./clip.mp4 ./guide.pdf website/blog-previews/
```

Both use `transloadit.images.json` (or `--receipts`): dimensioned receipts with an `image/*` MIME
type go into `images`; other media and unknown MIME types go into `files`. Viewer uses only
`images`. Existing catalogs remain readable; sync reclassifies matching entries from current metadata.
Each successful upload is checkpointed;
rerunning skips paths whose saved receipt matches the local bytes. Changed bytes require a new
name or deliberate `--overwrite`; `--hashed` chooses content-addressed names instead. Sync
recovers mixed prefixes atomically and preserves unmatched entries; use this CLI version or
newer for mixed prefixes. A receipt mismatch stops the batch but preserves the actual write.

Replay skips compare local bytes with the saved receipt, not current server existence or access.
Use `storage receipts sync` to refresh a stale catalog after server-side moves or replacements.
Legacy entries without byte hashes or a verified API origin need recovery before replay; the CLI
does not guess. Sync cannot generate a missing checksum: if none is available, choose a fresh name
or deliberately use `--overwrite` (never with `--hashed`). Images without dimensions remain
recoverable in `files`, but are not Viewer sources.
`--placeholder blur` explicitly requests server metadata extraction for every input in that command;
use a separate image-only batch when other files do not need it. Successful extraction adds metadata
usage of 20% of the input bytes.

If the workspace transforms uploads (for example, adding a watermark), replacing or renaming a file
does not bypass that policy. Use an original-preserving plan or the SDK `storeImage()` API when you
deliberately accept transformed image bytes; its completed receipt describes the stored image.

For a **deliberately published** directory, Utils builds original or preview links from the receipt:

```ts
import { getPublicStoredAssetUrl } from '@transloadit/utils'

const playbackUrl = getPublicStoredAssetUrl(asset)
const downloadUrl = getPublicStoredAssetUrl(asset, { download: true })
const posterUrl = getPublicStoredAssetUrl(asset, { preview: { width: 960, preset: 'frame' } })
```

This helper does not publish or check current access. Public downloads use the stored filename;
previews offer `auto`, `frame` or `icon`, not animated clips or arbitrary transforms. HTML/XML/SVG
originals download rather than execute inline; image/video/audio remain inline-capable. These
URLs require API2's `public-serve@0.0.3` / `public-preview@0.0.4` deployment before adoption.
Do not put private receipts or placeholder pixels in public catalogs. Unpublishing cannot recall
bytes already cached by a browser or CDN. Keep source originals and license/attribution records.

<a name="store-an-image"></a>

### Image receipts

`storeImage()` uploads one local image and returns a verified receipt ready for `Image`.
Install `@transloadit/node` as a runtime dependency for server uploads; a dev dependency is enough
when you only use its CLI. Use an Assembly-enabled application key in your server environment,
not a signing-only image-delivery key or the disposable login key that `auth logout` revokes.
New combined Smart CDN/Assembly keys use SHA-256, as selected below; use your configured algorithm
for an existing key.

In an authenticated server handler, `user` is your verified session user and `saveImage` is your
application's database helper, not an SDK function:

```ts
import { randomUUID } from 'node:crypto'
import { Transloadit } from '@transloadit/node'

const { TRANSLOADIT_KEY: authKey, TRANSLOADIT_SECRET: authSecret } = process.env
if (!authKey || !authSecret) {
  throw new Error('Set TRANSLOADIT_KEY and TRANSLOADIT_SECRET on the server')
}
const client = new Transloadit({
  authKey,
  authSecret,
  signatureAlgorithm: 'sha256',
})
const receipt = await client.storeImage('./hero.jpg', {
  path: `uploads/${randomUUID()}/hero.jpg`,
})
await saveImage({ ...receipt, ownerId: user.id })
```

Choose the destination on the server and save the complete receipt with its owner ID. An occupied
path is refused unless you explicitly pass `overwrite: true`. This helper does not publish a
directory or update the CLI's catalog. Pass the saved receipt as `src` in an authorized application;
see [user uploads, private access and trusted receipt recovery with `getStoredImageReceipt()`](https://github.com/transloadit/node-sdk/blob/main/packages/img/docs/reference.md#images-uploaded-by-your-users)
for the Uppy/notification flow and recovery without another upload.

For an optional blur preview, pass `placeholder: 'blur'` to `storeImage()`. The original upload
Step requests `output_meta: { thumbhash: true }`; the SDK does not install or run a native image
decoder. The receipt includes `thumbhash` and `has_alpha` when extraction succeeds, and native
get/list, Assembly recovery and batch results preserve them. Metadata usage is 20% of the file's
bytes only when a hash is produced. Large or unsupported images can omit it without failing storage.
Treat a hash as image data: authorize it with the original, and keep private receipts private.
See [blur rendering and recovery](https://github.com/transloadit/node-sdk/blob/main/packages/img/docs/reference.md#responsive)
for alpha handling and existing images without placeholders.

### Read and reuse stored assets

Save the complete stored result from `results[producingStep][i]` after `ASSEMBLY_COMPLETED`, including
its Workspace and returned path. Collision handling can rename the requested destination.
`storeImage()` returns this canonical record plus verified image metadata; `storeAsset()` supports
the same `StoredAsset` contract without requiring image dimensions.

```ts
const page = await client.listStoredAssets({ prefix: 'uploads/', limit: 100 })
// Continue with { prefix: 'uploads/', cursor: page.next_cursor } while next_cursor is not null.
const current = await client.getStoredAsset(receipt.asset_id)
const pinned = await client.getStoredAsset(receipt.asset_id, { version_id: receipt.version_id })
```

These signed, bounded metadata reads require `dam:read` or `dam:write`, use the key's Workspace,
and return checksums and dimensions when available. No S3 credentials or per-file HEADs are needed.

For a multi-file or mixed-media Assembly, fetch its retained results on your server:

```ts
// Load this upload from your database after checking the current user's access.
const outputs = await client.getStoredAssemblyResults({
  assemblyId: upload.assemblyId,
  workspace: upload.workspace,
})
for (const output of outputs) {
  // Use a unique database key (assembly_id, step, result_id) so notification retries are harmless.
  await registerMedia({ ...output, ownerId: upload.ownerId })
}
```

Each output contains `asset` (the canonical record), `assembly_id`, `step`, `result_id`, and
`original_id` when the producing result supplies it. One input can produce an image, video and
poster; combined inputs can have an array of original IDs. Do not correlate by filename or array
position. Ordinary temporary results are omitted; malformed or cross-Workspace Storage records
fail the whole read. Failed/incomplete Assemblies are not reported as successful batches, even
if some writes already happened. This helper verifies authoritative metadata, **not application
ownership**: never use an unchecked browser/notification Assembly ID in place of `upload`.

Rename/move with the native API to keep saved asset/version references working:

```ts
const renamed = await client.moveStoredAsset(receipt.asset_id, { filename: 'ceremony.jpg' })
// Supply destination_folder_id to change folders; null selects the Workspace root.
const deletion = await client.deleteStoredAsset(renamed.asset_id)
```

Mutations need `dam:write`. `moveStoredAsset()` returns the canonical record from the transaction
(checksums may be omitted), with the same identity and version. It never implements a move as
S3 copy/delete. A native folder move also keeps its descendants' identities.

### Original media, playback and downloads

`getStoredAssetUrl()` signs **exact original bytes**, not an image preview or a video transcode.
It accepts the canonical record for any media type, without requiring image dimensions:

```ts
// In a server route, authenticate and load this exact saved reference from your own database.
const media = await loadMediaAuthorizedForUser(user, mediaId)
const url = client.getStoredAssetUrl(media.asset, { download: true })
return new Response(null, {
  status: 307,
  headers: { Location: url, 'Cache-Control': 'private, no-store', Vary: 'Cookie' },
})
```

`download: true` uses the receipt's filename; a string overrides it safely. Omit `download` for
inline playback. The attachment header comes from the CDN response, including for cross-origin
links: no `fetch().blob()`, application byte proxy or whole-video memory allocation is needed.
Range requests support seeking when the original format/codecs work in that browser; generate
and store a separate compatible playback rendition when they do not. Use Viewer for previews.

These URLs use signed `builtin/storage-serve@0.0.3` (deploy the matching API2 version first).
The signing key needs `smart_cdn:sign` or the Workspace's legacy Smart CDN-enabled key permission.
`lifetimeMs` defaults to a maximum of five minutes (allowed: one second to 48 hours). Signing
rotates at most once a minute and never more slowly than half the lifetime, so a new URL retains
at least half its requested lifetime. Bunny includes the full query in its cache key: each
rotation starts a separate cache entry. An issued URL remains usable until expiry even if the
application session is revoked. Reauthorize every redirect; do not cache private redirects in
a shared cache. A download filename changes the signed URL/cache key but never the selected bytes.

For a later Assembly, choose exactly one `/transloadit/import` selector:

- `{ robot: '/transloadit/import', path: receipt.path }` reads the current bytes at that location.
- `{ robot: '/transloadit/import', asset_id: receipt.asset_id }` follows the logical asset after moves.
- `{ robot: '/transloadit/import', asset_id: receipt.asset_id, version_id: receipt.version_id }`
  selects the exact retained bytes. It never falls back to the current version.

Authenticate for the saved Workspace. Deleting the asset or removing that retained version makes
the reference unavailable; an ID is neither a backup nor authorization. Use the actual stored IDs,
not a filename or digest, and keep application ownership associated with the stable asset ID.

### Process an image

The following code will upload an image and resize it to a thumbnail. New Console-created combined
Smart CDN/Assembly keys use SHA-256, so this example selects it explicitly; the SDK's legacy default
remains SHA-384 for existing keys.

```javascript
import { Transloadit } from '@transloadit/node'

const transloadit = new Transloadit({
  authKey: 'YOUR_TRANSLOADIT_KEY',
  authSecret: 'YOUR_TRANSLOADIT_SECRET',
  signatureAlgorithm: 'sha256',
})

try {
  const options = {
    files: {
      file1: '/PATH/TO/FILE.jpg',
    },
    params: {
      steps: {
        // You can have many Steps. In this case we will just resize any inputs (:original)
        resize: {
          use: ':original',
          robot: '/image/resize',
          result: true,
          width: 75,
          height: 75,
        },
      },
      // OR if you already created a template, you can use it instead of "steps":
      // template_id: 'YOUR_TEMPLATE_ID',
    },
    waitForCompletion: true, // Wait for the Assembly (job) to finish executing before returning
  }

  const status = await transloadit.createAssembly(options)

  if (status.results.resize) {
    console.log('✅ Success - Your resized image:', status.results.resize[0].ssl_url)
  } else {
    console.log("❌ The Assembly didn't produce any output. Make sure you used a valid image file")
  }
} catch (err) {
  console.error('❌ Unable to process Assembly.', err)
  if (err instanceof ApiError && err.assemblyId) {
    console.error(`💡 More info: https://transloadit.com/assemblies/${err.assemblyId}`)
  }
}
```

You can find [details about your executed Assemblies here](https://transloadit.com/assemblies).

### Resuming interrupted uploads

If an upload was interrupted, you can resume it by providing the original `assemblyUrl` and the
same input mapping. Resume relies on matching `fieldname`, `filename`, and `size`, so keep input
names stable and pass the same files. Only path-based inputs resume; Buffer/string/stream uploads
start a new tus upload automatically.

The `assemblyUrl` must point to an Assembly at the Transloadit API (`api2.transloadit.com` or one of
its `api2-<name>` instances) or at the `endpoint` you configured. Other URLs are refused before any
request is sent.

You can pass the same upload and progress options as `createAssembly` (such as `chunkSize`,
`uploadConcurrency`, `uploadBehavior`, `waitForCompletion`, `timeout`, `onUploadProgress`, and
`onAssemblyProgress`).
When `waitForCompletion` is `true`, the SDK will poll and resolve once the Assembly is finished.

```javascript
const status = await transloadit.resumeAssemblyUploads({
  assemblyUrl: 'https://api2.transloadit.com/assemblies/ASSEMBLY_ID',
  files: {
    file1: '/PATH/TO/FILE.jpg',
    file2: '/PATH/TO/FILE2.jpg',
  },
  uploadConcurrency: 2,
})
```

## Examples

- [Upload and resize image](https://github.com/transloadit/node-sdk/blob/main/examples/resize_an_image.ts)
- [Upload image and convert to WebP](https://github.com/transloadit/node-sdk/blob/main/examples/convert_to_webp.ts)
- [Rasterize SVG to PNG](https://github.com/transloadit/node-sdk/blob/main/examples/rasterize_svg_to_png.ts)
- [Crop a face out of an image and download the result](https://github.com/transloadit/node-sdk/blob/main/examples/face_detect_download.ts)
- [Retry example](https://github.com/transloadit/node-sdk/blob/main/examples/retry.ts)
- [Calculate total costs (GB usage)](https://github.com/transloadit/node-sdk/blob/main/examples/fetch_costs_of_all_assemblies_in_timeframe.ts)
- [Templates CRUD](https://github.com/transloadit/node-sdk/blob/main/examples/template_api.ts)
- [Template Credentials CRUD](https://github.com/transloadit/node-sdk/blob/main/examples/credentials.ts)

For more fully working examples take a look at [`examples/`](https://github.com/transloadit/node-sdk/blob/main/examples/).

For more example use cases and information about the available robots and their parameters, check out the [Transloadit website](https://transloadit.com/).

## API

These are the public methods on the `Transloadit` object and their descriptions. The methods are based on the [Transloadit API](https://transloadit.com/docs/api/).

Table of contents:

- [Main](#main)
- [Assemblies](#assemblies)
- [Assembly notifications](#assembly-notifications)
- [Templates](#templates)
- [Template Credentials](#template-credentials)
- [Errors](#errors)
- [Rate limiting & auto retry](#rate-limiting--auto-retry)

### Main

#### constructor(options)

Returns a new instance of the client.

```typescript
const transloadit = new Transloadit({
  authKey: 'YOUR_TRANSLOADIT_KEY',
  authSecret: 'YOUR_TRANSLOADIT_SECRET',
  signatureAlgorithm: 'sha256',
})
```

Select SHA-256 for new Console-created combined Smart CDN/Assembly keys; omitting it retains
the SHA-384 default for existing keys and can produce `INVALID_SIGNATURE` with a combined key.

The `options` object can contain the following keys:

- `authKey` **(required)** - see [requirements](#requirements)
- `authSecret` **(required)** - see [requirements](#requirements)
- `signatureAlgorithm` (default `'sha384'`) - API signing algorithm configured on this Auth Key.
  Use `'sha256'` for combined Smart CDN-enabled keys. Browser CLI login saves and applies this
  setting automatically; explicit `calcSignature(params, algorithm)` calls still override it.
- `endpoint` (default `'https://api2.transloadit.com'`)
- `maxRetries` (default `5`) - see [Rate limiting & auto retry](#rate-limiting--auto-retry)
- `gotRetry` (default `0`) - see [Rate limiting & auto retry](#rate-limiting--auto-retry)
- `followRedirects` (default `true`) - follow HTTP redirects from API requests on the same host.
  Redirects to another host or port, or from HTTPS to HTTP, are never followed, and neither are
  redirects that would send a form again; all of them are errors. Set to `false` when serving untrusted callers; the original JSON object is
  returned without visiting the redirect target, and redirects without a JSON object are rejected.
  This option does not affect file downloads or tus uploads.
- `timeout` (default `60000`: 1 minute) - the timeout (in milliseconds) for all requests (except `createAssembly`)
- `validateResponses` (default `false`)

### Assemblies

#### async createAssembly(options)

Creates a new Assembly on Transloadit and optionally upload the specified `files` and `uploads`.

You can provide the following keys inside the `options` object:

- `params` **(required)** - An object containing keys defining the Assembly's behavior with the following keys: (See also [API doc](https://transloadit.com/docs/api/assemblies-post/) and [examples](#examples))
  - `steps` - Assembly instructions - See [Transloadit docs](https://transloadit.com/docs/topics/assembly-instructions/) and [demos](https://transloadit.com/demos/) for inspiration.
  - `template_id` - The ID of the Template that contains your Assembly Instructions. **One of either `steps` or `template_id` is required.** If you specify both, then [any Steps will overrule the template](https://transloadit.com/docs/topics/templates/#overruling-templates-at-runtime).
  - `fields` - An object of form fields to add to the request, to make use of in the Assembly instructions via [Assembly variables](https://transloadit.com/docs#assembly-variables).
  - `notify_url` - Transloadit can send a Pingback to your server when the Assembly is completed. We'll send the Assembly Status in JSON encoded string inside a transloadit field in a multipart POST request to the URL supplied here.
- `files` - An object (key-value pairs) containing one or more file paths to upload and use in your Assembly. The _key_ is the _field name_ and the _value_ is the path to the file to be uploaded. The _field name_ and the file's name may be used in the ([Assembly instructions](https://transloadit.com/docs/topics/assembly-instructions/)) (`params`.`steps`) to refer to the particular file. See example below.
  - `'fieldName': '/path/to/file'`
  - more files...
- `uploads` - An object (key-value pairs) containing one or more files to upload and use in your Assembly. The _key_ is the _file name_ and the _value_ is the _content_ of the file to be uploaded. _Value_ can be one of many types:
  - `'fieldName': (Readable | Buffer | TypedArray | ArrayBuffer | string | Iterable<Buffer | string> | AsyncIterable<Buffer | string> | Promise)`.
  - more uploads...
- `waitForCompletion` - A boolean (default is `false`) to indicate whether you want to wait for the Assembly to finish with all encoding results present before the promise is fulfilled. If `waitForCompletion` is `true`, this SDK will poll for status updates and fulfill the promise when all encoding work is done.
- `timeout` - Number of milliseconds to wait before aborting (default `86400000`: 24 hours).
- `onUploadProgress` - An optional function that will be periodically called with the file upload progress, which is an with an object containing:
  - `uploadedBytes` - Number of bytes uploaded so far.
  - `totalBytes` - Total number of bytes to upload or `undefined` if unknown (Streams).
- `onAssemblyProgress` - Once the Assembly has started processing this will be periodically called with the _Assembly Execution Status_ (result of `getAssembly`) **only if `waitForCompletion` is `true`**.
- `chunkSize` - (for uploads) a number indicating the maximum size of a tus `PATCH` request body in bytes. Default to `Infinity` for file uploads and 50MB for streams of unknown length. See [tus-js-client](https://github.com/tus/tus-js-client/blob/master/docs/api.md#chunksize).
- `uploadConcurrency` - Maximum number of concurrent tus file uploads to occur at any given time (default 10.)
- `uploadBehavior` - Controls how uploads are handled:
  - `await` (default) waits for all uploads to finish.
  - `background` starts uploads and returns once upload URLs are created.
  - `none` returns upload URLs without uploading any bytes.
  - When `uploadBehavior` is not `await`, `waitForCompletion` is ignored.

**NOTE**: Make sure the key in `files` and `uploads` is not one of `signature`, `params` or `max_size`.

When `uploadBehavior` is `background` or `none`, the resolved Assembly object includes
`upload_urls` with a map of field names to tus upload URLs.

Example code showing all options:

```js
await transloadit.createAssembly({
  files: {
    file1: '/path/to/file.jpg'
    // ...
  },
  uploads: {
    'file2.bin': Buffer.from([0, 0, 7]), // A buffer
    'file3.txt': 'file contents', // A string
    'file4.jpg': process.stdin // A stream
    // ...
  },
  params: {
    steps: { ... },
    template_id: 'MY_TEMPLATE_ID',
    fields: {
      field1: 'Field value',
      // ...
    },
    notify_url: 'https://example.com/notify-url',
  },
  waitForCompletion: true,
  timeout: 60000,
  onUploadProgress,
  onAssemblyProgress,
})
```

Example `onUploadProgress` and `onAssemblyProgress` handlers:

```javascript
function onUploadProgress({ uploadedBytes, totalBytes }) {
  // NOTE: totalBytes may be undefined
  console.log(`♻️ Upload progress polled: ${uploadedBytes} of ${totalBytes} bytes uploaded.`)
}
function onAssemblyProgress(assembly) {
  console.log(
    `♻️ Assembly progress polled: ${assembly.error ? assembly.error : assembly.ok} ${
      assembly.assembly_id
    } ... `
  )
}
```

**Tip:** `createAssembly` returns a `Promise` with an extra property `assemblyId`. This can be used to retrieve the Assembly ID before the Assembly has even been created. Useful for debugging by logging this ID when the request starts, for example:

```js
const promise = transloadit.createAssembly(options)
console.log('Creating', promise.assemblyId)
const status = await promise
```

See also:

- [API documentation](https://transloadit.com/docs/api/assemblies-post/)
- Error codes and retry logic below

#### async lintAssemblyInstructions(options)

Lint Assembly Instructions locally using the same linter as the API.
If you provide a `templateId`, the template content is fetched and merged with your instructions
before linting (matching the API's runtime merge behavior). If the template sets
`allow_steps_override=false`, providing steps will throw `TEMPLATE_DENIES_STEPS_OVERRIDE`.

The `options` object accepts:

- `assemblyInstructions` - Assembly Instructions as a JSON string, a full instructions object, or a steps-only object.
  If no `steps` property is present, the object is treated as steps.
- `templateId` - Optional template ID to merge before linting.
- `fatal` - `'error' | 'warning'` (default: `'error'`). When set to `'warning'`, warnings are treated as fatal.
- `fix` - Apply auto-fixes where possible. If `true`, the result includes `fixedInstructions`.
- `maxLintBytes` - Optional maximum UTF-8 bytes of the normalized Instructions and each fix rewrite.
- `diagnosticBudget` - Optional `{ maxIssues, maxBytes, measure? }` limit for returned diagnostics.
  The byte limit includes the JSON array brackets and separators. An optional `measure(issue)`
  callback returns the number of bytes for an issue when using a different JSON representation.

The method returns:

- `success` - `true` when linting completes and no fatal issues are found.
- `issues` - Array of lint issues (each includes `code`, `type`, `row`, `column`, and `desc`).
- `fixedInstructions` - The fixed JSON string when `fix` is `true` and linting completes (steps-only inputs return steps-only JSON).
- `diagnosticsTruncated` - `true` when the diagnostic budget omits some issues. The success verdict still uses the complete set of issues.
- `workLimitExceeded` - `true` when the lint byte limit prevents a complete verdict. `success` is false and `issues` is empty in this case.

Example:

```js
const result = await transloadit.lintAssemblyInstructions({
  assemblyInstructions: {
    resize: { robot: '/image/resize', use: ':original', width: 100, height: 100 },
  },
  fatal: 'warning',
})

if (!result.success) {
  console.log(result.issues)
}
```

#### async listAssemblies(params)

Retrieve Assemblies according to the given `params`.

Valid params can be `page`, `pagesize`, `type`, `fromdate`, `todate` and `keywords`. Please consult the [API documentation](https://transloadit.com/docs/api/assemblies-get/) for details.

The method returns an object containing these properties:

- `items`: An `Array` of up to `pagesize` Assemblies
- `count`: Total number of Assemblies

#### streamAssemblies(params)

Creates an `objectMode` `Readable` stream that automates handling of `listAssemblies` pagination. It accepts the same `params` as `listAssemblies`.

This can be used to iterate through Assemblies:

```javascript
const assemblyStream = transloadit.streamAssemblies({ fromdate: '2016-08-19 01:15:00 UTC' })

assemblyStream.on('readable', function () {
  const assembly = assemblyStream.read()
  if (assembly == null) console.log('end of stream')

  console.log(assembly.id)
})
```

Results can also be piped. Here's an example using
[through2](https://github.com/rvagg/through2):

```javascript
const assemblyStream = transloadit.streamAssemblies({ fromdate: '2016-08-19 01:15:00 UTC' })

assemblyStream
  .pipe(
    through.obj(function (chunk, enc, callback) {
      this.push(chunk.id + '\n')
      callback()
    })
  )
  .pipe(fs.createWriteStream('assemblies.txt'))
```

#### async getAssembly(assemblyId)

Retrieves the JSON status of the Assembly identified by the given `assemblyId`. See [API documentation](https://transloadit.com/docs/api/assemblies-assembly-id-get/).

#### async cancelAssembly(assemblyId)

Removes the Assembly identified by the given `assemblyId` from the memory of the Transloadit machines, ultimately cancelling it. This does not delete the Assembly from the database - you can still access it on `https://transloadit.com/assemblies/{assembly_id}` in your Transloadit account. This also does not delete any files associated with the Assembly from the Transloadit servers. See [API documentation](https://transloadit.com/docs/api/assemblies-assembly-id-delete/).

#### async replayAssembly(assemblyId, params)

Replays the Assembly identified by the given `assemblyId` (required argument). Optionally you can also provide a `notify_url` key inside `params` if you want to change the notification target. See [API documentation](https://transloadit.com/docs/api/assemblies-assembly-id-replay-post/) for more info about `params`.

The response from the `replayAssembly` is minimal and does not contain much information about the replayed assembly. Please call `getAssembly` or `awaitAssemblyCompletion` after replay to get more information:

```js
const replayAssemblyResponse = await transloadit.replayAssembly(failedAssemblyId)

const assembly = await transloadit.getAssembly(replayAssemblyResponse.assembly_id)
// Or
const completedAssembly = await transloadit.awaitAssemblyCompletion(
  replayAssemblyResponse.assembly_id
)
```

#### async awaitAssemblyCompletion(assemblyId, opts)

This function will continously poll the specified Assembly `assemblyId` and resolve when it is done uploading and executing (until `result.ok` is no longer `ASSEMBLY_UPLOADING`, `ASSEMBLY_EXECUTING` or `ASSEMBLY_REPLAYING`). It resolves with the same value as `getAssembly`.

`opts` is an object with the keys:

- `onAssemblyProgress` - A progress function called on each poll. See `createAssembly`
- `timeout` - How many milliseconds until polling times out (default: no timeout)
- `interval` - Poll interval in milliseconds (default `1000`)
- `assemblyUrl` - Poll this Assembly URL instead of the one at the configured `endpoint`. Only URLs at the Transloadit API or at that `endpoint` are accepted.
- `signal` - An `AbortSignal` to cancel polling. When aborted, the promise rejects with an `AbortError`.
- `onPoll` - A callback invoked at the start of each poll iteration. Return `false` to stop polling early and resolve with the last known status. Useful for implementing custom cancellation logic (e.g., superseding assemblies in watch mode).

#### getLastUsedAssemblyUrl()

Returns the internal url that was used for the last call to `createAssembly`. This is meant to be used for debugging purposes.

### Assembly notifications

#### async replayAssemblyNotification(assemblyId, params)

Replays the notification for the Assembly identified by the given `assemblyId` (required argument). Optionally you can also provide a `notify_url` key inside `params` if you want to change the notification target. See [API documentation](https://transloadit.com/docs/api/assembly-notifications-assembly-id-replay-post/) for more info about `params`.

### Templates

Templates are Steps that can be reused. [See example template code](examples/template_api.ts).

#### async createTemplate(params)

Creates a template the provided params. The required `params` keys are:

- `name` - The template name
- `template` - The template JSON object containing its `steps`

See also [API documentation](https://transloadit.com/docs/api/templates-post/).

```js
const template = {
  steps: {
    encode: {
      use: ':original',
      robot: '/video/encode',
      preset: 'ipad-high',
    },
    thumbnail: {
      use: 'encode',
      robot: '/video/thumbnails',
    },
  },
}

const result = await transloadit.createTemplate({ name: 'my-template-name', template })
console.log('✅ Template created with template_id', result.id)
```

#### async editTemplate(templateId, params)

Updates the template represented by the given `templateId` with the new value. The `params` works just like the one from the `createTemplate` call. See [API documentation](https://transloadit.com/docs/api/templates-template-id-put/).

#### async getTemplate(templateId)

Retrieves the name and the template JSON for the template represented by the given `templateId`. See [API documentation](https://transloadit.com/docs/api/templates-template-id-get/).

#### async deleteTemplate(templateId)

Deletes the template represented by the given `templateId`. See [API documentation](https://transloadit.com/docs/api/templates-template-id-delete/).

#### async listTemplates(params)

Retrieve all your templates. See [API documentation](https://transloadit.com/docs/api/templates-template-id-get/) for more info about `params`.

The method returns an object containing these properties:

- `items`: An `Array` of up to `pagesize` templates
- `count`: Total number of templates

#### streamTemplates(params)

Creates an `objectMode` `Readable` stream that automates handling of `listTemplates` pagination. Similar to `streamAssemblies`.

### Template Credentials

Template Credentials allow you to store third-party credentials (e.g., AWS S3, Google Cloud Storage, FTP) securely on Transloadit for use in your Assembly Instructions.

#### async createTemplateCredential(params)

Creates a new Template Credential. The `params` object should contain the credential configuration. See [API documentation](https://transloadit.com/docs/api/template-credentials-post/).

#### async editTemplateCredential(credentialId, params)

Updates an existing Template Credential identified by `credentialId`. See [API documentation](https://transloadit.com/docs/api/template-credentials-credential-id-put/).

#### async deleteTemplateCredential(credentialId)

Deletes the Template Credential identified by `credentialId`. See [API documentation](https://transloadit.com/docs/api/template-credentials-credential-id-delete/).

#### async getTemplateCredential(credentialId)

Retrieves the Template Credential identified by `credentialId`. See [API documentation](https://transloadit.com/docs/api/template-credentials-credential-id-get/).

#### async listTemplateCredentials(params)

Lists all Template Credentials. See [API documentation](https://transloadit.com/docs/api/template-credentials-get/).

#### streamTemplateCredentials(params)

Creates an `objectMode` `Readable` stream that automates handling of `listTemplateCredentials` pagination. Similar to `streamAssemblies`.

### File Library Portals

A Portal shares File Library folders (`folders`, always showing their current files) or a
selection of files (`files`) with guests. Reads need an Auth Key with the `dam_portals:read` or
`dam_portals:write` scope; changes need `dam_portals:write`. Every method accepts an optional
`signal` to cancel the request.

```js
const portal = await transloadit.createPortal({
  title: 'Spring campaign',
  folders: ['campaigns/spring'],
  password: process.env.PORTAL_PASSWORD,
})
await transloadit.updatePortal(portal.id, { state: 'published', revision: portal.revision })

const { url } = await transloadit.createPortalLink(portal.id, { download: true })
```

#### async createPortal(options)

Creates a draft Portal and returns it with its `id`, `url` and `revision`. Pass `folders` or
`files` (not both), or neither to add files later.

#### async listPortals(options)

Returns `{ portals, next_cursor }`. Pass `next_cursor` as `cursor` for the next page until it is
`null`.

#### async getPortal(portalId)

Returns the Portal with its folders, files and branding.

#### async updatePortal(portalId, options)

Changes only the given settings, branding or `state` (`draft`, `published` or `disabled`).
Publishing without a password, or setting `password: null` on a published Portal, makes it open
to anyone with its URL and is refused unless `allow_passwordless: true` is set. Pass `revision` to
refuse the change when the Portal changed since you read it.

#### async addPortalFiles(portalId, options)

Adds `files` to a Portal created with `files` and returns `{ added, duplicates, portal }`.

#### async deletePortal(portalId, options)

Deletes the Portal and its guest links. The shared files stay in the File Library.

#### async createPortalLink(portalId, options)

Creates a guest link to a published Portal, with optional `download`, `add` and `modify`
permissions (all `false` by default) and `expires_at`. Returns `{ link, url }`. Anyone with `url`
can open the Portal without its password, and it is returned only once, so store and share it like
a secret.

#### async listPortalLinks(portalId)

Returns the Portal’s guest links, without their secret URLs.

#### async revokePortalLink(portalId, linkId)

Revokes a guest link, so its URL stops working.

### Other

#### setDefaultTimeout(timeout)

Same as `constructor` `timeout` option: Set the default timeout (in milliseconds) for all requests (except `createAssembly`)

#### async getBill(date)

Retrieves the billing data for a given `date` string with format `YYYY-MM`. See [API documentation](https://transloadit.com/docs/api/bill-date-get/).

#### calcSignature(params)

Calculates a signature for a `params` object without modifying it or its nested `auth` object. Missing `auth.key` and `auth.expires` values default to the client’s Auth Key and a fresh expiration one day from now. Explicit values are preserved.

Returns `{ signature, params }`, where `params` is the exact JSON string that was signed, including the auth defaults. Send this returned string together with its signature; do not serialize the input object instead.

See [Signature Generation](#signature-generation) in the CLI section for command-line usage.

#### getSignedSmartCDNUrl(params)

Constructs a signed Smart CDN URL, as defined in the [API documentation](https://transloadit.com/docs/topics/signature-authentication/#smart-cdn). `params` must be an object with the following properties:

- `workspace` - Workspace slug (required)
- `template` - Template slug or template ID (required)
- `input` - Input value that is provided as `${fields.input}` in the template (required)
- `urlParams` - Object with additional parameters for the URL query string (optional)
- `expiresAt` - Expiration timestamp of the signature in milliseconds since UNIX epoch. Defaults to 1 hour from now. (optional)

Example:

```js
const client = new Transloadit({ authKey: 'foo_key', authSecret: 'foo_secret' })
const url = client.getSignedSmartCDNUrl({
  workspace: 'foo_workspace',
  template: 'foo_template',
  input: 'foo_input',
  urlParams: {
    foo: 'bar',
  },
})

// url is:
// https://foo_workspace.tlcdn.com/foo_template/foo_input?auth_key=foo_key&exp=1714525200000&foo=bar&sig=sha256:9548915ec70a5f0d05de9497289e792201ceec19a526fe315f4f4fd2e7e377ac
```

### Errors

Any errors originating from Node.js will be passed on and we use [GOT](https://github.com/sindresorhus/got) v11 for HTTP requests. [Errors from `got`](https://github.com/sindresorhus/got/tree/v11.8.6?tab=readme-ov-file#errors) will also be passed on, _except_ the `got.HTTPError` which will be replaced with a `transloadit.ApiError`, which will have its `cause` property set to the instance of the original `got.HTTPError`. `transloadit.ApiError` has these properties:

- `code` (`string`) - [The Transloadit API error code](https://transloadit.com/docs/api/response-codes/#error-codes).
- `rawMessage` (`string`) - A textual representation of the Transloadit API error.
- `reason` (`string | undefined`) - Additional information when the API supplies a string reason.
- `rawReason` - The original API reason, including structured diagnostics, without coercion.
- `assemblyId`: (`string`) - If the request is related to an assembly, this will be the ID of the assembly.
- `assemblySslUrl` (`string`) - If the request is related to an assembly, this will be the SSL URL to the assembly .

To identify errors you can either check its props or use `instanceof`, e.g.:

```js
try {
  await transloadit.createAssembly(options)
} catch (err) {
  if (err instanceof got.TimeoutError) {
    return console.error('The request timed out', err)
  }
  if (err.code === 'ENOENT') {
    return console.error('Cannot open file', err)
  }
  if (err instanceof ApiError && err.code === 'ASSEMBLY_INVALID_STEPS') {
    return console.error('Invalid Assembly Steps', err)
  }
}
```

**Note:** Assemblies that have an error status (`assembly.error`) will only result in an error being thrown from `createAssembly` and `replayAssembly`. For other Assembly methods, no errors will be thrown, but any error can be found in the response's `error` property (also `ApiError.code`).

- [More information on Transloadit errors (`ApiError.code`)](https://transloadit.com/docs/api/response-codes/#error-codes)
- [More information on request errors](https://github.com/sindresorhus/got#errors)

### Rate limiting & auto retry

There are three kinds of retries:

#### Retry on rate limiting (`maxRetries`, default `5`)

All functions of the client automatically obey all rate limiting imposed by Transloadit (e.g. `RATE_LIMIT_REACHED`), so there is no need to write your own wrapper scripts to handle rate limits. The SDK will by default retry requests **5 times** with auto back-off (See `maxRetries` constructor option).

#### GOT HTTP retries (`gotRetry`, default `{ limit: 0 }`)

Because we use [got](https://github.com/sindresorhus/got) under the hood, you can pass a `gotRetry` constructor option which is passed on to `got`. This offers great flexibility for handling retries on network errors and HTTP status codes with auto back-off. See [`got` `retry` object documentation](https://github.com/sindresorhus/got/blob/main/documentation/7-retry.md).

**Note that the above `maxRetries` option does not affect the `gotRetry` logic.**

#### Validate API responses (`validateResponses`, default `false`)

As we have ported the JavaScript SDK to TypeScript in v4, we are now also validating API responses using `zod` schemas. Having schema validation enabled (`true`), guarantees that the data returned by the SDK adheres to the TypeScript types of this SDK. However we are still working on improving the schemas and they are not yet 100% complete. This means that if you hit a bug in the schemas, a `zod` schema validation error will be thrown. If you encounter such an error, please report it and we will fix it as soon as possible. If you set this option to `false`, schema validation will be disabled, and you won't get any such errors, however the TypeScript types will not protect you should such a bug be encountered.

#### Custom retry logic

If you want to retry on other errors, please see the [retry example code](examples/retry.ts).

- https://transloadit.com/docs/api/rate-limiting/
- https://transloadit.com/blog/2012/04/introducing-rate-limiting/

## Debugging

This project uses [debug](https://github.com/visionmedia/debug) so you can run node with the `DEBUG=transloadit` evironment variable to enable verbose logging. Example:

```bash
DEBUG=transloadit* node examples/template_api.ts
```

## Maintainers

- [Mikael Finstad](https://github.com/mifi)

### Changelog

See [Releases](https://github.com/transloadit/node-sdk/releases)

## Attribution

Thanks to [Ian Hansen](https://github.com/supershabam) for donating the `transloadit` npm name. You can still access his code under [`v0.0.0`](https://www.npmjs.com/package/transloadit/v/0.0.0).

## License

[MIT](LICENSE) © [Transloadit](https://transloadit.com)

## Development

See [CONTRIBUTING](./CONTRIBUTING.md).
