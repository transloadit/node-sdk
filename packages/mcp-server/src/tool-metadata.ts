import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'

import {
  assemblyFileGuidance,
  builtinShortcuts,
  describeBuiltinShortcut,
} from './builtin-shortcuts.ts'
import { assemblyResultWidgetUri } from './ui/assembly-result-widget.ts'

/** Auth Key scopes the hosted tools need; mirrors API2's `safeMcpScopes` allowlist. */
export const mcpScopes = {
  assembliesRead: 'assemblies:read',
  assembliesWrite: 'assemblies:write',
  templatesRead: 'templates:read',
} as const

/**
 * Auth Key scopes of the File Library Portal tools. Hosted MCP tokens cannot carry them, so these
 * tools are only registered on servers that sign with their own Auth Key or a forwarded token.
 */
export const portalScopes = {
  read: 'dam_portals:read',
  write: 'dam_portals:write',
} as const

/** Per-tool security scheme as read by ChatGPT and Claude (MCP draft `securitySchemes`). */
export type ToolSecurityScheme = { type: 'noauth' } | { type: 'oauth2'; scopes: string[] }

export const toolNames = [
  'transloadit_search_docs',
  'transloadit_get_doc',
  'transloadit_lint_assembly_instructions',
  'transloadit_create_assembly',
  'transloadit_get_assembly_status',
  'transloadit_wait_for_assembly',
  'transloadit_list_robots',
  'transloadit_get_robot_help',
  'transloadit_list_templates',
  'transloadit_get_profile',
] as const

/** File Library Portal tools (alpha), registered outside hosted mode only. */
export const portalToolNames = [
  'transloadit_create_portal',
  'transloadit_list_portals',
  'transloadit_get_portal',
  'transloadit_update_portal',
  'transloadit_delete_portal',
  'transloadit_add_portal_files',
  'transloadit_create_portal_link',
  'transloadit_list_portal_links',
  'transloadit_revoke_portal_link',
] as const

export type PortalToolName = (typeof portalToolNames)[number]

export type ToolName =
  | (typeof toolNames)[number]
  | PortalToolName
  | (typeof builtinShortcuts)[number]['name']

export type ToolMetadata = {
  title: string
  description: string
  annotations: ToolAnnotations
  /** `public` tools need no Transloadit account; `account` tools call API2 for the caller. */
  access: 'public' | 'account'
  /** Every Auth Key scope any code path of the tool may need. */
  scopes: string[]
  /** Host-specific `_meta` keys (OpenAI, MCP Apps). `securitySchemes` is mirrored in automatically. */
  meta?: Record<string, unknown>
}

/**
 * How callers authenticate with this deployment, which decides what each tool may honestly
 * declare:
 * - `hosted`: every unauthenticated request gets the OAuth challenge (Claude Code and Codex only
 *   start OAuth on a 401), so even the public tools need an OAuth token.
 * - `server-credentials`: the server signs with its own Auth Key, so no tool needs caller auth.
 * - `caller-credentials`: public tools work anonymously; account tools need a forwarded token.
 */
export type ToolAuthMode = 'hosted' | 'server-credentials' | 'caller-credentials'

export const resolveToolAuthMode = (options: {
  resourceMetadataUrl?: string
  authKey?: string
  authSecret?: string
}): ToolAuthMode => {
  if (options.resourceMetadataUrl) return 'hosted'
  if (options.authKey && options.authSecret) return 'server-credentials'
  return 'caller-credentials'
}

/** The `securitySchemes` a tool declares in the given deployment mode. */
export const resolveSecuritySchemes = (
  metadata: ToolMetadata,
  mode: ToolAuthMode,
): ToolSecurityScheme[] => {
  if (mode === 'server-credentials') return [{ type: 'noauth' }]
  if (mode === 'caller-credentials' && metadata.access === 'public') return [{ type: 'noauth' }]
  return [{ type: 'oauth2', scopes: metadata.scopes }]
}

const readOnly: ToolAnnotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
}

