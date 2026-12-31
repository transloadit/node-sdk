# @transloadit/zod

## 7.9.0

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

## 7.8.0

### Minor Changes

- 008e261: Contract: sync the Builtin Template catalog from [API2 #11913](https://github.com/transloadit/api2/pull/11913). The generated types expose `BuiltinSlug`, and the Zod package entry points expose the catalog and its selector helpers.

## 7.7.0

### Minor Changes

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

## 7.6.0

### Minor Changes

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

## 7.5.0

### Minor Changes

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

## 7.4.0

### Minor Changes

- aa02b8d: Contract: sync the Builtin Template summaries from API2 (transloadit/api2#10406). Builtin catalog
  items parse the optional `summary` that `listTemplates({ include_builtin: 'exclusively-all' })`
  returns, and `mcpBuiltinTemplateSummaries` exports the same summaries for the MCP-approved
  Builtins, keyed like `mcpBuiltinTemplateManifest`.

## 7.3.0

### Minor Changes

- bcbd703: Contract: add the `input_url` Assembly parameter (transloadit/api2#10292), which imports one or more URLs as the input files of a Builtin Template selected with `template_id`, and share the Builtins that accept it with the MCP Builtin manifest.

## 7.2.0

### Minor Changes

- f5f1a91: Contract: sync Robot schemas from API2 (transloadit/api2#10052, transloadit/api2#10100, transloadit/api2#10103, transloadit/api2#10115, transloadit/api2#10159).

  Add the optional Cloudflare R2 `session_token` parameter. Carry the reviewed temporary-credential guidance, bounded HTML-to-PDF readiness description, HDR overlay behavior, provider-catalog cleanup, and video-generation compatibility-window guidance. Existing instruction field types and parse-time defaults are preserved.

## 7.1.1

### Patch Changes

- c755cd1: Document how SDK exports follow strict SemVer while API contract types and schemas follow API2
  in minor releases, with guidance on dependency ranges and narrowing parsed output.

## 7.1.0

### Minor Changes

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

## 7.0.0

### Major Changes

- 283922a: Refresh Robot schemas from API2 and register `/document/extract` so Assembly Instructions lint clean through the SDK and MCP server. Regenerate the SDK Robot registry during builds to keep new schemas registered, and align the Tigris metadata keys with API2.

  In `@transloadit/zod`, replace `robotsMeta.tigrisImport` and `robotsMeta.tigrisStore` with `robotsMeta.tigrisImportMeta` and `robotsMeta.tigrisStoreMeta`. This metadata API change requires a major release of that package; the other packages receive patch updates.

## 6.0.0

### Major Changes

- 3b4db64: Correct Assembly response readers to preserve numeric State/XPSubject metadata, repeated date tags and null uploaded-file extensions already emitted by the API. Read nonempty future Assembly error codes without confusing the closed known-code inventory with the public response contract; terminal-error helpers now recognize those responses.

  These corrections widen exported response types. Consumers must handle numeric metadata, arrays of date values, nullable uploaded-file extensions and unknown error strings. The MCP server and notification relay follow the corrected response types in pre-1.0 minor releases; the relay publicly exports its AssemblyResponse alias. See the [Assembly response migration guide](https://github.com/transloadit/node-sdk/blob/main/docs/monorepo-architecture.md#assembly-response-migration) for the affected fields and narrowing rules.

### Patch Changes

- 8d768d6: Refresh Robot schemas and documentation from alphalib, including Google image seed guidance,
  Google Storage permissions, crop fallback metadata, HTTP import URL boundaries, and AI Chat model
  support and exact optional input types. Accept the new GOOGLE_STORE_ACCESS_DENIED and
  DAM_STORAGE_UNAVAILABLE Assembly errors without expanding the SDK's operator dependencies.

## 5.0.1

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

## 5.0.0

### Major Changes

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

## 4.5.0

### Minor Changes

- be56c7f: Request server-generated image placeholders with `storeImage(..., { placeholder: 'blur' })`
  or `storage store --placeholder blur`, without adding a native image decoder to the SDK.
  Extraction is optional and best-effort; successful extraction adds metadata usage equal to 20%
  of the file's bytes. Omission performs no extraction.

  Preserve `thumbhash` and `has_alpha` in Storage receipts, native asset reads, Assembly recovery,
  batch results and catalog sync. Viewer remains alpha and accepts server alpha metadata as well
  as older `hasAlpha` catalogs. Private request-authorized delivery still omits inline preview pixels.
  Hashed upload replays never overwrite or re-upload an image to generate missing metadata.

  Release MCP alongside the SDK to keep its validated dependency versions aligned.

### Patch Changes

- b1fb7d3: Default image generation to OpenAI Images 2.5 Flare and expose Images 2.5 Sunburst as an explicit precision option. Existing explicit OpenAI and Google model selections are preserved. Add Claude Opus 5.5 image/PDF capabilities to the shared Robot schemas while retaining Opus 5 and Fable 5.1.

## 4.4.1

### Patch Changes

- a2c5dd7: Include the Transloadit Storage import and store Robots in the offline catalog and generated
  instructions, and type the optional `asset_id` in Assembly results. Recognize Storage import/store
  error codes in response validation and terminal-status helpers, preserving API errors while polling.
  Sync the canonical `recursive` option for Storage folder imports into the offline linter and
  generated instructions without adding SDK-only schema fields.

## 4.4.0

### Minor Changes

- 5fe9706: Support GPT-6 Astra and Claude Fable 5.1, and use Astra for automatic chat and assembly-instruction compilation. Assembly compilation retains medium reasoning effort. Existing model identifiers remain supported.

## 4.3.5

### Patch Changes

- c4cdc23: Update Robot schemas and Assembly status types with the latest supported parameters, formats,
  validation, and status fields.
- 507ec7f: Use GPT-5.6 Sol for OpenAI defaults, Claude Fable 5 for general Anthropic defaults, and Claude
  Sonnet 5 for image descriptions. Keep end-user Assembly Instructions compilation at medium
  reasoning for responsive generation.

## 4.3.4

### Patch Changes

- f2abe56: Sync robot and assembly status schemas with the latest Transloadit API definitions.

## 4.3.3

### Patch Changes

- 910b6d0: Refresh generated Transloadit Robot schemas and shared assembly types from alphalib, including `/document/extract`, FFmpeg v8 stack support, and the latest speech transcription provider defaults.

## 4.3.2

### Patch Changes

- 776932f: Release the latest alphalib robot schema sync.

  This updates generated Robot and assembly-status schemas, the public TypeScript type package, and
  the Zod schema package so SDK, CLI, MCP, and schema consumers all see the same validated Transloadit
  API surface.

## 4.3.1

### Patch Changes

- e832510: Refresh runtime dependencies used by the relay and Zod helper packages.

## 4.3.0

## 4.2.0

## 4.1.9

## 4.1.8

### Patch Changes

- 10ac3f2: Add assembly URL parsing + stage helpers to the shared schema exports.

## 4.1.7

## 4.1.6

### Patch Changes

- 0f24238: Ensure packages build dist assets during publish.

## 4.1.5

### Patch Changes

- 0318b97: Add assembly status helpers and expand busy status codes for consistent terminal checks.

## 4.1.4

### Patch Changes

- Sync alphalib schema updates (ai-chat robot, new file-filter operators, updated assembly status codes).

## 4.1.3

### Patch Changes

- Publish initial patch releases for the split packages and legacy wrapper.

## 4.1.3

### Patch Changes

- f989dc1: chore: align workspace packages for upcoming monorepo releases
