import type { ZodIssue } from 'zod'

import type { OptionalAuthParams } from '../../apiTypes.ts'
import type { CliKeySecretCredentials, ResolvedCliConfig } from '../helpers.ts'
import type { IOutputCtl } from '../OutputCtl.ts'

import process from 'node:process'

import { Command, Option } from 'clipanion'
import { z } from 'zod'

import {
  assemblyAuthInstructionsSchema,
  assemblyInstructionsSchema,
} from '../../alphalib/types/template.ts'
import { mintBearerTokenWithCredentials } from '../../bearerToken.ts'
import { Transloadit } from '../../Transloadit.ts'
import { cliClientName } from '../clientName.ts'
import {
  buildMissingCredentialsMessage,
  cliSignatureAlgorithmSchema,
  formatAPIError,
  readCliInput,
  requireCliCredentials,
  resolveCliConfig,
} from '../helpers.ts'
import { createCliStepsSchema } from '../stepsInput.ts'
import { UnauthenticatedCommand } from './BaseCommand.ts'

type UrlParamPrimitive = string | number | boolean
type UrlParamArray = UrlParamPrimitive[]
type NormalizedUrlParams = Record<string, UrlParamPrimitive | UrlParamArray>

const smartCdnParamsSchema = z
  .object({
    workspace: z.string().min(1, 'workspace is required'),
    template: z.string().min(1, 'template is required'),
    input: z.union([z.string(), z.number(), z.boolean()]),
    url_params: z.record(z.unknown()).optional(),
    expire_at_ms: z.union([z.number(), z.string()]).optional(),
  })
  .passthrough()

const cliSignatureParamsSchema = assemblyInstructionsSchema
  .extend({ auth: assemblyAuthInstructionsSchema.partial().optional() })
  .partial()
  .passthrough()

type CliSignatureParams = z.infer<typeof cliSignatureParamsSchema>

function formatIssues(issues: ZodIssue[]): string {
  return issues
    .map((issue) => {
      const path = issue.path.join('.') || '(root)'
      return `${path}: ${issue.message}`
    })
    .join('; ')
}

function normalizeUrlParam(value: unknown): UrlParamPrimitive | UrlParamArray | undefined {
  if (value == null) return undefined
  if (Array.isArray(value)) {
    const normalized = value.filter(
      (item): item is UrlParamPrimitive =>
        typeof item === 'string' || typeof item === 'number' || typeof item === 'boolean',
    )
    return normalized.length > 0 ? normalized : undefined
  }
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return value
  }
  return undefined
}

function normalizeUrlParams(params?: Record<string, unknown>): NormalizedUrlParams | undefined {
  if (params == null) return undefined
  let normalized: NormalizedUrlParams | undefined
  for (const [key, value] of Object.entries(params)) {
    const normalizedValue = normalizeUrlParam(value)
    if (normalizedValue === undefined) continue
    if (normalized == null) normalized = {}
    normalized[key] = normalizedValue
  }
  return normalized
}

type OutputResult = { ok: true; output: string } | { ok: false; error: string }

type Result<T> = { ok: true; value: T } | { ok: false; error: string }

function parseJsonObject<TSchema extends z.ZodTypeAny>(
  input: string,
  schema: TSchema,
): Result<z.infer<TSchema>> {
  let parsed: unknown
  try {
    parsed = JSON.parse(input)
  } catch (error) {
    return { ok: false, error: `Failed to parse JSON from stdin: ${(error as Error).message}` }
  }

  if (parsed == null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Invalid params provided via stdin. Expected a JSON object.' }
  }

  const parsedResult = schema.safeParse(parsed)
  if (!parsedResult.success) {
    return { ok: false, error: `Invalid params: ${formatIssues(parsedResult.error.issues)}` }
  }

  return { ok: true, value: parsedResult.data }
}

// Core logic for signature generation
function generateSignature(
  input: string,
  credentials: CliKeySecretCredentials,
  algorithm?: string,
  output: Pick<IOutputCtl, 'warn'> = console,
): OutputResult {
  const { authKey } = credentials
  let params: CliSignatureParams

  if (input === '') {
    params = { auth: { key: authKey } }
  } else {
    const parsedResult = parseJsonObject(
      input,
      cliSignatureParamsSchema.extend({
        steps: createCliStepsSchema(output, { previousContract: true }).optional(),
      }),
    )
    if (!parsedResult.ok) {
      return { ok: false, error: parsedResult.error }
    }

    const parsedParams = parsedResult.value
    const existingAuth = parsedParams.auth ?? {}

    params = {
      ...parsedParams,
      auth: {
        ...existingAuth,
        key: authKey,
      },
    }
  }

  const client = new Transloadit(credentials)
  try {
    const signature = client.calcSignature(params as OptionalAuthParams, algorithm)
    return { ok: true, output: JSON.stringify(signature) }
  } catch (error) {
    return { ok: false, error: `Failed to generate signature: ${(error as Error).message}` }
  }
}