const widgetMeta = {
  ui: { resourceUri: assemblyResultWidgetUri },
  'openai/outputTemplate': assemblyResultWidgetUri,
}

/** Names of the hosted tools whose results render in the Assembly result widget. */
export const widgetToolNames: readonly ToolName[] = [
  'transloadit_create_assembly',
  'transloadit_wait_for_assembly',
  ...builtinShortcuts.map(({ name }) => name),
]

/**
 * Titles, descriptions, annotations, access and scopes for every tool, shared by the live
 * server and the static server card so the two never drift.
 */
const genericToolMetadata: Record<(typeof toolNames)[number], ToolMetadata> = {
  transloadit_search_docs: {
    title: 'Search Transloadit documentation',
    description:
      'Search public Transloadit docs about the API, SDKs, Robots and FAQs when you don’t know the page URL. Pass a query and optionally set section and limit. Returns ranked results with a title, excerpt, section, page URL and Markdown URL for each match.',
    // Fetches are restricted to Transloadit’s own docs origin.
    annotations: readOnly,
    access: 'public',
    scopes: [],
  },
  transloadit_get_doc: {
    title: 'Get Transloadit documentation',
    description:
      'Read a known Transloadit documentation page as Markdown. Set url to a /docs path or transloadit.com documentation URL. Returns document.markdown (up to 15,000 characters by default). Pass document.next_start_index as start_index to continue until it is null.',
    annotations: readOnly,
    access: 'public',
    scopes: [],
  },
  transloadit_lint_assembly_instructions: {
    title: 'Lint Assembly Instructions',
    description:
      'Check Assembly Instructions before running them, without creating an Assembly. Pass complete instructions with Template and replay overrides merged. The linter does not resolve template_id. Returns status and linting_issues with paths, messages and severities. Set return_fixed to request normalized_instructions.',
    annotations: readOnly,
    access: 'public',
    scopes: [],
  },
  transloadit_create_assembly: {
    title: 'Create or resume an Assembly',
    description: `Create an Assembly from instructions with custom steps or a template_id. Pass assembly_url to resume uploads. Export Steps can overwrite files. ${assemblyFileGuidance}`,
    annotations: {
      readOnlyHint: false,
      // Export Robots (/s3/store, /google/store, …) can overwrite files at the destination, so
      // hosts should confirm before running caller-supplied instructions.
      destructiveHint: true,
      idempotentHint: false,
      // URL inputs and /http/import Steps fetch caller-supplied locations.
      openWorldHint: true,
    },
    access: 'account',
    // Reading `template_id` instructions needs templates:read; status polling is public in API2.
    scopes: [mcpScopes.assembliesWrite, mcpScopes.templatesRead],
    meta: {
      ...widgetMeta,
      'openai/fileParams': ['attachments'],
      'openai/toolInvocation/invoking': 'Processing files with Transloadit…',
      'openai/toolInvocation/invoked': 'Transloadit processed the files',
    },
  },
  transloadit_get_assembly_status: {
    title: 'Get Assembly status',
    description:
      'Get a read-only snapshot of an existing Assembly to check progress or retrieve files without polling. Pass assembly_url or a 32-digit hexadecimal assembly_id. Returns the lookup status, the Assembly state in assembly.ok or assembly.error, and available files grouped by Step in assembly.results.',
    annotations: readOnly,
    access: 'account',
    scopes: [mcpScopes.assembliesRead],
    meta: {
      // The result widget calls this through the host to follow a running Assembly. MCP Apps
      // tools are visible to the model and apps by default; ChatGPT needs the explicit opt-in.
      ui: { visibility: ['model', 'app'] },
      'openai/widgetAccessible': true,
      'openai/toolInvocation/invoking': 'Checking the Assembly status…',
      'openai/toolInvocation/invoked': 'Fetched the Assembly status',
    },
  },
  transloadit_wait_for_assembly: {
    title: 'Wait for Assembly completion',
    description:
      'Poll an existing Assembly by assembly_url or assembly_id when you need final results. Polling stops when processing ends, timeout_ms elapses or the server limit is reached (45 seconds by default). Returns assembly, waited_ms and running. If running is true, processing continues and you can wait again.',
    annotations: readOnly,
    access: 'account',
    scopes: [mcpScopes.assembliesRead],
    meta: {
      ...widgetMeta,
      'openai/toolInvocation/invoking': 'Waiting for the Assembly to finish…',
      'openai/toolInvocation/invoked': 'The Assembly finished',
    },
  },
  transloadit_list_robots: {
    title: 'List Transloadit Robots',
    description:
      'Find a Robot for an Assembly Step when you don’t know its name. Filter by category or use search to match names, titles and summaries. Returns a robots array with names, categories and summaries. Pass next_cursor as cursor for the next page.',
    annotations: readOnly,
    access: 'public',
    scopes: [],
  },
  transloadit_get_robot_help: {
    title: 'Get Robot parameter help',
    description:
      'Look up a known Robot’s parameters when writing an Assembly Step. Pass robot_name (such as /image/resize) for a robot object or robot_names for a robots array. Each entry includes a summary, required_params, optional_params and any examples. Batch results list unknown names in not_found. The legacy detail_level is ignored.',
    annotations: readOnly,
    access: 'public',
    scopes: [],
  },
  transloadit_list_templates: {
    title: 'List Templates',
    description:
      'Find a reusable Assembly Template or inspect its Steps without running it. Filter Workspace Templates by keywords or set include_builtin to “exclusively-latest” for the latest Builtins only. Returns templates with IDs, names and available field schemas, plus a total count. Set include_content to include steps.',
    annotations: readOnly,
    access: 'account',
    scopes: [mcpScopes.templatesRead],
    meta: {
      'openai/toolInvocation/invoking': 'Listing Templates…',
      'openai/toolInvocation/invoked': 'Listed Templates',
    },
  },
  transloadit_get_profile: {
    title: 'Get connected Workspace',
    description:
      'Identify the connected Transloadit Workspace when choosing between accounts. Takes no arguments. Returns a stable id and, when available, the Workspace name and nickname (slug).',
    annotations: readOnly,
    access: 'account',
    // The Workspace is read from the latest Assembly, falling back to an owned Template.
    scopes: [mcpScopes.assembliesRead, mcpScopes.templatesRead],
    meta: {
      'openai/profile': true,
    },
  },
}

