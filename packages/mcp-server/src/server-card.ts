import type { ToolAnnotations } from '@modelcontextprotocol/sdk/types.js'

import type { TransloaditMcpServerOptions } from './server.ts'
import type { ToolAuthMode, ToolName, ToolSecurityScheme } from './tool-metadata.ts'

import { normalizeObjectSchema } from '@modelcontextprotocol/sdk/server/zod-compat.js'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'
import { LATEST_PROTOCOL_VERSION } from '@modelcontextprotocol/sdk/types.js'

import packageJson from '../package.json' with { type: 'json' }
import { createTransloaditMcpServer, listOwnTools } from './server.ts'
import { resolveSecuritySchemes, resolveToolAuthMode, toolMetadata } from './tool-metadata.ts'

export const serverCardPath = '/.well-known/mcp/server-card.json'

type JsonSchemaObject = Record<string, unknown>

type ServerCardToolDefinition = {
  name: ToolName
  title: string
  description: string
  inputSchema: JsonSchemaObject
  annotations: ToolAnnotations
  securitySchemes: ToolSecurityScheme[]
}

type ServerCardAuthentication = {
  required: boolean
  schemes: string[]
  /** RFC 9728 protected-resource metadata that names the OAuth authorization server. */
  resourceMetadataUrl?: string
}

type ServerCard = {
  $schema: string
  version: string
  protocolVersion: string
  serverInfo: { name: string; title: string; version: string }
  description: string
  documentationUrl: string
  iconUrl: string
  transport: { type: string; endpoint: string }
  authentication?: ServerCardAuthentication
  capabilities: { tools: { listChanged: boolean }; resources?: { listChanged: boolean } }
  tools: ServerCardToolDefinition[]
}

type ServerCardOptions = Pick<
  TransloaditMcpServerOptions,
  'authKey' | 'authSecret' | 'publicOnly' | 'publicDocsSearch' | 'resourceMetadataUrl'
>
type AccountServerCard = ServerCard & {
  capabilities: { resources: { listChanged: boolean } }
}

/**
 * Every tool the server registers, with the static input schema `tools/list` serves before a
 * credential-scoped Builtin catalog narrows the shortcut `fields`. Reading a throwaway server's
 * own registry keeps the card from drifting from the live surface; auth options only change the
 * declared security schemes, so the server is built without them.
 */
const buildTools = (mode: ToolAuthMode, publicDocsSearch?: boolean): ServerCardToolDefinition[] =>
  [
    ...listOwnTools(
      createTransloaditMcpServer({
        publicOnly: mode === 'public-only',
        publicDocsSearch,
      }),
    ),
  ].map(([name, tool]) => {
    const metadata = toolMetadata[name]
    const inputSchema = normalizeObjectSchema(tool.inputSchema)
    if (!inputSchema) throw new Error(`Tool ${name} has no object input schema.`)
    return {
      name,
      title: metadata.title,
      description: metadata.description,
      // Same conversion options as the SDK's own tools/list handler.
      inputSchema: toJsonSchemaCompat(inputSchema, { strictUnions: true, pipeStrategy: 'input' }),
      annotations: { title: metadata.title, ...metadata.annotations },
      securitySchemes: resolveSecuritySchemes(metadata, mode),
    }
  })

export function buildServerCard(
  endpoint: string,
  options?: ServerCardOptions & { publicOnly?: false },
): AccountServerCard
export function buildServerCard(endpoint: string, options: ServerCardOptions): ServerCard
export function buildServerCard(endpoint: string, options: ServerCardOptions = {}): ServerCard {
  const hasCredentials = Boolean(options.authKey && options.authSecret)
  const tools = buildTools(resolveToolAuthMode(options), options.publicDocsSearch)
  // Hosted deployments hand out tokens through OAuth; self-hosted ones accept a static bearer.
  const schemes = options.publicOnly
    ? []
    : options.resourceMetadataUrl
      ? ['oauth2', 'bearer']
      : ['bearer']

  return {
    $schema: 'https://static.modelcontextprotocol.io/schemas/mcp-server-card/v1.json',
    version: '1.0',
    protocolVersion: LATEST_PROTOCOL_VERSION,
    serverInfo: {
      name: 'transloadit-mcp',
      title: 'Transloadit MCP Server',
      version: packageJson.version,
    },
    // No Robot count here: a hand-kept number drifted from the catalog the website publishes.
    description: options.publicOnly
      ? 'Public Transloadit Robot lookups and Assembly Instructions linting.'
      : 'Agent-native media processing with Transloadit Robots: video encoding, image manipulation, document conversion, and more.',
    documentationUrl: 'https://transloadit.com/docs/sdks/mcp-server/',
    iconUrl: 'https://transloadit.com/favicon.ico',
    transport: {
      type: 'streamable-http',
      endpoint,
    },
    authentication: {
      required: !options.publicOnly && !hasCredentials,
      schemes,
      ...(!options.publicOnly && options.resourceMetadataUrl
        ? { resourceMetadataUrl: options.resourceMetadataUrl }
        : {}),
    },
    capabilities: {
      tools: { listChanged: false },
      ...(options.publicOnly ? {} : { resources: { listChanged: false } }),
    },
    tools,
  }
}