// Core logic for Smart CDN URL generation
function generateSmartCdnUrl(
  input: string,
  credentials: { authKey: string; authSecret: string },
): OutputResult {
  const { authKey, authSecret } = credentials

  if (input === '') {
    return {
      ok: false,
      error:
        'Missing params provided via stdin. Expected a JSON object with workspace, template, input, and optional Smart CDN parameters.',
    }
  }

  const parsedResult = parseJsonObject(input, smartCdnParamsSchema)
  if (!parsedResult.ok) {
    return { ok: false, error: parsedResult.error }
  }

  const { workspace, template, input: inputFieldRaw, url_params, expire_at_ms } = parsedResult.value
  const urlParams = normalizeUrlParams(url_params)

  let expiresAt: number | undefined
  if (typeof expire_at_ms === 'string') {
    const parsedNumber = Number.parseInt(expire_at_ms, 10)
    if (Number.isNaN(parsedNumber)) {
      return { ok: false, error: 'Invalid params: expire_at_ms must be a number.' }
    }
    expiresAt = parsedNumber
  } else {
    expiresAt = expire_at_ms
  }

  const inputField = typeof inputFieldRaw === 'string' ? inputFieldRaw : String(inputFieldRaw)

  const client = new Transloadit({ authKey, authSecret })
  try {
    const signedUrl = client.getSignedSmartCDNUrl({
      workspace,
      template,
      input: inputField,
      urlParams,
      expiresAt,
    })
    return { ok: true, output: signedUrl }
  } catch (error) {
    return { ok: false, error: `Failed to generate Smart CDN URL: ${(error as Error).message}` }
  }
}

// Testable helper functions exported for unit tests
export interface RunSigOptions {
  providedInput?: string
  algorithm?: string
}

export interface RunSmartSigOptions {
  providedInput?: string
}

function reportStandaloneCredentialsError(error: string): null {
  console.error(error)
  process.exitCode = 1
  return null
}

function getStandaloneCredentials(): CliKeySecretCredentials | null {
  const credentialsResult = requireCliCredentials()
  if (!credentialsResult.ok) {
    return reportStandaloneCredentialsError(credentialsResult.error)
  }

  return credentialsResult.credentials
}

function getCommandCredentials(output: IOutputCtl): CliKeySecretCredentials | null {
  const credentialsResult = requireCliCredentials()
  if (!credentialsResult.ok) {
    output.error(credentialsResult.error)
    return null
  }

  return credentialsResult.credentials
}

function getCommandConfigWithCredentials(output: IOutputCtl): {
  config: ResolvedCliConfig
  credentials: CliKeySecretCredentials
} | null {
  const config = resolveCliConfig()
  if (config.credentials == null) {
    output.error(config.loadError ?? buildMissingCredentialsMessage())
    return null
  }

  return { config, credentials: config.credentials }
}

export async function runSig(options: RunSigOptions = {}): Promise<void> {
  const credentials = getStandaloneCredentials()
  if (credentials == null) {
    return
  }

  const { content } = await readCliInput({
    providedInput: options.providedInput,
    allowStdinWhenNoPath: true,
  })
  const rawInput = (content ?? '').trim()
  const result = generateSignature(rawInput, credentials, options.algorithm)

  if (result.ok) {
    process.stdout.write(`${result.output}\n`)
  } else {
    console.error(result.error)
    process.exitCode = 1
  }
}

export async function runSmartSig(options: RunSmartSigOptions = {}): Promise<void> {
  const credentials = getStandaloneCredentials()
  if (credentials == null) {
    return
  }

  const { content } = await readCliInput({
    providedInput: options.providedInput,
    allowStdinWhenNoPath: true,
  })
  const rawInput = (content ?? '').trim()
  const result = generateSmartCdnUrl(rawInput, credentials)

  if (result.ok) {
    process.stdout.write(`${result.output}\n`)
  } else {
    console.error(result.error)
    process.exitCode = 1
  }
}

/** Auth group help lists command definitions once while preserving every invocation alias. */
export class AuthHelpCommand extends Command {
  // Explicit help paths avoid Clipanion's prefix matching, which lists each alias as a command.
  static override paths = [['auth', '--help'], ['auth', '-h'], ['auth']]

  override execute(): Promise<void> {
    const commands = this.cli
      .definitions()
      .filter((command) => command.path.startsWith(`${this.cli.binaryName} auth `))
    this.context.stdout.write(
      [
        'Authentication commands',
        '',
        ...commands.map((command) => `  ${command.path}\n    ${command.description ?? ''}`),
        '',
        'Use <command> --help for options.',
        '',
      ].join('\n'),
    )
    return Promise.resolve()
  }
}

