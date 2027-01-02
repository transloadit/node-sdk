# @transloadit/mcp-server

## 0.12.0

### Minor Changes

- af61272: `GET /metrics` now includes `transloadit_mcp_tool_calls_total`, which counts tool calls by tool, MCP client and outcome. It holds no arguments, Assembly IDs or account data. Turn metrics off with `metricsPath: false`.

## 0.11.0

### Minor Changes

- c213b96: Add File Library Portal support.

  - SDK: `createPortal()`, `listPortals()`, `getPortal()`, `updatePortal()`, `deletePortal()`,
    `addPortalFiles()`, `createPortalLink()`, `listPortalLinks()` and `revokePortalLink()`, with
    typed options and validated responses.
  - CLI: `transloadit portals create|list|get|update|delete|add-files` and
    `transloadit portals links create|list|revoke`. Passwords are read from stdin.
  - MCP server: `transloadit_create_portal`, `transloadit_list_portals`, `transloadit_get_portal`,
    `transloadit_update_portal`, `transloadit_delete_portal`, `transloadit_add_portal_files`,
    `transloadit_create_portal_link`, `transloadit_list_portal_links` and
    `transloadit_revoke_portal_link` on self-hosted servers. The hosted server does not offer them.
  - Contract: Portal request and response schemas in `@transloadit/zod` and `@transloadit/types`.

  Publishing a Portal requires a paid plan. Portals need an Auth Key with the `dam_portals:read` or `dam_portals:write` scope. Publishing a
  Portal without a password requires `allow_passwordless: true`.

### Patch Changes

- 21c9de2: `transloadit_get_robot_help` now returns an `mcp_robot_not_found` error with a hint for a single unknown Robot, instead of failing its own output schema. Its output schema now also describes errors, so clients that validate results accept them.
- b507e13: Resumable uploads now send the `Transloadit-Client` header, so Transloadit can see which SDK and version an upload comes from. No credentials or custom headers are sent along. The CLI now identifies itself as `transloadit-cli` next to the SDK version, also during browser login, and the upload commands returned by the MCP server name the MCP server version.
- db07f98: `createAssembly()` and the CLI now return the Assembly status if the Template or the Assembly Instructions contain a `redirect_url`. Before, they waited until the timeout. A 301, 302, 307 or 308 answer to a request that creates, changes or deletes something is now reported as an error at once.
- 194d518: Download HLS bundles that share one upload into separate folders when a merged Step gives them the same paths and file IDs or storage paths show which files belong together. The CLI still refuses colliding paths when that evidence is missing or contradictory, and always in watch mode.
- db07f98: `console.log(client)` and `JSON.stringify(client)` no longer include `_authSecret` and `_authToken`.
- 7634c47: Robot help now shows readable parameter types, such as `number | string (expression)`, instead of `[object Object]` and Zod class names. `listRobots()` returns the published names `/digitalocean/import` and `/digitalocean/store`, and their help includes the summary and examples. The earlier `/digital/ocean/*` spellings still resolve.
- db07f98: API requests follow redirects only on the same host. A redirect to another host or port, or from HTTPS to HTTP, is now reported as an error.
- db07f98: Errors of API requests hold less of the request, so logs of them are shorter. The `request` property, `response.request`, the request body, and the `Authorization` and `extraHeaders` headers are gone. URLs in the message, `options.url` and `response` no longer have a query. `response` is a plain object instead of a stream. `code`, `message`, `response.statusCode`, `response.headers`, `response.body` and the Assembly ID and URL stay available.

  With `DEBUG=transloadit`, request URLs are now logged without their query.

- 392b45a: The Node SDK now requires at least `form-data` 4.0.6 for multipart uploads. The MCP server now requires at least `@modelcontextprotocol/sdk` 1.32.0.
- Updated dependencies [db07f98]
- Updated dependencies [b507e13]
- Updated dependencies [db07f98]
- Updated dependencies [c213b96]
- Updated dependencies [194d518]
- Updated dependencies [db07f98]
- Updated dependencies [7634c47]
- Updated dependencies [db07f98]
- Updated dependencies [db07f98]
- Updated dependencies [392b45a]
  - @transloadit/node@6.17.0
  - @transloadit/zod@7.9.0

## 0.10.7

### Patch Changes

- f97af97: Template IDs are checked before a request is sent.
- Updated dependencies [26ef25f]
- Updated dependencies [38cbd91]
  - @transloadit/node@6.16.1

## 0.10.6

### Patch Changes

- 4eab0c7: Add the compiled Uppy Dashboard onboarding snippets and structured multi-recipe onboarding catalog (`ONBOARDING_GUIDES`, `getOnboardingGuide`, `renderOnboardingGuideMarkdown`) to `@transloadit/node/onboarding`, covering Next.js App Router (native input and Uppy Dashboard) and Node.js across image, video, PDF document thumbnail, audio + waveform, and AI background removal `/transloadit/store` workflows.
- Updated dependencies [4eab0c7]
  - @transloadit/node@6.16.0

## 0.10.5

### Patch Changes

- 6bf9277: Roll back partial CLI playlist downloads if a segment fails to publish. The CLI restores previously downloaded files and removes new files from the failed update. If a restore fails, the CLI reports the error and keeps the backup for manual recovery.
- Updated dependencies [6bf9277]
  - @transloadit/node@6.15.2

## 0.10.4

### Patch Changes

- 7fd5570: Close files opened by `createAssembly({ files })` before an awaited upload returns, including when tus confirms completion after a lost response.
- Updated dependencies [7fd5570]
  - @transloadit/node@6.15.1

## 0.10.3

### Patch Changes

- ca842ca: Clarify when to use each MCP tool, which inputs to supply, and how to read the results. Tool descriptions now distinguish a single Assembly status check from polling for completion and explain how to request help for one or more Robots.

## 0.10.2

### Patch Changes

- 2e66deb: Add `@transloadit/node/onboarding` (and `transloadit/onboarding`) single-source-of-truth onboarding defaults, compiled/tested snippet exports, and markdown renderers backed by real TypeScript/React examples under `examples/onboarding/`, widen `Transloadit#calcSignature` types to accept `CreateAssemblyParams`, and wire `transloadit onboard init` to share `ONBOARDING_DEFAULTS`.
- Updated dependencies [2e66deb]
  - @transloadit/node@6.15.0

## 0.10.1

### Patch Changes

- 3b4f095: Add `transloadit onboard init` CLI flow (browser device login + `--headless`, zero-config `/transloadit/store` probe Assembly verification, and offline `--skills` manifest) along with an isolated Docker onboarding harness (`scripts/onboard-harness/`). Release `transloadit` and `@transloadit/mcp-server` alongside `@transloadit/node`.
- Updated dependencies [3b4f095]
  - @transloadit/node@6.14.0

## 0.10.0

### Minor Changes

- c1f0326: Return a clear limit response when Assembly Instructions are too large or complex for hosted linting. Hosted lint responses indicate when diagnostics have been shortened.

  Hosted HTTP batches support up to eight messages and one lint call per batch.

### Patch Changes

- Updated dependencies [c1f0326]
  - @transloadit/node@6.13.0

## 0.9.3

### Patch Changes