const portalAlpha = 'File Library Portals are in alpha and may change.'

const portalToolMetadata: Record<PortalToolName, ToolMetadata> = {
  transloadit_create_portal: {
    title: 'Create File Library Portal',
    description: `Create a Portal: a branded web page that shares File Library folders or files with guests outside the Workspace. Pass a title and either folders (always shows their current files) or files (a fixed selection), or neither to add files later. A new Portal is a draft that guests cannot open until it is published; set a password to protect it. Returns the portal with its id, revision and url. ${portalAlpha}`,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    access: 'account',
    scopes: [portalScopes.write],
  },
  transloadit_list_portals: {
    title: 'List File Library Portals',
    description: `List the Workspace’s Portals, up to 200 per page. Returns portals with their id, title, state (draft, published or disabled), url and revision. Pass next_cursor as cursor for the next page until it is null. ${portalAlpha}`,
    annotations: readOnly,
    access: 'account',
    scopes: [portalScopes.read],
  },
  transloadit_get_portal: {
    title: 'Get File Library Portal',
    description: `Read one Portal by portal_id, including whether it has a password, its shared folders and the files guests can see. Returns the portal with its current revision. ${portalAlpha}`,
    annotations: readOnly,
    access: 'account',
    scopes: [portalScopes.read],
  },
  transloadit_update_portal: {
    title: 'Update File Library Portal',
    description: `Change a Portal’s settings, branding or state. Only the fields you pass change. state published opens the Portal to guests, disabled closes it, draft takes it back for editing. Publishing without a password, or removing the password (password: null) of a published Portal, lets anyone with its URL see the shared files, so it is refused unless allow_passwordless is true: only set that when the user explicitly asked for a public Portal. Changing or removing the password signs guests out. Pass revision from your last read to avoid overwriting concurrent changes. ${portalAlpha}`,
    annotations: {
      readOnlyHint: false,
      // Publishing exposes files to guests and a new password signs them out.
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    access: 'account',
    scopes: [portalScopes.write],
  },
  transloadit_delete_portal: {
    title: 'Delete File Library Portal',
    description: `Delete a Portal and all its guest links, so guests can no longer open it. The shared files stay in the File Library. This cannot be undone. Returns the deleted portal_id. ${portalAlpha}`,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    access: 'account',
    scopes: [portalScopes.write],
  },
  transloadit_add_portal_files: {
    title: 'Add files to a File Library Portal',
    description: `Add Workspace files by path to a Portal that shares a selection of files (not folders). Files already in the Portal are skipped; a Portal holds up to 500 files. If the Portal is published, guests see the new files at once. Returns added, duplicates and the updated portal. ${portalAlpha}`,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    access: 'account',
    scopes: [portalScopes.write],
  },
  transloadit_create_portal_link: {
    title: 'Create File Library Portal guest link',
    description: `Create a guest link to a Portal. The returned url opens the Portal without its password for anyone who has it, with the link’s permissions (download, add and modify all default to false), until it expires or is revoked. Treat the url as a secret: hand it only to the people the user named, and do not post it publicly. It is shown only once. ${portalAlpha}`,
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    access: 'account',
    scopes: [portalScopes.write],
  },
  transloadit_list_portal_links: {
    title: 'List File Library Portal guest links',
    description: `List a Portal’s guest links with their id, permissions and expiry, without their secret URLs. Use the id to revoke a link. ${portalAlpha}`,
    annotations: readOnly,
    access: 'account',
    scopes: [portalScopes.read],
  },
  transloadit_revoke_portal_link: {
    title: 'Revoke File Library Portal guest link',
    description: `Revoke a Portal guest link by portal_id and link_id, so its URL stops working at once. Returns the revoked link_id. ${portalAlpha}`,
    annotations: {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: true,
      openWorldHint: false,
    },
    access: 'account',
    scopes: [portalScopes.write],
  },
}

/** Builtins share the Assembly tool's upload/auth/widget metadata and cannot override its Steps. */
export const toolMetadata: Record<ToolName, ToolMetadata> = {
  ...genericToolMetadata,
  ...portalToolMetadata,
  ...Object.fromEntries(
    builtinShortcuts.map(({ id, name, title }) => [
      name,
      {
        ...genericToolMetadata.transloadit_create_assembly,
        title,
        description: describeBuiltinShortcut(id),
        annotations: {
          ...genericToolMetadata.transloadit_create_assembly.annotations,
          destructiveHint: false,
        },
      },
    ]),
  ),
}

/**
 * Short, neutral orientation sent once as the MCP initialize `instructions`. Claude's directory
 * forbids tool descriptions that instruct about other tools, and OpenAI's app review flags
 * server instructions that script multi-tool chains, so neither names a tool sequence. How the
 * tools connect is reported per call, in each result's next_steps.
 */
export const serverInstructions = [
  'Transloadit processes media and documents in Assemblies: encoding video, manipulating images, converting documents, transcribing speech and more.',
  "Each tool's description says what it does. When a dedicated Builtin shortcut tool fits the job, prefer it over writing Assembly Steps by hand.",
  "A result with running: true means the Assembly is still processing. Follow that result's next_steps instead of creating the Assembly again.",
].join('\n\n')

/** `_meta` for `tools/list`: carries `securitySchemes` for hosts that only read `_meta`. */
export const buildToolMeta = (
  metadata: ToolMetadata,
  securitySchemes: ToolSecurityScheme[],
): Record<string, unknown> => ({
  securitySchemes,
  ...metadata.meta,
})