/**
 * Generate a signature for assembly params
 */
export class SignatureCommand extends UnauthenticatedCommand {
  static override paths = [
    ['auth', 'signature'],
    ['auth', 'sig'],
    ['signature'],
    ['sig'], // BC alias
  ]

  static override usage = Command.Usage({
    category: 'Auth',
    description: 'Generate a signature for assembly params',
    details: `
      Read params JSON from stdin and output signed payload JSON.
      If no input is provided, generates a signature with default params.
      Credentials are resolved from the shell environment, the current working directory .env, or
      ~/.transloadit/credentials.
    `,
    examples: [
      ['Generate signature', 'echo \'{"steps":{}}\' | transloadit signature'],
      ['With algorithm', 'echo \'{"steps":{}}\' | transloadit signature --algorithm sha384'],
      ['Using alias', 'echo \'{"steps":{}}\' | transloadit sig'],
    ],
  })

  algorithm = Option.String('--algorithm,-a', {
    description: `Signature algorithm to use (${cliSignatureAlgorithmSchema.options.join(', ')})`,
  })

  protected async run(): Promise<number | undefined> {
    const credentials = getCommandCredentials(this.output)
    if (credentials == null) return 1

    const { content } = await readCliInput({ allowStdinWhenNoPath: true })
    const rawInput = (content ?? '').trim()
    const result = generateSignature(rawInput, credentials, this.algorithm, this.output)

    if (result.ok) {
      process.stdout.write(`${result.output}\n`)
      return undefined
    }

    this.output.error(result.error)
    return 1
  }
}

/**
 * Generate a signed Smart CDN URL
 */
export class SmartCdnSignatureCommand extends UnauthenticatedCommand {
  static override paths = [
    ['auth', 'smart-cdn'],
    ['auth', 'smart_cdn'],
    ['smart-cdn'],
    ['smart_sig'], // BC alias
  ]

  static override usage = Command.Usage({
    category: 'Auth',
    description: 'Generate a signed Smart CDN URL',
    details: `
      Read Smart CDN params JSON from stdin and output a signed URL.
      Required fields: workspace, template, input
      Optional fields: expire_at_ms, url_params
      Credentials are resolved from the shell environment, the current working directory .env, or
      ~/.transloadit/credentials.
    `,
    examples: [
      [
        'Generate Smart CDN URL',
        'echo \'{"workspace":"w","template":"t","input":"i"}\' | transloadit smart-cdn',
      ],
      [
        'Using alias',
        'echo \'{"workspace":"w","template":"t","input":"i"}\' | transloadit smart_sig',
      ],
    ],
  })

  protected async run(): Promise<number | undefined> {
    const credentials = getCommandCredentials(this.output)
    if (credentials == null) return 1

    const { content } = await readCliInput({ allowStdinWhenNoPath: true })
    const rawInput = (content ?? '').trim()
    const result = generateSmartCdnUrl(rawInput, credentials)

    if (result.ok) {
      process.stdout.write(`${result.output}\n`)
      return undefined
    }

    this.output.error(result.error)
    return 1
  }
}

/**
 * Mint a short-lived bearer token via POST /token (HTTP Basic Auth).
 *
 * This is intentionally stdout-clean JSON so it can be used by agents and scripts.
 */
export class TokenCommand extends UnauthenticatedCommand {
  static override paths = [['auth', 'token']]

  static override usage = Command.Usage({
    category: 'Auth',
    description: 'Mint a short-lived bearer token',
    details: `
      Calls POST /token using HTTP Basic Auth and prints the JSON response to stdout.
      Credentials are resolved from the shell environment, the current working directory .env, or
      ~/.transloadit/credentials.
    `,
    examples: [
      ['Mint an MCP token (default aud)', 'transloadit auth token'],
      ['Override audience', 'transloadit auth token --aud api2'],
    ],
  })

  aud = Option.String('--aud', {
    description: 'Token audience (default: mcp).',
  })

  scope = Option.String('--scope', {
    description:
      'Comma-separated list of scopes to request (defaults to auth key scopes). Example: assemblies:write,templates:read',
  })

  protected override async run(): Promise<number | undefined> {
    const resolved = getCommandConfigWithCredentials(this.output)
    if (resolved == null) return 1

    const result = await mintBearerTokenWithCredentials(resolved.credentials, {
      allowProcessEnvEndpointFallback: false,
      clientName: cliClientName,
      endpoint: this.endpoint ?? resolved.config.credentialsEndpoint,
      aud: this.aud,
      scope: this.scope,
      formatError: formatAPIError,
    })

    if (result.ok) {
      process.stdout.write(`${result.raw}\n`)
      return undefined
    }

    this.output.error(result.error)
    return 1
  }
}