- 008e261: Contract: sync the Builtin Template catalog from [API2 #11913](https://github.com/transloadit/api2/pull/11913). The generated types expose `BuiltinSlug`, and the Zod package entry points expose the catalog and its selector helpers.
- Updated dependencies [008e261]
  - @transloadit/node@6.12.0
  - @transloadit/zod@7.8.0

## 0.9.2

### Patch Changes

- 9ec97a3: Contract: sync API2’s `/ai/chat` file compatibility, PDF layout extraction, video normalization,
  and DAM folder-listing schemas ([#11612](https://github.com/transloadit/api2/pull/11612),
  [#11630](https://github.com/transloadit/api2/pull/11630),
  [#11657](https://github.com/transloadit/api2/pull/11657),
  [#11682](https://github.com/transloadit/api2/pull/11682),
  [#11373](https://github.com/transloadit/api2/pull/11373), and
  [#11639](https://github.com/transloadit/api2/pull/11639)).

  - `/document/extract` accepts the `docling` text method and `json_layout` format. The layout
    output schema describes pages, blocks, and table cells.
  - Type-breaking: the parsed `/document/extract` method and format unions include `docling` and
    `json_layout`, respectively. Update exhaustive handlers for either union to cover the new value.
  - Type-breaking: parsed `RobotDocumentExtractInstructions` now require `keep_page_headers` and
    `keep_page_footers`. Both fields are optional on input and default to `false` during parsing.
  - Type-breaking: parsed `/video/encode` and `/video/ondemand` Instructions with hidden fields now
    include `normalize_hdr`, defaulting to `false`. If you construct either parsed type directly,
    set the field. The field remains optional in the corresponding input types.

- Updated dependencies [9ec97a3]
  - @transloadit/node@6.11.0
  - @transloadit/zod@7.7.0

## 0.9.1

### Patch Changes

- fef055d: Contract: sync current Robot schemas from API2, including `/document/watermark`
  (transloadit/api2#10828, transloadit/api2#10845), ElevenLabs for `/speech/transcribe` and
  `/text/speak` (transloadit/api2#10988), per-speaker subtitle colors (transloadit/api2#10816),
  image inpainting controls (transloadit/api2#11270), merge framerates (transloadit/api2#10943),
  `/document/split` page numbers (transloadit/api2#11155), Storage asset search
  (transloadit/api2#10693), and the upgraded ImageMagick stacks (transloadit/api2#10616).

  - Add the `/document/watermark` Robot; the `elevenlabs` provider for `/speech/transcribe` and
    `/text/speak`, with `credentials` naming the Template Credential that stores your ElevenLabs
    key (keep keys in Template Credentials, not in Steps); `speaker_colors` for
    `/video/subtitle`; `inpainting` for `/image/generate`; `download` for `/file/serve`;
    `return_file_stubs` for `/transloadit/import`; and the optional `type` of OCR entries.
  - `@transloadit/zod` adds the `/document/watermark` schemas, `robots/_image-inpainting` and
    `robots/_image-inpainting-docs`, `damFilenameSearchMaxCodePoints`, `defaultMaxFilesPerJob`,
    `dominantColorSampleMaxDimension`, `elevenLabsKeytermLimits`, `fileDecompressExtractionLimits`
    and `fileDecompressTimeout`. `@transloadit/types` adds the matching types.
  - `listStoredAssets()` now sends `search` to filter by filename; earlier releases dropped it and
    listed everything. An empty, `null` or omitted `search` still lists everything, and the
    method's input type accepts `null`. Any other `search` that is not a string of 1 to 255 code
    points, such as `false`, a number, an array or a longer string, now throws before the request
    is sent.
  - The default ImageMagick stack is now `v2.0.11`. The SDK still accepts `v2.0.9`, `v2.0.10`,
    `v3.0.0` and `v3.0.1` and sends them as written. API2 lists them as deprecated and runs them on
    `v2.0.11` or `v3.0.2`, and may return a deprecation warning. Per the `/image/resize` docs,
    these stacks update RAW decoding: “Your RAW conversions will look slightly different, including
    small color and detail changes.”
  - `transloadit auth signature` and `transloadit templates sync` keep emitting what the previous
    release emitted for input it accepted, so signed params and synced Template files stay the
    same. Input it rejected can now be accepted where the contract widened, for example
    `/document/split` with `pages: 5`. For accepted input:
    - they add no `inpainting`, `download` or `return_file_stubs`, and still add
      `framerate: '1/5'` to `/video/merge` and `imagemagick_stack: 'v2.0.10'` (which API2 now
      upgrades, see above) where a Step sets neither;
    - `download`, `inpainting`, `return_file_stubs`, `credentials` and `speaker_colors` are
      forwarded exactly as written, without validation, for API2 to check, as before. They no
      longer print the “Unrecognized step parameters” warning;
    - `/speech/transcribe` with `provider: 'elevenlabs'` gets no `source_language` default, so the
      language is detected unless the Step sets one.
      Set these parameters in the Step to choose other values.
  - The other CLI commands that read Steps (`assemblies create --steps`, `assemblies replay
--steps`, `templates create`, `templates modify` and `run`) now validate those five parameters
    instead of forwarding them with a warning: for example `download: null` or `speaker_colors: []` is rejected, and
    `download: 'false'` is sent as `false`.
  - Type-breaking: parsed `/file/serve` Instructions (`RobotFileServeInstructions`,
    `schema.parse()`) always contain `download`, defaulting to `false`. Code that builds values of
    the parsed type must set it; instruction input types are unchanged.
  - Type-breaking: parsed `/image/generate` Instructions (`RobotImageGenerateInstructions`) always
    contain `inpainting`, defaulting to `'best_effort'`. Code that builds values of the parsed type
    must set it; instruction input types are unchanged.
  - Type-breaking: parsed `/transloadit/import` Instructions (`RobotTransloaditImportInstructions`)
    always contain `return_file_stubs`, defaulting to `false`. Code that builds values of the parsed
    type must set it; instruction input types are unchanged.
  - Type-breaking: `/video/merge` no longer supplies `framerate: '1/5'` when parsing. Parsed
    `framerate` can be `undefined`; API2 applies its default. Readers of parsed Instructions should
    handle a missing value.
  - Type-breaking: `/document/split` `pages` also accepts positive integers, so parsed `pages` can
    contain numbers as well as strings. Readers of parsed Instructions should handle both.
  - Type-breaking: `/speech/transcribe` and `/text/speak` parsed `provider` can also be `elevenlabs`.
    Exhaustive handling of providers needs the new value.
  - Type-breaking: parsed Robot unions and Robot name enums include `/document/watermark`
    (`DocumentWatermarkRobot`). Exhaustive switches over Robots need the new member.
  - Type-breaking: `imageGenerateModelIdentifiers` includes `openai/gpt-image-2.6-flare` and
    `openai/gpt-image-2.6-sunburst`. Exhaustive switches over image generation models need the new
    members.
  - Type-breaking: Robot metadata no longer has `applyCommunityPlanMediaTrim`; it is replaced by
    `planMediaTrim` and `planWatermarkOutput`. Code reading Robot metadata should use those fields.
  - Type-breaking: `runtimeStackVersions.imagemagick` now has the literal types `default: 'v2.0.11'`
    and `valid: ['v2.0.11', 'v3.0.2']`, and `deprecated['v2.0.9']` and `deprecated['v3.0.0']` are
    now `'v2.0.11'` and `'v3.0.2'`. Code that compares these constants with `'v2.0.10'` or
    `'v3.0.1'` should compare with the new versions or widen to `string`.

- Updated dependencies [fef055d]
  - @transloadit/node@6.10.0
  - @transloadit/zod@7.6.0

## 0.9.0

### Minor Changes

- c23589c: Add `transloadit_search_docs` for relevance search through the website’s documentation search API,
  with optional section and result limits. Add `transloadit_get_doc` for streamed Markdown with
  Unicode character pagination and a default page size of 15,000 characters. Both tools fetch only
  public Transloadit documentation, return sanitized errors and suggest relevant follow-up tools.

## 0.8.9

### Patch Changes

- 4034475: Show textual API error reasons in CLI diagnostics, including wrapped Storage and authentication failures. Keep structured reasons out of error lines, sanitize terminal controls, and bound error text while preserving the SDK's `ApiError.message`.
- Updated dependencies [4034475]
  - @transloadit/node@6.9.1

## 0.8.8

### Patch Changes

- af611d4: Store mixed-media originals with `storeAsset()` and recover verified receipts without uploading.
  The Storage CLI checkpoints both image and file receipts in one catalog, skips matching replays,
  and stops with recoverable evidence if the server changes original bytes. Viewer remains image-only.
  Add `getPublicStoredAssetUrl()` for version-pinned originals, downloads and bounded still previews.
  Its new Built-ins require the corresponding API2 deployment before adoption; URL construction
  does not publish assets. Existing `storeImage()` behavior is preserved.

  The generic CLI intentionally now requires unchanged original bytes, including for images: a
  server-transformed upload exits nonzero after saving its actual receipt instead of silently
  accepting a watermark. It uses the `file` upload field. Use the existing SDK `storeImage()` API
  when deliberately accepting transformed image bytes.

  Plain and hashed replays both trust the local receipt's byte hash and do not verify live existence.
  Refresh stale catalogs with `storage receipts sync`; incomplete legacy receipts require recovery
  before replay. Sync cannot generate a missing checksum. Dimensionless files and unknown MIME types
  remain in `files` outside Viewer's typed map; new uploads and sync require an explicit image MIME
  type to classify an entry as a Viewer image. Existing catalogs remain readable.

- Updated dependencies [af611d4]
  - @transloadit/node@6.9.0

## 0.8.7

### Patch Changes

- 17ea841: Storage requests (`getStoredAsset`, `listStoredAssets`, `moveStoredAsset` and `deleteStoredAsset`) now sign their HTTP method and URL path into `params.auth` as `method` and `path`, as the Transloadit API requires for Storage requests.
- Updated dependencies [17ea841]
  - @transloadit/node@6.8.0

## 0.8.6

### Patch Changes

- 18946ff: Return completed Assembly results as a single text block again, with the result file links after
  the JSON. Gemini failed tool calls once 0.8.4 split these results into two text blocks.

## 0.8.5

### Patch Changes

- 1c53f40: Add `--speaker-labels` and `--max-speakers` to `transloadit speech transcribe`. With
  `--speaker-labels` and no `--provider`, the API picks a provider that can label speakers instead of
  the CLI forcing `replicate`; combining it with `--provider replicate`, or `--max-speakers` without
  `--speaker-labels`, fails before an Assembly is created.
- Updated dependencies [1c53f40]
  - @transloadit/node@6.7.0

## 0.8.4

### Patch Changes

- 0f62cae: The MCP server card no longer claims a hand-kept Robot count ("86+") that had fallen behind the
  catalog. The npm descriptions of `@transloadit/node` and `transloadit` now name the bundled
  `transloadit` CLI, so people searching for a Transloadit CLI find it.
- fdaae24: Show completed Assembly result files as readable Step names, file names and download URLs in tool
  text, so clients without a result widget can link to the outputs. Prefer signed download URLs when
  available. Keep metadata for the first 20 files in text and report the remaining count, while
  keeping all results in structured output and the result widget.
- Updated dependencies [0f62cae]
  - @transloadit/node@6.6.1

## 0.8.3

### Patch Changes

- db3800f: Contract: sync current Robot schemas from API2, including Supabase user session tokens
  (transloadit/api2#10239), document Markdown/HTML extraction (transloadit/api2#10323),
  SFTP defaults (transloadit/api2#10379), and concat/thumbnail defaults (transloadit/api2#10554).

  - Accept `session_token` on `/supabase/store` in the CLI and generated types and Zod schemas.
  - Forward unknown top-level CLI Step parameters with a warning so new API parameters remain
    usable before the next schema sync. Known parameters, nested objects, and Robot names still
    undergo local validation. Warnings contain parameter names, never their values.
  - Type-breaking: `/video/thumbs` no longer supplies an empty `offsets` array when parsing, and
    rejects explicitly empty arrays. Parsed `offsets` can be `undefined`; omit the parameter
    instead of supplying `[]`.
  - Type-breaking: `/document/extract` parsed `text_format` can also be `md` or `html`. Handle
    these values when reading parsed instructions, or select `txt`/`json` explicitly.
  - Parsed contract defaults now match API2: SFTP uses port 22, `/video/concat` fade durations
    default to zero, `/video/thumbs` uses an opaque black background, and `/transloadit/store`
    defaults `result` to `true`. When `/file/preview` receives a `strategy` object without an
    `image` entry, that entry now defaults to `['image', 'embedded-preview', 'icon']`.

- Updated dependencies [db3800f]
  - @transloadit/node@6.6.0
  - @transloadit/zod@7.5.0

## 0.8.2

### Patch Changes

- 851a84b: Keep the MCP server instructions short and neutral so they no longer script a chain of tool calls, which OpenAI's app review flags. The Robot listing, Robot help and lint results now carry `next_steps` pointing to the usual follow-up tool instead, and a wait that returns `running: true` lists the tools that keep following the Assembly.

## 0.8.1

### Patch Changes

- 3675b8a: Fix CLI downloads to use Assembly result names and extensions, including bundled outputs and type-changing Steps. Preserve the existing input-relative directories and `<input>/<step>/…` layout for ordinary multi-result downloads, along with time-based skipping for directory reruns. Use `--reprocess-stale` to process unchanged inputs again.

  Fix HLS downloads by retaining the result directories referenced by playlists, keeping independent source bundles separate, and publishing linked watch updates together. Reserve download paths using the destination root’s case and Unicode naming rules, and avoid file/directory collisions and descendant symlinks.

  Add public HTTP(S) URL inputs to `assemblies create` and `run` using temporary uploads that are cleaned up afterward. Each download has a five-minute deadline, configurable in milliseconds with `--url-download-timeout`. Watch mode requires local inputs.

- aa02b8d: Builtin shortcut tools describe their outcome with the summary API2 publishes for each Builtin
  Template: the credential's catalog summary once read, and the synced summary on the server card
  and before the catalog is read, instead of the long catalog description or generic wording.
- 86a708f: Report Assembly IDs and URLs in CLI diagnostics and JSON summaries, warn about ignored errors,
  and show concise validation and API errors with the reason for failed Assemblies.
  Validate diagnostic fields before printing them, excluding nested request metadata.
- 4fbd847: Close SDK-opened upload file streams before a failed or aborted `createAssembly()` rejects, so callers can immediately remove temporary files without leaking file handles.
- cecb942: Tool descriptions no longer refer to other tools, as Claude's connector directory requires. Each
  tool describes only its own inputs and outputs, and the workflow across tools moved to the server
  instructions sent on initialize.
- Updated dependencies [3675b8a]
- Updated dependencies [aa02b8d]
- Updated dependencies [86a708f]
- Updated dependencies [4fbd847]
  - @transloadit/node@6.5.0
  - @transloadit/zod@7.4.0

## 0.8.0

### Minor Changes

- bcbd703: Builtin shortcuts send URL inputs to Transloadit as `input_url` with `template_id` (transloadit/api2#10292) when every file and attachment of the call is a URL and the Builtin accepts it. Transloadit fetches the files itself, so the Assembly is created at once, the MCP server downloads nothing and large files no longer run into the wait budget. Mixed inputs, named inputs, `upload_behavior: 'none'` and other Builtins keep the download-and-upload path; this needs an API2 with `input_url` support.

### Patch Changes

- bcbd703: Contract: add the `input_url` Assembly parameter (transloadit/api2#10292), which imports one or more URLs as the input files of a Builtin Template selected with `template_id`, and share the Builtins that accept it with the MCP Builtin manifest.
- 650dc48: Return the Assembly ID promptly from `transloadit_create_assembly`, the Builtin shortcuts and `transloadit_wait_for_assembly`. Waiting now stops after a 45 second budget (configurable with `maxWaitMs` or `TRANSLOADIT_MCP_MAX_WAIT_MS`), below the point where MCP hosts abandon and retry a tool call, and a polling timeout returns the known Assembly instead of an error. Such results carry `running: true` and an `mcp_assembly_still_running` notice that says to follow the Assembly instead of creating it again. Template lookups and URL downloads before creation count toward the budget and fail with a retryable `mcp_preparation_timeout` before anything is created. Resuming with `assembly_url` and `expected_uploads` hands out `upload_instructions` again, and the result widget keeps following a running Assembly whose status had not arrived yet. Diagnostics are logged to stderr, so they cannot corrupt the stdio transport.
- Updated dependencies [bcbd703]
  - @transloadit/node@6.4.0
  - @transloadit/zod@7.3.0

## 0.7.4

### Patch Changes

- f5f1a91: Contract: sync Robot schemas from API2 (transloadit/api2#10052, transloadit/api2#10100, transloadit/api2#10103, transloadit/api2#10115, transloadit/api2#10159).

  Add the optional Cloudflare R2 `session_token` parameter. Carry the reviewed temporary-credential guidance, bounded HTML-to-PDF readiness description, HDR overlay behavior, provider-catalog cleanup, and video-generation compatibility-window guidance. Existing instruction field types and parse-time defaults are preserved.

- Updated dependencies [f5f1a91]
  - @transloadit/node@6.3.0
  - @transloadit/zod@7.2.0

## 0.7.3

### Patch Changes

- 2d8b688: Fix directory downloads for Assemblies without uploads, including import-only and prompt-only Steps, saving results as `<output>/<step>/<result name>`. Only infer stdin uploads from pipes or redirected files, and use the existing stdin stream for uploads so agent shells and CI do not reopen `/dev/stdin`.
- Updated dependencies [2d8b688]
  - @transloadit/node@6.2.2

## 0.7.2

### Patch Changes

- 7469bbb: Show result file names decoded in the Assembly result widget. Files imported from a URL keep its percent-encoding in their name, so `Kennedy%27s_Speech.mp4` now reads as `Kennedy's_Speech.mp4`. Malformed sequences, and ones that would decode into control, bidi or path separator characters, keep the name as reported. Download links still use the file's own URL.
- e975d79: The Assembly result widget now follows a running Assembly until it finishes, then shows its result files in place. It checks `transloadit_get_assembly_status` through the host's tool bridge (MCP Apps `tools/call` or ChatGPT's `callTool`), backing off from 2 to 10 seconds for up to 15 minutes, pausing while hidden, and offers "Check again" when automatic checks stop. Previously a widget rendered for a running Assembly showed "Processing" until the model happened to call `transloadit_wait_for_assembly`.

## 0.7.1

### Patch Changes

- c755cd1: Document how SDK exports follow strict SemVer while API contract types and schemas follow API2
  in minor releases, with guidance on dependency ranges and narrowing parsed output.
- fc32f2e: List every registered tool in the server card again, including the Builtin shortcuts, instead of `['dynamic']`, so directories and monitoring that read the card see the tool surface.
- Updated dependencies [c755cd1]
  - @transloadit/node@6.2.1
  - @transloadit/zod@7.1.1

## 0.7.0

### Minor Changes

- b3704c1: Add nine catalog-backed media outcome shortcuts with shared Assembly execution, typed field
  validation after merging Builtin defaults, and schema metadata in Template discovery. Keep plain
  captions pinned and temporarily gate the legacy WebM preset pending its runtime fix deployment.

### Patch Changes

- bf9491c: Contract: sync Robot schemas from API2 (transloadit/api2#9897, transloadit/api2#9938)
  and share the approved MCP Builtin manifest.

  - Type-breaking: `/video/subtitle` no longer fills in `font`, `font_size` and `bold` while
    parsing. Parsed values (`RobotVideoSubtitleInstructions`, `AssemblyInstructions`,
    `schema.parse()`) can be `undefined`; the API still applies Arial, 16 and `false`, or the
    `social` style’s defaults. Instruction input types are unchanged.
  - Type-breaking: `/video/thumbs` accepts `null` for `offsets`, `width` and `height`, so parsed
    values can be `null`. Treat `null` like an omitted value.

  Explicit schema validation now requires `ocr_provider` for OCR text extraction and rejects
  native-only `password`, `page_range`, and page granularity with OCR. Thumbnail numeric offsets
  must be finite. Validate complete, merged instructions; use `assemblies lint --template` when
  linting Template overrides. The CLI warns about the new OCR constraints while reading Steps
  files, syncing Templates, or signing parameters, allowing overrides whose remaining parameters
  come from the original Assembly or Template to reach API2 for validation. Field discovery also
  continues to work on partial Templates before Assembly overrides complete their instructions.

  Zod v4 preserves the synced speech-vocabulary checks for case-insensitive uniqueness and the
  200-byte joined UTF-8 budget, matching Zod v3 and API2.

- Updated dependencies [bf9491c]
  - @transloadit/node@6.2.0
  - @transloadit/zod@7.1.0

## 0.6.10

### Patch Changes

- 6d49076: Create missing CLI output directories recursively when `-o` ends in `/` or `\`, so Templates with multiple results work on the first run. Preserve single-file outputs without a trailing separator and suggest `-o <dir>/` when multiple results need a directory.
- Updated dependencies [6d49076]
  - @transloadit/node@6.1.2

## 0.6.9

### Patch Changes

- cebb683: Clarify the upload-once example’s device approval and local catalog guidance, report uploaded versus reused originals through an additive CLI JSON `uploaded` boolean, and use sample-sized variants with a visible crop. Detect rejected Smart CDN delivery before reporting success and show safe recovery guidance for failed images. Release the legacy CLI and MCP server alongside the SDK.
- Updated dependencies [cebb683]
  - @transloadit/node@6.1.1

## 0.6.8

### Patch Changes

- 238c2ff: Add `transloadit init upload-once <directory>` with a versioned, runnable example that reuses the
  existing browser login, Storage receipt/checksum handling and Smart CDN signer. Scaffold without
  uploads or public policy changes, reuse matching originals on subsequent runs, and keep one
  maintained example for the CLI and documentation.
- Updated dependencies [238c2ff]
  - @transloadit/node@6.1.0

## 0.6.7

### Patch Changes

- 0c43825: Give every tool an `annotations.title` and type the `instructions` parameter (an object or a JSON string), so MCP directories such as Claude's can list and validate the tools.

## 0.6.6

### Patch Changes

- 76562ed: Correct the `speech transcribe --target-language` help and example: this is a spoken-language hint for Replicate using a full lowercase English name such as `french`. It does not translate speech; AWS and GCP use `--source-language` instead.
- Updated dependencies [76562ed]
  - @transloadit/node@6.0.4

## 0.6.5

### Patch Changes

- 283922a: Refresh Robot schemas from API2 and register `/document/extract` so Assembly Instructions lint clean through the SDK and MCP server. Regenerate the SDK Robot registry during builds to keep new schemas registered, and align the Tigris metadata keys with API2.

  In `@transloadit/zod`, replace `robotsMeta.tigrisImport` and `robotsMeta.tigrisStore` with `robotsMeta.tigrisImportMeta` and `robotsMeta.tigrisStoreMeta`. This metadata API change requires a major release of that package; the other packages receive patch updates.

- ef9600e: Type the documented `listAssemblies` filters `template_id`, `region`, `sort` and `order`, and accept `keywords` as a string, which is what API2 searches for (an array only works with a single element).
- ca863fe: Keep the Assembly result widget compact when uploads are listed with the results: the shared grid is decided on the result Steps alone, uploads fold into an "Uploaded files" row at the bottom (and are listed once even when a Template also exports them as `:original`), and a result that would grow taller than 720px scrolls inside the card when the host sets no maxHeight.
- Updated dependencies [283922a]
- Updated dependencies [ef9600e]
  - @transloadit/node@6.0.3

## 0.6.4

### Patch Changes

- b32d68b: Redesign the Assembly result widget: a calmer neutral look in light and dark, readable status labels, Robot names as Step labels, compact file cards with type icons, and folded long result lists. Previews keep their place while loading, repeated or unchanged host updates no longer re-create them, and the reported height shrinks with the content.

## 0.6.3

### Patch Changes

- 9c36e71: The ChatGPT plugin manifest (`plugin.json`, used for OpenAI's plugin directory) now links the demo recording that the review requires. The recording is served from Transloadit Storage through the Smart CDN.

## 0.6.2

### Patch Changes

- 3a73ec2: Keep caller-owned request parameters unchanged when signing requests. Reusing the same params or auth object now generates a fresh default expiration for each request instead of retaining the first request’s expiration. Explicit Auth Keys and expiration timestamps are still respected.

  When using `calcSignature`, read the generated auth values from its returned `params` JSON string rather than from the input object. Send that returned string together with its signature.

- Updated dependencies [3a73ec2]
  - @transloadit/node@6.0.2

## 0.6.1

### Patch Changes

- f85459c: Include the SDK name and version in the Transloadit-Client header on bearer token requests from the
  SDK and CLI. Preserve the configured SDK client name when minting tokens.
- Updated dependencies [f85459c]
  - @transloadit/node@6.0.1

## 0.6.0

### Minor Changes

- 3b4db64: Correct Assembly response readers to preserve numeric State/XPSubject metadata, repeated date tags and null uploaded-file extensions already emitted by the API. Read nonempty future Assembly error codes without confusing the closed known-code inventory with the public response contract; terminal-error helpers now recognize those responses.

  These corrections widen exported response types. Consumers must handle numeric metadata, arrays of date values, nullable uploaded-file extensions and unknown error strings. The MCP server and notification relay follow the corrected response types in pre-1.0 minor releases; the relay publicly exports its AssemblyResponse alias. See the [Assembly response migration guide](https://github.com/transloadit/node-sdk/blob/main/docs/monorepo-architecture.md#assembly-response-migration) for the affected fields and narrowing rules.

### Patch Changes

- 8d768d6: Refresh Robot schemas and documentation from alphalib, including Google image seed guidance,
  Google Storage permissions, crop fallback metadata, HTTP import URL boundaries, and AI Chat model
  support and exact optional input types. Accept the new GOOGLE_STORE_ACCESS_DENIED and
  DAM_STORAGE_UNAVAILABLE Assembly errors without expanding the SDK's operator dependencies.
- Updated dependencies [3b4db64]
- Updated dependencies [8d768d6]
  - @transloadit/node@6.0.0

## 0.5.1

### Patch Changes

- 938c4b1: Prepare the plugin manifests, the MCP Registry entry and the result widget for the ChatGPT and
  Claude directories.

  - `plugin.json` and `.codex-plugin/plugin.json` link the terms of service page that exists
    (`/legal/terms-of-service/`), add a support URL, use a subtitle of at most 30 characters, ship
    square icons, list capabilities and three starter prompts, and no longer mention pricing.
    `plugin.json` also carries the review test cases and release notes for OpenAI's submission.
  - `server.json` no longer declares an `Authorization` header on the hosted remote, so registry
    listings stop asking for a token; OAuth clients find sign-in through the `401` challenge. It adds
    a square icon and says the server connects with OAuth.
  - The result widget declares `_meta["openai/widgetDomain"]`, which ChatGPT requires for a public
    listing. It defaults to `https://transloadit.com` and is set with `TRANSLOADIT_MCP_WIDGET_DOMAIN`
    or `widgetDomain`. `ui.domain` stays unset, so Claude keeps rendering the widget.
  - The widget lists its result origins and the Console origin as ChatGPT `redirect_domains`, so
    download and Console links open from ChatGPT, and opens them without an appended `redirectUrl`.
  - `TRANSLOADIT_MCP_RESULT_DOMAINS` and `resultDomains` accept exact origins such as
    `https://tmp-us-east-1.transloadit.net` and drop a trailing slash or path. A value that is not
    an http(s) origin now stops the server at startup instead of ending up in the widget's CSP.

## 0.5.0

### Minor Changes

- 8b0c308: Let MCP clients connect to the hosted server by URL and satisfy the ChatGPT plugin and Claude
  connector requirements.

  - Hosted mode (`TRANSLOADIT_MCP_RESOURCE_METADATA_URL`) requires `TRANSLOADIT_MCP_UPSTREAM_SECRET`
    and refuses to start without it, so a missing production secret fails the deploy's health check
    instead of every authenticated tool call.
  - Hosted mode (`TRANSLOADIT_MCP_RESOURCE_METADATA_URL`): unauthenticated requests get a `401` with
    `WWW-Authenticate: Bearer resource_metadata="…"`, browser Origins are limited to ChatGPT, Claude,
    Transloadit and loopback (overridable with `allowedOrigins`), and the server card advertises
    OAuth. Self-hosted `TRANSLOADIT_MCP_TOKEN` behavior is unchanged.
  - Every tool carries a title, `readOnlyHint`/`destructiveHint`/`openWorldHint`/`idempotentHint`
    annotations (only Assembly creation is destructive) and per-tool `securitySchemes`, also in
    `_meta.securitySchemes`, that match the deployment: `oauth2` with each tool's full scopes when
    hosted, `noauth` where the server holds an Auth Key or a tool needs no account. Auth failures return `isError` results with
    `_meta["mcp/www_authenticate"]` so hosts show their account-linking UI.
  - Behavior change for self-hosted servers without credentials: account tools now return an
    `isError` result with `mcp_missing_auth` and a hint naming `TRANSLOADIT_KEY`/`TRANSLOADIT_SECRET`
    (`transloadit_list_templates` no longer adds an empty `templates` list to that error).
  - Behavior change for Express mounts: explicit `allowedOrigins` are now enforced by the router
    (wildcards `*.` and `:*` supported) even without DNS rebinding protection, so other browser
    Origins get HTTP 403 and allowed ones receive CORS headers.
  - `transloadit_create_assembly` with `expected_uploads` returns `upload_instructions`: per file the
    tus endpoint, metadata and a credential-free `curl` command (tus creation-with-upload), so agents
    can upload files that exist only in their sandbox, then call `transloadit_wait_for_assembly`.
    `expected_uploads` now accepts at most 100; larger values are rejected before an Assembly is
    created.
  - New `transloadit_get_profile` tool (`_meta["openai/profile"]`) returns the Workspace behind the
    credentials for multi-account hosts.
  - `transloadit_create_assembly` accepts ChatGPT-attached files through `attachments`
    (`_meta["openai/fileParams"]`), mapped onto the existing URL-input path.
  - MCP Apps result widget `ui://transloadit/assembly-result` with previews, download links and a
    Save as Template shortcut, linked from the Assembly tools with `_meta.ui.resourceUri`.
  - `plugin.json`, `mcp.json` and `.codex-plugin/plugin.json` describe the ChatGPT and Codex plugin.
  - Hosted mode serves JSON responses and turns an upstream rejection of the forwarded token into
    HTTP 401 (`invalid_token`) or 403 (`insufficient_scope` with the tool's scopes), so OAuth clients
    refresh or re-scope instead of retrying a dead token.
  - Request bodies are capped (1 MiB hosted, 10 MiB self-hosted, `maxRequestBodyBytes`) and larger
    ones get HTTP 413 without being buffered. URL inputs the server downloads are capped
    (`maxUrlDownloadBytes`, `urlDownloadTimeoutMs`), and hosted tokens are checked before downloading.
  - Hosted mode also challenges bare `GET /mcp` probes (Codex discovers OAuth from them); CORS now
    allows `Mcp-Protocol-Version` so browser hosts can connect.
  - Self-hosted servers sign with `TRANSLOADIT_SIGNATURE_ALGORITHM` (`sha1`, `sha256` or `sha384`),
    so Console keys that require `sha256` work; mismatches return an actionable
    `mcp_invalid_signature` hint.
  - The widget speaks the MCP Apps `2026-01-26` handshake (`appInfo`), shows failed tool calls, and
    allows `https://*.r2.dev` result URLs; `TRANSLOADIT_MCP_RESULT_DOMAINS` overrides its CSP.

### Patch Changes

- Updated dependencies [8b0c308]
  - @transloadit/node@5.2.0

## 0.4.2

### Patch Changes

- c8d9b31: Accept both steps-only JSON and a wrapper containing only `steps` in `assemblies create --steps`. Reject other wrapper properties instead of silently discarding them. Preserve the final newline in files rewritten by `assemblies lint --fix` without adding blank lines on repeated fixes, and document the `run` and `assembly-instructions compile` commands.

  Limit API signatures to the supported SHA-1, SHA-256, and SHA-384 algorithms in the CLI and shared utilities. Unsupported algorithms such as SHA-512 now fail locally in `signParams`, `signParamsSync`, and SDK signature generation, and are rejected by `verifyWebhookSignature`; SHA-512 remains available for file hashes. Release the MCP server and `transloadit` CLI alongside the Node SDK.

- Updated dependencies [c8d9b31]
  - @transloadit/node@5.1.0

## 0.4.1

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

- Updated dependencies [dc7d42d]
  - @transloadit/node@5.0.1

## 0.4.0

### Minor Changes

- ba9299f: Accept current and historical API responses without discarding reserved uploads, numeric metadata,
  or structured diagnostics. Update Robot schemas and input linting, including `/http/request`,
  storage asset metadata, and the complete runtime error-code inventory. Correct generated
  input/output types and preserve parameter help, boolean transformations, and omitted options
  across Zod 3 and Zod 4.

  Breaking schema changes: Assembly URLs and identity fields can be null, upload entries can be
  reservations with missing metadata, and metadata and stored error reasons accept additional value
  types. Narrow these values before using them. Robot metadata removes legacy billing fields and
  changes `example_code` to `unknown`. Update `image-manipulation` category filters to
  `image-processing` in the SDK and MCP Robot-list tool. See the SDK README’s “Migrating Assembly and
  Robot schema consumers” section for details.

  `ApiError.reason` keeps its `string | undefined` contract. The new `rawReason` property preserves
  the original diagnostic value, including structured reasons.

  `/ai/chat` model interpolation now requires a whole-value expression such as `${fields.model}`;
  partial expressions such as `openai/${fields.model}` are rejected, matching the API. Supply the
  complete provider/model value in the referenced variable instead. Model validation exposes a
  finite enum, and the exported model-capability registry is read-only and frozen at the top level.

  Zod 4 interpolation defaults now return `ZodPrefault`: update `ZodDefault` type/instance checks,
  use `.unwrap()` instead of `.removeDefault()`, and add `{ io: 'input' }` to existing JSON Schema
  conversion options to retain input defaults. `interpolateRecursive()` now requires
  classic `zod/v4` schemas rather than core or Mini schemas. See the Zod package README for migration
  examples and JSON Schema conversion limits.

### Patch Changes

- Updated dependencies [ba9299f]
  - @transloadit/node@5.0.0

## 0.3.34

### Patch Changes

- 10febdc: Restrict MCP file inputs to base64 and URLs, and require public HTTP(S) targets for server-side
  downloads. Local filesystem path inputs are no longer supported in hosted or self-hosted MCP;
  upload local files with `npx -y @transloadit/node upload` instead.

  Validate Assembly references and resolve them through the configured API endpoint so MCP callers
  cannot redirect authenticated status, wait, or resume requests to arbitrary hosts. Resume uploads
  from public URL inputs without requiring the original Assembly Instructions.

  Add the SDK's `followRedirects` option (defaulting to `true`) and disable API redirects in MCP,
  including responses for Assemblies configured with `redirect_url`.

- b1fb7d3: Default image generation to OpenAI Images 2.5 Flare and expose Images 2.5 Sunburst as an explicit precision option. Existing explicit OpenAI and Google model selections are preserved. Add Claude Opus 5.5 image/PDF capabilities to the shared Robot schemas while retaining Opus 5 and Fable 5.1.
- be56c7f: Request server-generated image placeholders with `storeImage(..., { placeholder: 'blur' })`
  or `storage store --placeholder blur`, without adding a native image decoder to the SDK.
  Extraction is optional and best-effort; successful extraction adds metadata usage equal to 20%
  of the file's bytes. Omission performs no extraction.

  Preserve `thumbhash` and `has_alpha` in Storage receipts, native asset reads, Assembly recovery,
  batch results and catalog sync. Viewer remains alpha and accepts server alpha metadata as well
  as older `hasAlpha` catalogs. Private request-authorized delivery still omits inline preview pixels.
  Hashed upload replays never overwrite or re-upload an image to generate missing metadata.

  Release MCP alongside the SDK to keep its validated dependency versions aligned.

- Updated dependencies [10febdc]
- Updated dependencies [b1fb7d3]
- Updated dependencies [be56c7f]
  - @transloadit/node@4.14.0

## 0.3.33

### Patch Changes

- 38492fe: Remove Sharp from automatic SDK installation and the ordinary import graph, fixing the 4.13.0
  Supabase Edge bundle-size regression. Ordinary uploads and verified Storage receipts no longer
  decode images locally. Existing blur hashes remain usable.

  `storeImage()` and `storage store` no longer generate new blur hashes. Image uploads and
  server-verified dimensions are unchanged; receipts without hashes render without a blur background.

- Updated dependencies [38492fe]
  - @transloadit/node@4.13.1

## 0.3.32

### Patch Changes

- a2c5dd7: Require Node 20.10.0+ for JSON import attributes and composed AbortSignal cancellation. Logout
  only forgets imported and legacy application keys unless revocation is explicitly requested
  with `--revoke`.

  Add `getStoredAssemblyResults()` for verified completed batches of any retained media, with
  Assembly/step/result/input provenance. Add native `moveStoredAsset()` / `deleteStoredAsset()`;
  moves return the canonical transaction snapshot and preserve existing references.
  `getStoredAssetUrl()` signs exact original bytes through `builtin/storage-serve@0.0.3`, with an
  optional safe Unicode attachment filename and a bounded, cache-rotated lifetime. Requires a
  backend with that Built-in and canonical native mutation responses.

  Add `client.storeImage(filePath, { path })` for one original Storage image without overwriting.
  Stream the input checksum and verify the completed receipt's path, asset ID, stored bytes and
  EXIF-oriented display dimensions. Community-plan transformations may change the stored size/MD5;
  return authoritative result metadata and expose the input comparison through `onReceipt`.
  The CLI warns about changed bytes, saves the receipt and adds bounded debug diagnostics.
  Return typed metadata suitable for saving and rendering without another lookup. Preserve Assembly
  upload progress, cancellation and errors; receipt validation after a write is not a rollback.

  Add `transloadit storage store <file> <path>` using the CLI's existing
  Assembly credentials. Atomically append keyed receipts, preserve previous data on failures and
  reject concurrent writers, then print a ready-to-render Image storage snippet.
  Add `storage store --hashed` for content-addressed filenames: eight MD5 hex digits before the
  extension, with catalog keys, generated types and JSX following the stored path. Retain the local
  filename as `source`; reuse matching full-checksum/size receipts without uploading. Never overwrite
  a hash conflict. Document native catalog recovery in the image reference.
  When receipt validation fails after writing, print the destination and Assembly ID for recovery.
  Point to list/sync, not overwrite or another upload. Report pending browser approval every minute.
  Document npm-first onboarding, browser signup and free-plan watermark behavior.
  Keep receipts-file filesystem errors distinct from JSON validation failures, with the file path.
  Retain a completed temporary catalog on local replacement failures, print the verified receipt,
  and preserve an existing catalog's permissions.

  Add `getStoredImageReceipt({ assemblyId, expected })` to recover the same verified metadata after
  a trusted upload notification or a local file error. Add explicit `store --overwrite` and
  read-scoped `storage ls <prefix>`; overwriting is never implicit.

  Add `storage receipts sync <prefix> --receipts images.json` to recover rendering metadata from
  signed, bounded native catalog pages without per-file HEAD requests, an Assembly or an original
  download. Recover canonical Workspace, asset ID, retained version ID, current path, dimensions,
  MIME and available checksums. Share
  atomic receipt-file writes and credential-bound endpoint resolution with the existing commands;
  preserve unmatched records and the entire previous file on metadata, listing or write failures.
  Record API provenance for every upload, not only hashed uploads, and on the catalog even when
  publication happens before the first upload. Reject API-environment mismatches
  even when Workspace slugs are identical; a custom delivery host is not an API identity. Recover
  unbound legacy receipts into a separate catalog before reviewing and replacing the old file.
  Recovery records the verified API origin so hashed uploads can be reused without uploading.
  Existing rendering catalogs require this recovery before adopting the version-addressed Viewer.
  Redeploy the application to regenerate private capability-v2 URLs; old capability URLs are not
  accepted by the new handler. New Built-ins select actual retained versions, not arbitrary cache tags.

  Add browser device authorization for `auth login`, with bounded polling, cancellation and
  owner-only credential persistence. Keep `--stdin` for an existing Auth Key, verified by a signed read.
  Keep newly entered credentials independent from project dotenv endpoint settings; save an explicit
  trusted endpoint with the key. Add `image init [--public | --private]`, with
  opt-in private `.env.local` scaffolding via `--write-env`. Never overwrite existing application files.
  Default store/sync catalogs to `transloadit.images.json`. Init writes an empty catalog and a runnable example
  for `app` or `src/app`, preserving existing files. Store prints only the saved path and component
  usage; its snippet-only public/private flags and init's dead next flag are removed. Keep upload
  local placeholders on sync only when the canonical asset ID and version ID still match.

  Rename the unpublished image package to `@transloadit/viewer` and expose `Image` with mutually
  exclusive `storage` and `template` selectors and a separate `workspace` prop. Custom HTTP/S3
  Templates do not require a Storage catalog or inherit its publication policy. Keep credentials
  server-only and authorize the full workspace, Template and path identity for private redirects.

  Consolidate the unpublished Next factories into `createImages`; select `public`, `authorize`,
  or `delivery: 'direct'` explicitly. The authorize overload retains its typed redirect handler.
  Require Next 16.3.3 or newer in the peer range.

  Reuse the login workspace and combined Auth Key for optional env scaffolding without extra prompts.
  Add signed public-prefix declaration, revocation and listing methods with `storage publish`,
  `storage unpublish` and `storage publications`. Public image init declares server policy before writing
  files and explains that already cached public bytes cannot be recalled.

  Preserve the device key's signing algorithm in CLI credentials and subsequent API requests.
  Add `signatureAlgorithm` to SDK client options while retaining the legacy SHA-384 default and
  explicit per-call overrides. Init's env setup uses the saved key/workspace/endpoint together,
  independently of stale project or shell credentials. Public/private Template overrides are separate.

  Public init stores workspace and published prefixes in the committed catalog, with no app env file.
  Require public/private intent and bind Storage operations to the selected key's verified workspace.
  Support multi-file store, auth status and server-side auth logout before removing credentials.
  Infer allowed directories from
  public policy even with an empty catalog, and accepts a missing trailing slash. Storage commands
  report the winning credential source without showing credentials; store prints constrained JSX
  bounded to the receipt width. Login makes a bounded read-only Storage policy preflight and gives
  Console advice when unavailable. Keep the image quickstart concise and ship its detailed reference.

- a2c5dd7: Include the Transloadit Storage import and store Robots in the offline catalog and generated
  instructions, and type the optional `asset_id` in Assembly results. Recognize Storage import/store
  error codes in response validation and terminal-status helpers, preserving API errors while polling.
  Sync the canonical `recursive` option for Storage folder imports into the offline linter and
  generated instructions without adding SDK-only schema fields.
- Updated dependencies [a2c5dd7]
- Updated dependencies [a2c5dd7]
- Updated dependencies [a2c5dd7]
- Updated dependencies [a2c5dd7]
  - @transloadit/node@4.13.0

## 0.3.31

### Patch Changes

- 5fe9706: Support GPT-6 Astra and Claude Fable 5.1, and use Astra for automatic chat and assembly-instruction compilation. Assembly compilation retains medium reasoning effort. Existing model identifiers remain supported.
- Updated dependencies [5fe9706]
  - @transloadit/node@4.12.0

## 0.3.30

### Patch Changes

- 76fa652: Stop recommending the retired `builtin/serve-preview` Template for URL inputs.

## 0.3.29

### Patch Changes

- c4cdc23: Update Robot schemas and Assembly status types with the latest supported parameters, formats,
  validation, and status fields.
- 507ec7f: Use GPT-5.6 Sol for OpenAI defaults, Claude Fable 5 for general Anthropic defaults, and Claude
  Sonnet 5 for image descriptions. Keep end-user Assembly Instructions compilation at medium
  reasoning for responsive generation.
- Updated dependencies [c4cdc23]
- Updated dependencies [507ec7f]
  - @transloadit/node@4.11.1

## 0.3.28

### Patch Changes

- c2de344: Release mcp-server and transloadit alongside @transloadit/node.
- Updated dependencies [c2de344]
  - @transloadit/node@4.11.0

## 0.3.27

### Patch Changes

- 9cf7aea: Handle tus upload failures without leaving duplicate internal promises unhandled.
- Updated dependencies [9cf7aea]
  - @transloadit/node@4.10.8

## 0.3.26

### Patch Changes

- f2abe56: Sync robot and assembly status schemas with the latest Transloadit API definitions.
- Updated dependencies [f2abe56]
  - @transloadit/node@4.10.7

## 0.3.25

### Patch Changes

- 910b6d0: Refresh generated Transloadit Robot schemas and shared assembly types from alphalib, including `/document/extract`, FFmpeg v8 stack support, and the latest speech transcription provider defaults.
- Updated dependencies [910b6d0]
  - @transloadit/node@4.10.6

## 0.3.24

### Patch Changes

- 76a51df: Add a `speech transcribe` CLI intent for one-off audio and video transcription.
- Updated dependencies [76a51df]
  - @transloadit/node@4.10.5

## 0.3.23

### Patch Changes

- f2a68fb: Refresh repository dependencies for the Node SDK, the legacy `transloadit` wrapper, and the
  validated MCP server release line.

  This release folds in broad tooling and package updates, security and transitive lockfile refreshes,
  and the test-only replacement of the obsolete `temp` helper with native Node temporary-file APIs.
  `got` and `zod` remain on their current major versions because their latest releases require
  follow-up migration work.

- Updated dependencies [f2a68fb]
  - @transloadit/node@4.10.4

## 0.3.22

### Patch Changes

- 776932f: Release the latest alphalib robot schema sync.

  This updates generated Robot and assembly-status schemas, the public TypeScript type package, and
  the Zod schema package so SDK, CLI, MCP, and schema consumers all see the same validated Transloadit
  API surface.

- Updated dependencies [776932f]
  - @transloadit/node@4.10.3

## 0.3.21

### Patch Changes

- 61a9234: Release the Node SDK, the legacy `transloadit` wrapper, and the validated MCP server together after
  the latest security-maintenance batch.

  This release includes lockfile updates for the `ip-address`, `minimatch`, and `brace-expansion`
  advisories, and the CI coverage-publishing guard that lets Dependabot E2E checks pass when the
  private coverage repository key is unavailable.

- Updated dependencies [61a9234]
  - @transloadit/node@4.10.2

## 0.3.20

### Patch Changes

- e832510: Refresh Node SDK and CLI dependencies, removing unused AWS SDK packages from the published dependency tree while keeping existing API behavior unchanged.
- Updated dependencies [e832510]
  - @transloadit/node@4.10.1

## 0.3.19

### Patch Changes

- 153674b: Add an `image upscale` intent command that wires up the `/image/upscale` Robot for AI image
  upscaling. Flags `--model` (`nightmareai/real-esrgan` by default, plus `tencentarc/gfpgan` and
  `sczhou/codeformer`), `--scale` (2 or 4), and `--face-enhance` are derived from the robot schema.
- Updated dependencies [153674b]
  - @transloadit/node@4.10.0

## 0.3.18

### Patch Changes

- 06fb294: Document and test `gpt-image-2` support in the image generation intent flow.
- Updated dependencies [06fb294]
  - @transloadit/node@4.9.1

## 0.3.17

### Patch Changes

- a6b4233: Add an `image merge` intent command that wires up the `/image/merge` Robot's new `polaroid-stack`
  and `mosaic` collage effects alongside the classic spritesheet modes. Also syncs the updated
  `/image/merge` schema from alphalib.
- Updated dependencies [a6b4233]
  - @transloadit/node@4.9.0

## 0.3.16

### Patch Changes

- f79d2d0: Improve `assemblies create` timeout diagnostics by including the assembly URL when available and
  stabilize the CLI watch-mode test coverage around concurrent assembly updates.
- Updated dependencies [f79d2d0]
  - @transloadit/node@4.8.3

## 0.3.15

### Patch Changes

- 4a63ff7: Improve intent output defaults by inferring local output paths when `--output` is omitted and standardizing intent docs on `--output, -o`.
- Updated dependencies [4a63ff7]
  - @transloadit/node@4.8.2

## 0.3.14

### Patch Changes

- cd662b0: Serve Streamable HTTP MCP requests statelessly so hosted deployments keep working behind non-sticky load balancing while preserving isolated transport instances per request.

## 0.3.13

### Patch Changes

- 28f1a43: Add home-credentials CLI support and release the MCP server alongside the updated Node package.
- Updated dependencies [28f1a43]
  - @transloadit/node@4.8.1

## 0.3.12

### Patch Changes

- aa91113: Add input-guided `image generate` intent support, default image generation to
  `google/nano-banana-2`, and document multi-image prompting by filename.
- Updated dependencies [aa91113]
  - @transloadit/node@4.8.0

## 0.3.11

### Patch Changes

- b716069: Release the alphalib sync from #370 through npm.

  This updates the Node SDK's generated alphalib robot and template types to match the latest sync,
  including new robot schemas and metadata refinements. Release the MCP server alongside it so the
  validated server and SDK surfaces stay aligned.

- Updated dependencies [b716069]
  - @transloadit/node@4.7.7

## 0.3.10

### Patch Changes

- 0702871: Fix "Server already initialized" error when multiple MCP clients connect concurrently. The HTTP and Express handlers now create a new transport + server pair per session instead of sharing a single transport instance.

## 0.3.9

### Patch Changes

- 377bf31: Raise default listRobots limit from 20 to 200 so agents see all robots in one call
- Updated dependencies [377bf31]
  - @transloadit/node@4.7.5

## 0.3.8

### Patch Changes

- 997b917: Add Dockerfile and GHCR publishing workflow

## 0.3.7

### Patch Changes

- 5a07c08: Return friendly 200 JSON for bare GET health probes instead of 406

  Directory crawlers (Glama, uptime monitors) probe MCP endpoints with a plain GET without the required `Accept: text/event-stream` header. Previously this reached the MCP SDK transport which returned an opaque 406 "Not Acceptable". Now the HTTP handler intercepts these non-MCP GETs and returns a `{"name":"Transloadit MCP Server","status":"ok","docs":"..."}` response. Real MCP clients always include the SSE Accept header and are unaffected.

## 0.3.6

### Patch Changes

- Add mcpName field and server.json manifest for Official MCP Registry publishing

## 0.3.5

### Patch Changes

- ddf13ec: Export `./server-card` subpath so consumers can cleanly import `buildServerCard`

## 0.3.4

### Patch Changes

- e11f29f: Fix MCP server card schema and add coverage for `/.well-known/mcp/server-card.json`.

## 0.3.3

### Patch Changes

- 753f76d: Release @transloadit/mcp-server in lockstep when @transloadit/node is updated.
- Updated dependencies [753f76d]
  - @transloadit/node@4.7.4

## 0.3.2

### Patch Changes

- 7b41cb1: Add npm keywords for discoverability.

## 0.3.1

### Patch Changes

- ee1edb7: Improve builtin template discoverability by adding actionable hints to MCP errors and warnings.
- Updated dependencies [ee1edb7]
  - @transloadit/node@4.7.1

## 0.3.0

### Minor Changes

- d045c39: Add token-efficient robot documentation helpers:

  - `transloadit docs robots list|get` CLI commands for offline robot discovery and full docs.
  - `getRobotHelp()` supports `detailLevel: "full"` and exports `isKnownRobot()`.
  - MCP tool `transloadit_get_robot_help` returns full docs and supports requesting multiple robots.

### Patch Changes

- Updated dependencies [d045c39]
  - @transloadit/node@4.6.0

## 0.2.2

### Patch Changes

- 2631623: Allow overriding the Transloadit-Client header and set MCP server requests to its own client name.
- 2631623: Allow appending a client header suffix via TRANSLOADIT_CLIENT_SUFFIX.
- Updated dependencies [2631623]
  - @transloadit/node@4.5.1

## 0.2.1

### Patch Changes

- 56ada34: Document MCP client tool allowlists and keep verification tooling aligned.

## 0.2.0

### Minor Changes

- a5548db: Fetch builtin templates from the API and remove bundled builtin template data.

### Patch Changes

- a5548db: Add MCP client setup docs and a local verification script.
- Updated dependencies [a5548db]
  - @transloadit/node@4.5.0

## 0.1.0

### Minor Changes

- b7795dd: Add Prometheus-compatible metrics endpoint support.

## 0.0.3

### Patch Changes

- 51661f7: Add TRANSLOADIT_ENDPOINT support, make the CLI binary executable, and refresh MCP auth docs.

## 0.0.2

### Patch Changes

- 7128db8: Add a package README so npm shows MCP usage details.

## 0.0.1

### Patch Changes

- 065df19: Add sev-logger based logging with redaction for MCP server, and improve input handling with trusted assembly URLs and configurable URL download restrictions.
- Updated dependencies [065df19]
  - @transloadit/node@4.3.1
