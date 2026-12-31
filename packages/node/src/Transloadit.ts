import type { ReadStream } from 'node:fs'
import type { Readable } from 'node:stream'

import type {
  CompileAssemblyInstructionsOptions,
  CompileAssemblyInstructionsResult,
} from '@transloadit/utils'
import type { SignatureAlgorithm } from '@transloadit/utils/node'
import type {
  BeforeRedirectHook,
  Delays,
  Headers,
  OptionsOfJSONResponseBody,
  RetryOptions,
} from 'got'
import type { Input as IntoStreamInput } from 'into-stream'

import type { TransloaditErrorResponseBody } from './ApiError.ts'
import type {
  AssemblyIndex,
  AssemblyIndexItem,
  AssemblyStatus,
} from './alphalib/types/assemblyStatus.ts'
import type {
  DamPortalCreateRequest,
  DamPortalFilesAddRequest,
  DamPortalLinkCreateRequest,
  DamPortalUpdateRequest,
} from './alphalib/types/damPortal.ts'
import type {
  GetStoredAssetOptions,
  ListStoredAssetsOptions,
  MoveStoredAssetOptions,
  StoredAsset,
  StoredAssetsPage,
} from './alphalib/types/storageAsset.ts'
import type {
  BaseResponse,
  BillResponse,
  CreateAssemblyParams,
  CreateTemplateCredentialParams,
  CreateTemplateParams,
  EditTemplateParams,
  ListAssembliesParams,
  ListedTemplate,
  ListTemplateCredentialsParams,
  ListTemplatesParams,
  OptionalAuthParams,
  PaginationListWithCount,
  ReplayAssemblyNotificationParams,
  ReplayAssemblyNotificationResponse,
  ReplayAssemblyParams,
  ReplayAssemblyResponse,
  TemplateCredentialResponse,
  TemplateCredentialsResponse,
  TemplateResponse,
} from './apiTypes.ts'
import type { BearerTokenResponse, MintBearerTokenOptions } from './bearerToken.ts'
import type {
  LintAssemblyInstructionsInput,
  LintAssemblyInstructionsResult,
} from './lintAssemblyInstructions.ts'
import type {
  AddPortalFilesOptions,
  CreatePortalLinkOptions,
  CreatePortalOptions,
  DeletePortalOptions,
  ListPortalsOptions,
  Portal,
  PortalDeleted,
  PortalFilesAdded,
  PortalLink,
  PortalLinkCreated,
  PortalLinkRevoked,
  PortalRequestOptions,
  PortalsPage,
  UpdatePortalOptions,
} from './portals.ts'
import type {
  GetStoredAssetReceiptOptions,
  StoreAssetOptions,
  StoredAssetReceipt,
} from './storageAsset.ts'
import type {
  GetStoredImageReceiptOptions,
  StoredImageReceipt,
  StoreImageOptions,
} from './storageImage.ts'
import type {
  StoragePublicPrefixDeclared,
  StoragePublicPrefixes,
  StoragePublicPrefixRevoked,
} from './storagePublicPrefixes.ts'
import type {
  GetStoredAssemblyResultsOptions,
  StoredAssemblyResult,
  StoredAssetUrlOptions,
} from './storageResults.ts'
import type { Stream, UploadBehavior } from './tus.ts'

import * as assert from 'node:assert'
import { randomUUID } from 'node:crypto'
import { addAbortListener, once, setMaxListeners } from 'node:events'
import { constants, createReadStream } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { finished } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'

import { compileAssemblyInstructionsFromPrompt } from '@transloadit/utils'
import { getSignedSmartCdnUrl, signParamsSync } from '@transloadit/utils/node'
import debug from 'debug'
import FormData from 'form-data'
import got, { HTTPError, RequestError } from 'got'
import intoStream from 'into-stream'
import { isReadableStream, isStream } from 'is-stream'
import pMap from 'p-map'
import { z } from 'zod'

import packageJson from '../package.json' with { type: 'json' }
import { ApiError } from './ApiError.ts'
import { isPresent, isRecord } from './alphalib/object.ts'
import { assemblyIndexSchema, assemblyStatusSchema } from './alphalib/types/assemblyStatus.ts'
import {
  damPortalCreatedResponseSchema,
  damPortalCreateRequestSchema,
  damPortalDeletedResponseSchema,
  damPortalDeleteRequestSchema,
  damPortalFilesAddedResponseSchema,
  damPortalFilesAddRequestSchema,
  damPortalFoundResponseSchema,
  damPortalLinkCreatedResponseSchema,
  damPortalLinkCreateRequestSchema,
  damPortalLinkRevokedResponseSchema,
  damPortalLinksListedResponseSchema,
  damPortalListRequestSchema,
  damPortalsListedResponseSchema,
  damPortalUpdatedResponseSchema,
  damPortalUpdateRequestSchema,
} from './alphalib/types/damPortal.ts'
import {
  damAssetFoundResponseSchema,
  damAssetGetOptionsSchema,
  damAssetMoveOptionsSchema,
  damAssetsListedResponseSchema,
  damAssetsListOptionsSchema,
  damIdSchema,
  storedAssetSchema,
} from './alphalib/types/storageAsset.ts'
import { zodParseWithContext } from './alphalib/zodParseWithContext.ts'
import { mintBearerTokenWithCredentials } from './bearerToken.ts'
import InconsistentResponseError from './InconsistentResponseError.ts'
import { lintAssemblyInstructions as lintAssemblyInstructionsInternal } from './lintAssemblyInstructions.ts'
import PaginationStream from './PaginationStream.ts'
import PollingTimeoutError from './PollingTimeoutError.ts'
import { trimRequestError } from './requestErrors.ts'
import { getStoredAssetReceipt, storeAsset } from './storageAsset.ts'
import { getStoredImageReceipt, storeImage } from './storageImage.ts'
import {
  normalizeStoragePublicPrefix,
  storagePublicPrefixDeclaredSchema,
  storagePublicPrefixesSchema,
  storagePublicPrefixRevokedSchema,
} from './storagePublicPrefixes.ts'
import { getStoredAssemblyResults, getStoredAssetUrl } from './storageResults.ts'
import { sendTusRequest } from './tus.ts'

export type {
  CompileAssemblyInstructionsAttempt,
  CompileAssemblyInstructionsClient,
  CompileAssemblyInstructionsLintIssue,
  CompileAssemblyInstructionsMessage,
  CompileAssemblyInstructionsResult,
} from '@transloadit/utils'

export type { AssemblyStatus } from './alphalib/types/assemblyStatus.ts'
export type {
  GetStoredAssetOptions,
  ListStoredAssetsOptions,
  MoveStoredAssetOptions,
  StoredAsset,
  StoredAssetsPage,
} from './alphalib/types/storageAsset.ts'
export type {
  Base64Strategy,
  InputFile,
  PrepareInputFilesOptions,
  PrepareInputFilesResult,
  UploadInput,
  UrlStrategy,
} from './inputFiles.ts'
export type { LintAssemblyInstructionsResult, LintFatalLevel } from './lintAssemblyInstructions.ts'
export type {
  AddPortalFilesOptions,
  CreatePortalLinkOptions,
  CreatePortalOptions,
  DeletePortalOptions,
  ListPortalsOptions,
  Portal,
  PortalDeleted,
  PortalFilesAdded,
  PortalLink,
  PortalLinkCreated,
  PortalLinkRevoked,
  PortalRequestOptions,
  PortalSummary,
  PortalsPage,
  UpdatePortalOptions,
} from './portals.ts'
export type {
  RobotHelp,
  RobotHelpOptions,
  RobotListItem,
  RobotListOptions,
  RobotListResult,
  RobotParamHelp,
} from './robots.ts'
export type {
  GetStoredAssetReceiptOptions,
  StoreAssetOptions,
  StoredAssetExpectation,
  StoredAssetReceipt,
} from './storageAsset.ts'
export type {
  GetStoredImageReceiptOptions,
  StoredImageExpectation,
  StoredImageReceipt,
  StoreImageOptions,
} from './storageImage.ts'
export type {
  StoragePublicPrefixDeclared,
  StoragePublicPrefixes,
  StoragePublicPrefixRevoked,
} from './storagePublicPrefixes.ts'
export type {
  GetStoredAssemblyResultsOptions,
  StoredAssemblyResult,
  StoredAssetUrlOptions,
} from './storageResults.ts'

export {
  buildCompileAssemblyInstructionsSystemPrompt,
  CompileAssemblyInstructionsError,
  parseCompileAssemblyInstructionsResponse,
} from '@transloadit/utils'
// See https://github.com/sindresorhus/got/tree/v11.8.6?tab=readme-ov-file#errors
// Expose relevant errors
export {
  HTTPError,
  MaxRedirectsError,
  ParseError,
  ReadError,
  RequestError,
  TimeoutError,
  UploadError,
} from 'got'

export { extractFieldNamesFromTemplate } from './alphalib/stepParsing.ts'
// Builtin templates replace the legacy golden template helpers.
export { mergeTemplateContent } from './alphalib/templateMerge.ts'
export * from './apiTypes.ts'
export { prepareInputFiles } from './inputFiles.ts'
export { getRobotHelp, isKnownRobot, listRobots } from './robots.ts'
export { ApiError, InconsistentResponseError }

const log = debug('transloadit')
const logWarn = debug('transloadit:warn')

export interface UploadProgress {
  uploadedBytes?: number | undefined
  totalBytes?: number | undefined
}

export type { UploadBehavior }

export type AssemblyStatusWithUploadUrls = AssemblyStatus & {
  upload_urls?: Record<string, string>
}

const { version } = packageJson

export type AssemblyProgress = (assembly: AssemblyStatus) => void

type UploadDescriptor = {
  label: string
  filename: string
  size?: number
  path?: string
  value?: Readable | IntoStreamInput
}

const getUploadKey = (
  fieldname: string | null | undefined,
  filename: string | null | undefined,
  size: number | null | undefined,
): string | null => {
  if (!fieldname || !filename || size == null) return null
  return JSON.stringify([fieldname, filename, size])
}

const getSizeFromValue = (value: Readable | IntoStreamInput): number | undefined => {
  if (typeof value === 'string') return Buffer.byteLength(value)
  if (Buffer.isBuffer(value)) return value.length
  if (value instanceof ArrayBuffer) return value.byteLength
  if (ArrayBuffer.isView(value)) return value.byteLength
  return undefined
}

const toReadableUpload = (label: string, value: Readable | IntoStreamInput): Readable => {
  const readable = isReadableStream(value)
  if (!readable && isStream(value)) {
    throw new Error(`Upload named "${label}" is not a Readable stream`)
  }
  return readable ? value : intoStream(value)
}

const buildStreamsMap = (
  descriptors: UploadDescriptor[],
  onFileStreamOpened?: (stream: ReadStream) => void,
): Record<string, Stream> =>
  Object.fromEntries(
    descriptors.map((descriptor) => {
      if (descriptor.path) {
        const stream = createReadStream(descriptor.path)
        onFileStreamOpened?.(stream)
        return [descriptor.label, { stream, path: descriptor.path }]
      }

      const value = descriptor.value
      if (value == null) {
        throw new Error(`Upload named "${descriptor.label}" has no data`)
      }
      const stream = toReadableUpload(descriptor.label, value)
      return [descriptor.label, { stream }]
    }),
  )

const pauseStreams = (streamsMap: Record<string, Stream>): void => {
  for (const { stream } of Object.values(streamsMap)) {
    stream.pause()
  }
}

const createStreamErrorPromise = (streamsMap: Record<string, Stream>): Promise<never> => {
  const promise = new Promise<never>((_resolve, reject) => {
    for (const { stream } of Object.values(streamsMap)) {
      stream.on('error', reject)
    }
  })
  promise.catch(() => {})
  return promise
}

interface AssemblyUploadOptions {
  files?: {
    [name: string]: string
  }
  uploads?: {
    [name: string]: Readable | IntoStreamInput
  }
  uploadBehavior?: UploadBehavior
  waitForCompletion?: boolean
  chunkSize?: number
  uploadConcurrency?: number
  timeout?: number
  onUploadProgress?: (uploadProgress: UploadProgress) => void
  onAssemblyProgress?: AssemblyProgress
  /**
   * Optional AbortSignal to cancel the upload and any follow-up polling.
   * When aborted, any in-flight HTTP requests and TUS uploads will be cancelled.
   */
  signal?: AbortSignal
}

export interface CreateAssemblyOptions extends AssemblyUploadOptions {
  params?: CreateAssemblyParams
  assemblyId?: string
  /**
   * Expected number of tus uploads when files will be uploaded separately.
   */
  expectedUploads?: number
  /**
   * Called once API2 has accepted the creation request, before uploads and polling. Callers that
   * must not create an Assembly twice use it to tell later failures apart from rejected creation.
   */
  onAssemblyCreated?: (assembly: AssemblyStatus) => void
}

export interface ResumeAssemblyUploadsOptions extends AssemblyUploadOptions {
  assemblyUrl: string
}

export interface AwaitAssemblyCompletionOptions {
  onAssemblyProgress?: AssemblyProgress
  timeout?: number
  interval?: number
  startTimeMs?: number
  /**
   * Optional assembly URL to poll instead of the configured client endpoint.
   * Useful when resuming an Assembly created on a different host/region.
   * Must be an Assembly at the Transloadit API or at the configured `endpoint`.
   */
  assemblyUrl?: string
  /**
   * Optional AbortSignal to cancel polling.
   * When aborted, the polling loop will stop and throw an AbortError.
   */
  signal?: AbortSignal
  /**
   * Optional callback invoked before each poll iteration.
   * Return `false` to stop polling early and return the current assembly status.
   * Useful for watch mode where a newer job may supersede the current one.
   */
  onPoll?: () => boolean | undefined
}

export interface LintAssemblyInstructionsOptions
  extends Omit<LintAssemblyInstructionsInput, 'template'> {
  /**
   * Template ID to merge with the provided instructions before linting.
   */
  templateId?: string
}

export interface SmartCDNUrlOptions {
  /**
   * Workspace slug
   */
  workspace: string
  /**
   * Template slug or template ID
   */
  template: string
  /**
   * Input value that is provided as `${fields.input}` in the template
   */
  input: string
  /**
   * Additional parameters for the URL query string
   */
  urlParams?: Record<string, boolean | number | string | (boolean | number | string)[]>
  /**
   * Expiration timestamp of the signature in milliseconds since UNIX epoch.
   * Defaults to 1 hour from now.
   */
  expiresAt?: number
}

export type CompileAssemblyInstructionsFromPromptOptions = Omit<
  CompileAssemblyInstructionsOptions,
  'client'
> & {
  timeout?: number
}

export type Fields = Record<string, string | number>

// A special promise that lets the user immediately get the assembly ID (synchronously before the request is sent)
interface CreateAssemblyPromise extends Promise<AssemblyStatusWithUploadUrls> {
  assemblyId: string
}

// Not sure if this is still a problem with the API, but throw a special error type so the user can retry if needed
function checkAssemblyUrls(
  result: AssemblyStatus,
): asserts result is AssemblyStatus & { assembly_url: string; assembly_ssl_url: string } {
  if (result.assembly_url == null || result.assembly_ssl_url == null) {
    throw new InconsistentResponseError('Server returned an incomplete assembly response (no URL)')
  }
}

function getHrTimeMs(): number {
  return Number(process.hrtime.bigint() / 1000000n)
}

// `%2e` counts as a dot, also after decoding further along.
const dotSegmentPattern = /^(?:\.|%2e){1,2}$/i

/** Encodes a caller value as exactly one path segment. */
function encodePathSegment(value: string | undefined, name: string): string {
  assert.ok(value, `${name} is required`)
  // Dot segments get normalized away.
  assert.ok(!dotSegmentPattern.test(value), `${name} must not be a "." or ".." path segment`)
  // RFC 3986 allows these in a segment, and the API matches some paths before decoding them.
  return encodeURIComponent(value).replace(/%(?:24|26|2B|2C|3A|3B|3D|40)/g, decodeURIComponent)
}

/** Encodes a Template ID; the API matches Builtin Templates on a literal `builtin/` prefix. */
function encodeTemplatePath(templateId: string): string {
  if (!/^builtin\//.test(templateId)) return encodePathSegment(templateId, 'templateId')
  return `builtin/${encodePathSegment(templateId.slice('builtin/'.length), 'Builtin Template name')}`
}

interface AssemblyLocation {
  /** The Assembly ID as it appears in the path. */
  segment: string
  url: string
}

const transloaditAssemblyUrlPattern =
  /^https?:\/\/api2(?:[-.]([a-z0-9-]+))?\.transloadit\.com\/assemblies\/([a-z0-9]{32})$/
const pathSegmentPattern = /^(?:[A-Za-z0-9._~!$&'()*+,;=:@-]|%[0-9A-Fa-f]{2})+$/

/**
 * Locates an Assembly at the Transloadit API or the configured endpoint. The URL to request is
 * built from the checked parts, because requests to it carry the client's credentials.
 */
function parseAssemblyUrl(value: unknown, endpoint: string): AssemblyLocation | undefined {
  if (typeof value !== 'string') return undefined

  const [, instance, id] = transloaditAssemblyUrlPattern.exec(value) ?? []
  if (id) {
    // The API's certificate covers `api2-<name>`, not `api2.<name>`.
    const host = `api2${instance ? `-${instance}` : ''}.transloadit.com`
    return { segment: id, url: `https://${host}/assemblies/${id}` }
  }

  if (/^https?:\/\/[^/]*@/i.test(value)) return undefined
  const { origin, pathname } = new URL(endpoint)
  const base = `${origin}${pathname.replace(/\/$/, '')}`
  // API responses can name a normalized form of the endpoint, for example without a default port.
  const prefix = [endpoint, base]
    .map((start) => `${start}/assemblies/`)
    .find((start) => value.startsWith(start))
  if (!prefix) return undefined
  const segment = value.slice(prefix.length)
  if (!pathSegmentPattern.test(segment) || dotSegmentPattern.test(segment)) return undefined
  return { segment, url: `${base}/assemblies/${segment}` }
}

function requireAssemblyUrl(value: unknown, endpoint: string): AssemblyLocation {
  const location = parseAssemblyUrl(value, endpoint)
  // Leave the URL out of the message: it can contain credentials.
  if (!location) {
    throw new Error(
      'Invalid Assembly URL: expected /assemblies/{id} at the Transloadit API or at the configured endpoint',
    )
  }
  return location
}

/** The URL a response names for the requested Assembly, or the one that worked if not allowed. */
function getResponseAssemblyUrl(
  assembly: AssemblyStatus,
  requested: AssemblyLocation,
  endpoint: string,
): string {
  const named = assembly.assembly_ssl_url ?? assembly.assembly_url
  const segment = named?.match(/\/assemblies\/([^/?#]+)/)?.[1]
  if (segment !== undefined && segment !== requested.segment) {
    throw new InconsistentResponseError(
      'The response named another Assembly than the requested one',
    )
  }
  return parseAssemblyUrl(named, endpoint)?.url ?? requested.url
}

/**
 * Decides which redirects of an API request got may follow; it throws for the others. The named
 * headers are only sent to the origin of the request, also when that changes from HTTP to HTTPS.
 */
function checkRedirects(requestUrl: string, originHeaders: string[]): BeforeRedirectHook {
  let from: URL | undefined
  return ({ headers, method, url }, response) => {
    // Without a `rawBody`, got waits for the rest of the answer before it reports an error, with
    // its timeouts stopped. It replaces this response if the redirect is followed.
    response.rawBody = Buffer.alloc(0)
    from ??= new URL(requestUrl)
    const to = new URL(url ?? '', from)
    if (to.host !== from.host || (from.protocol === 'https:' && to.protocol !== 'https:')) {
      throw new Error('The API redirected to another host, port or protocol')
    }
    // The form is a stream that has been read by now, so got would wait for its end until the
    // timeout. After a 303, got sends a GET without it.
    if (method !== 'GET') {
      throw new Error(
        `The API answered a ${method} request with a redirect (HTTP ${response.statusCode}), which is not followed`,
      )
    }
    if (to.origin !== from.origin) {
      for (const name of originHeaders) delete headers[name.toLowerCase()]
    }
    from = to
  }
}

const portalMismatch = 'The response did not match the requested Portal'

/**
 * Parses a Portal response. A response that does not match the contract means the request may
 * still have been applied, so it is reported as an inconsistent response, not as bad input.
 */
function parsePortalResponse<T extends z.ZodTypeAny>(schema: T, result: unknown): z.output<T> {
  const parsed = schema.safeParse(result)
  if (!parsed.success)
    throw new InconsistentResponseError(
      `The API returned an unexpected Portal response: ${parsed.error.message}`,
      { cause: parsed.error },
    )
  return parsed.data
}

/** A Portal response must describe the Portal the request named. */
function assertPortal(portal: Portal, portalId: string): Portal {
  if (portal.id !== portalId) throw new InconsistentResponseError(portalMismatch)
  return portal
}

function checkResult<T>(result: T | { error: string }): asserts result is T {
  // In case server returned a successful HTTP status code, but an `error` in the JSON object
  // This happens sometimes, for example when createAssembly with an invalid file (IMPORT_FILE_ERROR)
  if (
    typeof result === 'object' &&
    result !== null &&
    'error' in result &&
    typeof result.error === 'string'
  ) {
    throw new ApiError({ body: result }) // in this case there is no `cause` because we don't have an HTTPError
  }
}

function getResultBilledChargeUsd(result: unknown): number | undefined {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    return undefined
  }

  if (!('meta' in result)) {
    return undefined
  }

  const { meta } = result
  if (typeof meta !== 'object' || meta === null || Array.isArray(meta)) {
    return undefined
  }

  if (!('billed_charge_usd' in meta)) {
    return undefined
  }

  const { billed_charge_usd: billedChargeUsd } = meta
  return typeof billedChargeUsd === 'number' ? billedChargeUsd : undefined
}

async function fetchJson(url: string): Promise<unknown> {
  const response = await fetch(url)
  if (!response.ok) {
    throw new Error(`Failed to fetch AI response: ${response.status} ${response.statusText}`)
  }

  return await response.json()
}

type AuthKeySecret = {
  authKey: string
  authSecret: string
  authToken?: undefined
}

type AuthToken = {
  authToken: string
  authKey?: string
  authSecret?: string
}

type BaseOptions = {
  /** Use signatureAlgorithm: 'sha256' for new combined Smart CDN/Assembly keys; legacy default: sha384. */
  signatureAlgorithm?: SignatureAlgorithm
  endpoint?: string
  maxRetries?: number
  timeout?: number
  gotRetry?: Partial<RetryOptions>
  /**
   * Follow API redirects on the same host. Disable when requests originate from untrusted callers.
   * Defaults to true. Redirects to another host are never followed.
   */
  followRedirects?: boolean
  validateResponses?: boolean
  /** Client identity sent as `Transloadit-Client` with API requests and resumable uploads. */
  clientName?: string
  /**
   * Fixed headers sent with every API request, for trusted relays such as the Transloadit-hosted
   * MCP service that must identify itself to API2 next to a forwarded bearer token.
   */
  extraHeaders?: Record<string, string>
}

export type Options = BaseOptions & (AuthKeySecret | AuthToken)

/**
 * Earlier releases parsed the list options object itself: that read only the declared fields,
 * inherited ones included, ignored `search`, and rejected non-objects. Keep reading them that
 * way, and treat an empty or null `search` as no filter.
 */
function toStoredAssetsListInput(options: unknown): unknown {
  if (!isRecord(options)) return options
  const { prefix, cursor, limit, search } = options
  return { prefix, cursor, limit, ...(search == null || search === '' ? {} : { search }) }
}

export class Transloadit {
  #signatureAlgorithm: SignatureAlgorithm
  #followRedirects: boolean
  private _authKey: string

  #authSecret = ''

  #authToken: string | null = null

  // Accessors, so that a printed or serialized client does not show the values, while code that
  // reads or sets these names keeps working.
  private get _authSecret(): string {
    return this.#authSecret
  }

  private set _authSecret(value: string) {
    this.#authSecret = value
  }

  private get _authToken(): string | null {
    return this.#authToken
  }

  private set _authToken(value: string | null) {
    this.#authToken = value
  }

  private _endpoint: string

  private _maxRetries: number

  private _defaultTimeout: number

  private _gotRetry: Partial<RetryOptions>

  private _clientName: string

  #extraHeaders: Record<string, string>

  private _lastUsedAssemblyUrl = ''

  private _validateResponses = false

  /** Create a client; new combined keys require signatureAlgorithm: 'sha256' explicitly. */
  constructor(opts: Options) {
    const rawToken = typeof opts?.authToken === 'string' ? opts.authToken.trim() : ''
    const hasToken = rawToken.length > 0

    if (opts.endpoint?.endsWith('/')) {
      throw new Error('Trailing slash in endpoint is not allowed')
    }

    if (!hasToken) {
      if (opts?.authKey == null) {
        throw new Error('Please provide an authKey')
      }

      if (opts.authSecret == null) {
        throw new Error('Please provide an authSecret')
      }
    }

    this._authKey = opts.authKey ?? ''
    this._authSecret = opts.authSecret ?? ''
    this.#signatureAlgorithm = opts.signatureAlgorithm ?? 'sha384'
    this._authToken = hasToken ? rawToken : null
    this.#followRedirects = opts.followRedirects ?? true
    this._endpoint = opts.endpoint || 'https://api2.transloadit.com'
    this._maxRetries = opts.maxRetries != null ? opts.maxRetries : 5
    this._defaultTimeout = opts.timeout != null ? opts.timeout : 60000
    this._clientName = opts.clientName?.trim() || `node-sdk:${version}`
    this.#extraHeaders = { ...opts.extraHeaders }

    // Passed on to got https://github.com/sindresorhus/got/blob/main/documentation/7-retry.md
    this._gotRetry = opts.gotRetry != null ? opts.gotRetry : { limit: 0 }

    if (opts.validateResponses != null) this._validateResponses = opts.validateResponses
  }

  getLastUsedAssemblyUrl(): string {
    return this._lastUsedAssemblyUrl
  }

  setDefaultTimeout(timeout: number): void {
    this._defaultTimeout = timeout
  }

  /** Stores one byte-identical local original of any media type and returns its verified receipt. */
  storeAsset(filePath: string, options: StoreAssetOptions): Promise<StoredAssetReceipt> {
    return storeAsset(this, filePath, options)
  }

  /** Recovers a generic original receipt without uploading or accepting changed bytes. */
  getStoredAssetReceipt(options: GetStoredAssetReceiptOptions): Promise<StoredAssetReceipt> {
    return getStoredAssetReceipt(this, options)
  }

  /** Stores one local original at an explicit path and returns its verified image metadata. */
  storeImage(filePath: string, options: StoreImageOptions): Promise<StoredImageReceipt> {
    return storeImage(this, filePath, options)
  }

  /** Reconstructs a verified receipt from authoritative Assembly status and trusted upload facts. */
  getStoredImageReceipt(options: GetStoredImageReceiptOptions): Promise<StoredImageReceipt> {
    return getStoredImageReceipt(this, options)
  }

  /** Verifies a completed batch's retained media and preserves result/input provenance. */
  getStoredAssemblyResults(
    options: GetStoredAssemblyResultsOptions,
  ): Promise<StoredAssemblyResult[]> {
    return getStoredAssemblyResults(this, options)
  }

  /** Signs exact original bytes after your app authorizes the asset. Use a 307 for fresh request-time authorization. */
  getStoredAssetUrl(asset: StoredAsset, options?: StoredAssetUrlOptions): string {
    return getStoredAssetUrl(this, asset, options)
  }

  /** Reads a live asset's current version, or the exact retained version when version_id is set. */
  async getStoredAsset(
    assetId: string,
    options: GetStoredAssetOptions & { signal?: AbortSignal } = {},
  ): Promise<StoredAsset> {
    const id = damIdSchema.parse(assetId)
    const params = damAssetGetOptionsSchema.parse(options)
    const result = await this._remoteJson<unknown, OptionalAuthParams & GetStoredAssetOptions>({
      urlSuffix: `/dam/assets/${encodePathSegment(id, 'assetId')}`,
      method: 'get',
      signEndpoint: true,
      params,
      signal: options.signal,
    })
    checkResult(result)
    const { asset } = damAssetFoundResponseSchema.parse(result)
    if (
      asset.asset_id !== id ||
      (params.version_id !== undefined && asset.version_id !== params.version_id)
    ) {
      throw new InconsistentResponseError(
        'The response did not match the requested Storage reference',
      )
    }
    return asset
  }

  /** Reads one bounded catalog page without S3 credentials or a HEAD request per object. */
  async listStoredAssets(
    // Earlier releases ignored `search`, so callers may still pass `null` to mean “no filter”.
    options: Omit<ListStoredAssetsOptions, 'search'> & {
      search?: string | null
      signal?: AbortSignal
    } = {},
  ): Promise<StoredAssetsPage> {
    const params = damAssetsListOptionsSchema.parse(toStoredAssetsListInput(options))
    const result = await this._remoteJson<unknown, OptionalAuthParams & ListStoredAssetsOptions>({
      urlSuffix: '/dam/assets',
      method: 'get',
      signEndpoint: true,
      params,
      signal: options.signal,
    })
    checkResult(result)
    const page = damAssetsListedResponseSchema.parse(result)
    if (page.assets.some((asset) => asset.workspace !== page.workspace)) {
      throw new InconsistentResponseError('Storage catalog page contains a different Workspace')
    }
    return page
  }

  /** Moves or renames an asset natively, preserving asset and version identities. */
  async moveStoredAsset(
    assetId: string,
    options: MoveStoredAssetOptions & { signal?: AbortSignal },
  ): Promise<StoredAsset> {
    const id = damIdSchema.parse(assetId)
    const params = damAssetMoveOptionsSchema.parse(options)
    if (params.filename === undefined && params.destination_folder_id === undefined) {
      throw new TypeError('Provide filename or destination_folder_id for a Storage move')
    }
    const result = await this._remoteJson<unknown, OptionalAuthParams & MoveStoredAssetOptions>({
      urlSuffix: `/dam/assets/${encodePathSegment(id, 'assetId')}`,
      method: 'patch',
      signEndpoint: true,
      params,
      signal: options.signal,
    })
    checkResult(result)
    const { asset } = z
      .object({ ok: z.literal('DAM_ASSET_MOVED'), asset: storedAssetSchema })
      .parse(result)
    if (asset.asset_id !== id)
      throw new InconsistentResponseError(
        'The response did not match the requested Storage reference',
      )
    return asset
  }

  /** Soft-deletes an asset by identity, making retained versions unavailable for new reads. */
  async deleteStoredAsset(
    assetId: string,
    options: { signal?: AbortSignal } = {},
  ): Promise<{ asset_id: string; deleted_at: string }> {
    const id = damIdSchema.parse(assetId)
    const result = await this._remoteJson<unknown, OptionalAuthParams>({
      urlSuffix: `/dam/assets/${encodePathSegment(id, 'assetId')}`,
      method: 'delete',
      signEndpoint: true,
      signal: options.signal,
    })
    checkResult(result)
    const receipt = z
      .object({
        ok: z.literal('DAM_ASSET_DELETED'),
        asset_id: damIdSchema,
        deleted_at: z.string().datetime(),
      })
      .parse(result)
    if (receipt.asset_id !== id)
      throw new InconsistentResponseError(
        'The response did not match the requested Storage reference',
      )
    return { asset_id: receipt.asset_id, deleted_at: receipt.deleted_at }
  }

  // File Library Portals. Portal routes accept only `key` and `expires` in `auth`, plus a
  // top-level `nonce`, which every Portal request signs.

  /**
   * Creates a File Library Portal that shares folders or files of the Workspace with guests.
   * A new Portal is a draft; publish it with `updatePortal()`. Requires `dam_portals:write`.
   */
  async createPortal(options: CreatePortalOptions): Promise<Portal> {
    const { signal, ...input } = options
    const result = await this._remoteJson<unknown, OptionalAuthParams & DamPortalCreateRequest>({
      urlSuffix: '/file-library/portals',
      signNonce: true,
      method: 'post',
      params: damPortalCreateRequestSchema.parse(input),
      signal,
    })
    checkResult(result)
    return parsePortalResponse(damPortalCreatedResponseSchema, result).portal
  }

  /**
   * Lists one page of the Workspace's Portals. Requires `dam_portals:read` or `dam_portals:write`.
   */
  async listPortals(options: ListPortalsOptions = {}): Promise<PortalsPage> {
    const { signal, ...input } = options
    const result = await this._remoteJson<
      unknown,
      OptionalAuthParams & z.output<typeof damPortalListRequestSchema>
    >({
      urlSuffix: '/file-library/portals',
      signNonce: true,
      method: 'get',
      params: damPortalListRequestSchema.parse(input),
      signal,
    })
    checkResult(result)
    const { portals, next_cursor } = parsePortalResponse(damPortalsListedResponseSchema, result)
    return { portals, next_cursor }
  }

  /**
   * Reads a Portal with its folders, files and branding. Requires `dam_portals:read` or
   * `dam_portals:write`.
   */
  async getPortal(portalId: string, options: PortalRequestOptions = {}): Promise<Portal> {
    const id = damIdSchema.parse(portalId)
    const result = await this._remoteJson<unknown, OptionalAuthParams>({
      urlSuffix: `/file-library/portals/${id}`,
      signNonce: true,
      method: 'get',
      signal: options.signal,
    })
    checkResult(result)
    return assertPortal(parsePortalResponse(damPortalFoundResponseSchema, result).portal, id)
  }

  /**
   * Changes a Portal's settings, branding or state. Publishing a Portal without a password, or
   * removing the password of a published one, makes it open to anyone with its URL and is refused
   * unless `allow_passwordless: true` is set. Requires `dam_portals:write`.
   */
  async updatePortal(portalId: string, options: UpdatePortalOptions): Promise<Portal> {
    const id = damIdSchema.parse(portalId)
    const { signal, ...input } = options
    const result = await this._remoteJson<unknown, OptionalAuthParams & DamPortalUpdateRequest>({
      urlSuffix: `/file-library/portals/${id}`,
      signNonce: true,
      method: 'patch',
      params: damPortalUpdateRequestSchema.parse(input),
      signal,
    })
    checkResult(result)
    return assertPortal(parsePortalResponse(damPortalUpdatedResponseSchema, result).portal, id)
  }

  /**
   * Deletes a Portal and its guest links. The shared files stay in the File Library. Requires
   * `dam_portals:write`.
   */
  async deletePortal(portalId: string, options: DeletePortalOptions = {}): Promise<PortalDeleted> {
    const id = damIdSchema.parse(portalId)
    const { signal, ...input } = options
    const result = await this._remoteJson<
      unknown,
      OptionalAuthParams & z.output<typeof damPortalDeleteRequestSchema>
    >({
      urlSuffix: `/file-library/portals/${id}`,
      signNonce: true,
      method: 'delete',
      params: damPortalDeleteRequestSchema.parse(input),
      signal,
    })
    checkResult(result)
    const { portal_id } = parsePortalResponse(damPortalDeletedResponseSchema, result)
    if (portal_id !== id) throw new InconsistentResponseError(portalMismatch)
    return { portal_id }
  }

  /**
   * Adds files to a Portal created with `files`. Files already in it are skipped. Requires
   * `dam_portals:write`.
   */
  async addPortalFiles(
    portalId: string,
    options: AddPortalFilesOptions,
  ): Promise<PortalFilesAdded> {
    const id = damIdSchema.parse(portalId)
    const { signal, ...input } = options
    const result = await this._remoteJson<unknown, OptionalAuthParams & DamPortalFilesAddRequest>({
      urlSuffix: `/file-library/portals/${id}/files`,
      signNonce: true,
      method: 'post',
      params: damPortalFilesAddRequestSchema.parse(input),
      signal,
    })
    checkResult(result)
    const { added, duplicates, portal } = parsePortalResponse(
      damPortalFilesAddedResponseSchema,
      result,
    )
    return { added, duplicates, portal: assertPortal(portal, id) }
  }

  /**
   * Creates a guest link to a published Portal. Anyone holding the returned `url` can open the
   * Portal without its password, with the link's permissions, so treat it as a secret: it is
   * shown only once. Requires `dam_portals:write`.
   */
  async createPortalLink(
    portalId: string,
    options: CreatePortalLinkOptions = {},
  ): Promise<PortalLinkCreated> {
    const id = damIdSchema.parse(portalId)
    const { signal, ...input } = options
    const result = await this._remoteJson<unknown, OptionalAuthParams & DamPortalLinkCreateRequest>(
      {
        urlSuffix: `/file-library/portals/${id}/links`,
        signNonce: true,
        method: 'post',
        params: damPortalLinkCreateRequestSchema.parse(input),
        signal,
      },
    )
    checkResult(result)
    const { link, url } = parsePortalResponse(damPortalLinkCreatedResponseSchema, result)
    if (link.portal_id !== id) throw new InconsistentResponseError(portalMismatch)
    return { link, url }
  }

  /**
   * Lists a Portal's guest links, without their secret URLs. Requires `dam_portals:read` or
   * `dam_portals:write`.
   */
  async listPortalLinks(
    portalId: string,
    options: PortalRequestOptions = {},
  ): Promise<PortalLink[]> {
    const id = damIdSchema.parse(portalId)
    const result = await this._remoteJson<unknown, OptionalAuthParams>({
      urlSuffix: `/file-library/portals/${id}/links`,
      signNonce: true,
      method: 'get',
      signal: options.signal,
    })
    checkResult(result)
    const { links } = parsePortalResponse(damPortalLinksListedResponseSchema, result)
    if (links.some((link) => link.portal_id !== id))
      throw new InconsistentResponseError(portalMismatch)
    return links
  }

  /**
   * Revokes a guest link, so its URL stops working. Requires `dam_portals:write`.
   */
  async revokePortalLink(
    portalId: string,
    linkId: string,
    options: PortalRequestOptions = {},
  ): Promise<PortalLinkRevoked> {
    const id = damIdSchema.parse(portalId)
    const link = damIdSchema.parse(linkId)
    const result = await this._remoteJson<unknown, OptionalAuthParams>({
      urlSuffix: `/file-library/portals/${id}/links/${link}`,
      signNonce: true,
      method: 'delete',
      signal: options.signal,
    })
    checkResult(result)
    const { link_id } = parsePortalResponse(damPortalLinkRevokedResponseSchema, result)
    if (link_id !== link) throw new InconsistentResponseError(portalMismatch)
    return { link_id }
  }

  /**
   * Create an Assembly
   *
   * @param opts assembly options
   */
  createAssembly(opts: CreateAssemblyOptions = {}): CreateAssemblyPromise {
    const {
      params = {},
      waitForCompletion = false,
      chunkSize: requestedChunkSize = Number.POSITIVE_INFINITY,
      uploadConcurrency = 10,
      timeout = 24 * 60 * 60 * 1000, // 1 day
      onUploadProgress = () => {},
      onAssemblyProgress = () => {},
      files = {},
      uploads = {},
      assemblyId,
      expectedUploads,
      onAssemblyCreated,
      signal: callerSignal,
      uploadBehavior = 'await',
    } = opts

    // Keep track of how long the request took
    const startTimeMs = getHrTimeMs()

    // Undocumented feature to allow specifying a custom assembly id from the client
    // Not recommended for general use due to security. E.g if the user doesn't provide a cryptographically
    // secure ID, then anyone could access the assembly.
    let effectiveAssemblyId: string
    if (assemblyId != null) {
      effectiveAssemblyId = assemblyId
    } else {
      effectiveAssemblyId = randomUUID().replace(/-/g, '')
    }
    const uploadAbort = new AbortController()
    const signal = uploadAbort.signal
    // This private signal coordinates every concurrent upload and its queue.
    setMaxListeners(0, signal)
    if (callerSignal?.aborted) uploadAbort.abort(callerSignal.reason)
    // Older supported Node releases retain AbortSignal.any() dependencies indefinitely.
    const callerAbort =
      callerSignal && !callerSignal.aborted
        ? addAbortListener(callerSignal, () => uploadAbort.abort(callerSignal.reason))
        : undefined
    const detachCallerAbort = (): void => {
      callerAbort?.[Symbol.dispose]()
    }
    let backgroundUploadsComplete: Promise<unknown> | undefined
    const openedFileStreams = new Set<ReadStream>()
    const pendingFileSlices = new Set<Promise<unknown>>()
    const onFileStreamOpened = (stream: ReadStream): void => {
      // Register before I/O can emit close, so cleanup cannot miss that event.
      openedFileStreams.add(stream)
      stream.once('close', () => openedFileStreams.delete(stream))
    }
    const closeInputFile = async (stream: ReadStream): Promise<void> => {
      if (stream.closed) return
      const closed = once(stream, 'close')
      if (!stream.destroyed) stream.destroy()
      await closed
    }
    const onFileSliceStarted = (slice: Promise<unknown>): void => {
      pendingFileSlices.add(slice)
      const remove = (): void => {
        pendingFileSlices.delete(slice)
      }
      slice.then(remove, remove)
    }

    // We want to be able to return the promise immediately with custom data
    const promise = (async () => {
      const urlSuffix = `/assemblies/${encodePathSegment(effectiveAssemblyId, 'assemblyId')}`
      this._lastUsedAssemblyUrl = `${this._endpoint}${urlSuffix}`

      await pMap(
        Object.entries(files),
        async ([, path]) => access(path, constants.F_OK | constants.R_OK),
        { concurrency: 5 },
      )

      const descriptors: UploadDescriptor[] = [
        ...Object.entries(files).map(([label, path]) => ({
          label,
          path,
          filename: basename(path),
        })),
        ...Object.entries(uploads).map(([label, value]) => ({
          label,
          filename: label,
          value,
        })),
      ]

      const allStreamsMap = buildStreamsMap(descriptors, onFileStreamOpened)
      // Capture the SDK's own inputs before tus adds its chunk streams to the same set.
      const inputFileStreams = [...openedFileStreams]

      const allStreams = Object.values(allStreamsMap)

      // Pause all streams
      pauseStreams(allStreamsMap)

      // If any stream emits error, we want to handle this and exit with error.
      // This promise races against createAssemblyAndUpload() below via Promise.race().
      // When createAssemblyAndUpload wins the race, this promise becomes "orphaned" -
      // it's no longer awaited, but stream error handlers remain attached.
      // The no-op catch prevents Node's unhandled rejection warning if a stream
      // errors after the race is already won.
      const streamErrorPromise = createStreamErrorPromise(allStreamsMap)

      const createAssemblyAndUpload = async () => {
        const totalExpectedUploads =
          expectedUploads == null ? allStreams.length : Math.max(expectedUploads, allStreams.length)

        const result: AssemblyStatusWithUploadUrls = await this._remoteJson({
          // Otherwise the API answers with a redirect if the Template has a `redirect_url`.
          urlSuffix: `${urlSuffix}?redirect=false`,
          method: 'post',
          timeout: { request: timeout },
          params,
          fields: {
            tus_num_expected_upload_files: totalExpectedUploads,
          },
          signal,
        })
        checkResult(result)
        onAssemblyCreated?.(result)

        if (Object.keys(allStreamsMap).length > 0) {
          const { uploadUrls, uploadsComplete } = await sendTusRequest({
            clientName: this._clientName,
            streamsMap: allStreamsMap,
            assembly: result,
            onProgress: onUploadProgress,
            requestedChunkSize,
            uploadConcurrency,
            signal,
            uploadBehavior,
            onFileStreamOpened,
            onFileSliceStarted,
          })
          // A retry can succeed at HEAD without tus closing the original file stream.
          if (uploadBehavior === 'await' && inputFileStreams.length > 0) {
            await Promise.all(inputFileStreams.map(closeInputFile))
          }
          if (uploadBehavior === 'background') backgroundUploadsComplete = uploadsComplete
          if (uploadBehavior !== 'await' && Object.keys(uploadUrls).length > 0) {
            result.upload_urls = uploadUrls
          }
        }

        const shouldWaitForCompletion = waitForCompletion && uploadBehavior === 'await'
        if (!shouldWaitForCompletion) return result

        if (result.assembly_id == null) {
          throw new InconsistentResponseError(
            'Server returned an assembly response without an assembly_id after creation',
          )
        }
        const awaitResult = await this.awaitAssemblyCompletion(result.assembly_id, {
          timeout,
          onAssemblyProgress,
          startTimeMs,
          signal,
        })
        checkResult(awaitResult)
        return awaitResult
      }

      return Promise.race([createAssemblyAndUpload(), streamErrorPromise])
    })()
      .catch(async (error: unknown) => {
        uploadAbort.abort()
        // File descriptors must be closed before callers can remove their temporary files.
        // Destroyed, unread streams reject finished(); cleanup must preserve the creation error.
        while (openedFileStreams.size > 0 || pendingFileSlices.size > 0) {
          await Promise.allSettled(pendingFileSlices)
          await Promise.allSettled(
            [...openedFileStreams].map((stream) => {
              const closed = finished(stream, { cleanup: true })
              stream.destroy()
              return closed
            }),
          )
        }
        throw error
      })
      .finally(() => {
        if (backgroundUploadsComplete && !signal.aborted) {
          backgroundUploadsComplete.then(detachCallerAbort, detachCallerAbort)
          return
        }
        detachCallerAbort()
      })

    // This allows the user to use or log the assemblyId even before it has been created for easier debugging
    return Object.assign(promise, { assemblyId: effectiveAssemblyId })
  }

  /**
   * Lint Assembly Instructions locally.
   *
   * If a templateId is provided, the template content is merged with the instructions,
   * just like the API. When a template sets `allow_steps_override=false`, providing
   * `steps` will throw a TEMPLATE_DENIES_STEPS_OVERRIDE error.
   *
   * The `assemblyInstructions` input may be a JSON string, a full instructions object,
   * or a steps-only object (missing the `steps` property).
   */
  async lintAssemblyInstructions(
    options: LintAssemblyInstructionsOptions,
  ): Promise<LintAssemblyInstructionsResult> {
    const { templateId, ...rest } = options
    if (!templateId) {
      return await lintAssemblyInstructionsInternal(rest)
    }

    const template = await this.getTemplate(templateId)
    return await lintAssemblyInstructionsInternal({
      ...rest,
      template: template.content,
    })
  }

  /**
   * Compile a natural-language prompt into validated Assembly Instructions.
   *
   * This creates a zero-upload /ai/chat Assembly, validates the structured response,
   * and lints the generated instructions locally before returning them.
   */
  async compileAssemblyInstructionsFromPrompt(
    options: CompileAssemblyInstructionsFromPromptOptions,
  ): Promise<CompileAssemblyInstructionsResult> {
    const timeout = options.timeout ?? 5 * 60 * 1000

    return await compileAssemblyInstructionsFromPrompt({
      ...options,
      mcpServerUrl: options.mcpServerUrl ?? `${this._endpoint}/mcp`,
      client: {
        runAssemblyInstructionsCompiler: async ({ aiStep }) => {
          const assembly = await this.createAssembly({
            params: {
              steps: {
                ai: aiStep,
              },
            },
            waitForCompletion: true,
            expectedUploads: 0,
            timeout,
          })

          const result = assembly.results?.ai?.[0]
          const resultUrl = result?.url
          if (!resultUrl) {
            throw new Error('No AI response in Assembly results.')
          }

          return {
            response: await fetchJson(resultUrl),
            assemblyUrl: assembly.assembly_ssl_url ?? assembly.assembly_url ?? undefined,
            billedChargeUsd: getResultBilledChargeUsd(result),
            usageBytes: assembly.bytes_usage ?? undefined,
          }
        },
        lintAssemblyInstructions: async (instructionsJson) => {
          const lintResult = await this.lintAssemblyInstructions({
            assemblyInstructions: instructionsJson,
          })
          return lintResult.issues
        },
      },
    })
  }

  /**
   * Mint a short-lived bearer token via POST /token.
   *
   * This uses HTTP Basic Auth (authKey + authSecret) and can optionally request a narrowed scope.
   * If `scope` is omitted, the token inherits the auth key's scope.
   */
  async mintBearerToken(
    options: Omit<MintBearerTokenOptions, 'clientName' | 'endpoint'> & { endpoint?: string } = {},
  ): Promise<BearerTokenResponse> {
    if (this._authToken) {
      throw new Error(
        'Cannot mint bearer tokens when using authToken authentication. Provide authKey + authSecret instead.',
      )
    }

    const result = await mintBearerTokenWithCredentials(
      { authKey: this._authKey, authSecret: this._authSecret },
      {
        ...options,
        clientName: this._clientName,
        endpoint: options.endpoint ?? this._endpoint,
      },
    )

    if (!result.ok) {
      throw new Error(result.error)
    }

    return result.data
  }

  async resumeAssemblyUploads(
    opts: ResumeAssemblyUploadsOptions,
  ): Promise<AssemblyStatusWithUploadUrls> {
    const {
      assemblyUrl,
      files = {},
      uploads = {},
      chunkSize: requestedChunkSize = Number.POSITIVE_INFINITY,
      uploadConcurrency = 10,
      timeout = 24 * 60 * 60 * 1000, // 1 day
      waitForCompletion = false,
      onUploadProgress = () => {},
      onAssemblyProgress = () => {},
      signal,
      uploadBehavior = 'await',
    } = opts

    const startTimeMs = getHrTimeMs()

    const requested = requireAssemblyUrl(assemblyUrl, this._endpoint)
    const assembly: AssemblyStatusWithUploadUrls = await this._fetchAssemblyStatus({
      url: requested.url,
      signal,
    })
    const statusUrl = getResponseAssemblyUrl(assembly, requested, this._endpoint)

    const finishedKeys = new Set<string>()
    for (const upload of assembly.uploads ?? []) {
      const key = getUploadKey(upload.field ?? null, upload.basename ?? null, upload.size)
      if (key) finishedKeys.add(key)
    }
    for (const upload of assembly.tus_uploads ?? []) {
      if (!upload.finished) continue
      const key = getUploadKey(upload.fieldname, upload.filename, upload.size)
      if (key) finishedKeys.add(key)
    }

    const resumeUrls = new Map<string, string>()
    for (const upload of assembly.tus_uploads ?? []) {
      if (upload.finished) continue
      if (!upload.upload_url) continue
      const key = getUploadKey(upload.fieldname, upload.filename, upload.size)
      if (key) resumeUrls.set(key, upload.upload_url)
    }

    const descriptors: UploadDescriptor[] = []

    await pMap(
      Object.entries(files),
      async ([label, path]) => {
        await access(path, constants.F_OK | constants.R_OK)
        const info = await stat(path)
        descriptors.push({
          label,
          path,
          filename: basename(path),
          size: info.size,
        })
      },
      { concurrency: 5 },
    )

    for (const [label, value] of Object.entries(uploads)) {
      descriptors.push({
        label,
        filename: label,
        size: isReadableStream(value) ? undefined : getSizeFromValue(value),
        value,
      })
    }

    const descriptorsToUpload = descriptors.filter((descriptor) => {
      const key = getUploadKey(descriptor.label, descriptor.filename, descriptor.size ?? null)
      return key ? !finishedKeys.has(key) : true
    })

    const uploadUrlsByLabel: Record<string, string> = {}
    for (const descriptor of descriptorsToUpload) {
      if (!descriptor.path) continue
      const key = getUploadKey(descriptor.label, descriptor.filename, descriptor.size ?? null)
      if (!key) continue
      const uploadUrl = resumeUrls.get(key)
      if (uploadUrl) uploadUrlsByLabel[descriptor.label] = uploadUrl
    }

    const streamsMap = buildStreamsMap(descriptorsToUpload)
    pauseStreams(streamsMap)

    if (Object.keys(streamsMap).length > 0) {
      const streamErrorPromise = createStreamErrorPromise(streamsMap)

      const uploadPromise = sendTusRequest({
        clientName: this._clientName,
        streamsMap,
        assembly,
        requestedChunkSize,
        uploadConcurrency,
        onProgress: onUploadProgress,
        signal,
        uploadUrls: uploadUrlsByLabel,
        uploadBehavior,
      })

      await Promise.race([uploadPromise, streamErrorPromise])
      const { uploadUrls } = await uploadPromise
      if (uploadBehavior !== 'await' && Object.keys(uploadUrls).length > 0) {
        assembly.upload_urls = uploadUrls
      }
    }

    const latestAssembly: AssemblyStatusWithUploadUrls = await this._fetchAssemblyStatus({
      url: statusUrl,
      signal,
    })
    if (uploadBehavior !== 'await' && assembly.upload_urls) {
      latestAssembly.upload_urls = assembly.upload_urls
    }
    const shouldWaitForCompletion = waitForCompletion && uploadBehavior === 'await'
    if (!shouldWaitForCompletion) return latestAssembly

    if (latestAssembly.assembly_id == null) {
      throw new InconsistentResponseError(
        'Server returned an assembly response without an assembly_id after resuming uploads',
      )
    }

    const awaitResult = await this.awaitAssemblyCompletion(latestAssembly.assembly_id, {
      timeout,
      onAssemblyProgress,
      startTimeMs,
      assemblyUrl: statusUrl,
      signal,
    })
    checkResult(awaitResult)
    return awaitResult
  }

  async awaitAssemblyCompletion(
    assemblyId: string,
    {
      onAssemblyProgress = () => {},
      timeout,
      startTimeMs = getHrTimeMs(),
      interval = 1000,
      assemblyUrl,
      signal,
      onPoll,
    }: AwaitAssemblyCompletionOptions = {},
  ): Promise<AssemblyStatus> {
    assert.ok(assemblyId)
    const url =
      assemblyUrl == null ? undefined : requireAssemblyUrl(assemblyUrl, this._endpoint).url

    let lastResult: AssemblyStatus | undefined

    const fetchAssemblyStatus = (): Promise<AssemblyStatus> => {
      return url
        ? this._fetchAssemblyStatus({ url, signal })
        : this.getAssembly(assemblyId, { signal })
    }

    while (true) {
      // Check if caller wants to stop polling early
      if (onPoll?.() === false && lastResult) {
        return lastResult
      }

      // Check if aborted before making the request
      if (signal?.aborted) {
        throw signal.reason ?? new DOMException('Aborted', 'AbortError')
      }

      const result = await fetchAssemblyStatus()
      lastResult = result

      // If 'ok' is not in result, it implies a terminal state (e.g., error, completed, canceled).
      // If 'ok' is present, then we check if it's one of the non-terminal polling states.
      if (
        !('ok' in result) ||
        (result.ok !== 'ASSEMBLY_UPLOADING' &&
          result.ok !== 'ASSEMBLY_EXECUTING' &&
          // ASSEMBLY_REPLAYING is not a valid 'ok' status for polling, it means it's done replaying.
          // The API does not seem to have an ASSEMBLY_REPLAYING status in the typical polling loop.
          // It's usually a final status from the replay endpoint.
          // For polling, we only care about UPLOADING and EXECUTING.
          // If a replay operation puts it into a pollable state, that state would be EXECUTING.
          result.ok !== 'ASSEMBLY_REPLAYING') // This line might need review based on actual API behavior for replayed assembly polling
      ) {
        return result // Done!
      }

      try {
        onAssemblyProgress(result)
      } catch (err) {
        log('Caught onAssemblyProgress error', err)
      }

      const nowMs = getHrTimeMs()
      if (timeout != null && nowMs - startTimeMs >= timeout) {
        throw new PollingTimeoutError('Polling timed out')
      }

      // Make the sleep abortable, ensuring listener cleanup to prevent memory leaks
      await new Promise<void>((resolve, reject) => {
        const timeoutId = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort)
          resolve()
        }, interval)

        function onAbort() {
          clearTimeout(timeoutId)
          reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
        }

        signal?.addEventListener('abort', onAbort, { once: true })
      })
    }
  }

  maybeThrowInconsistentResponseError(message: string) {
    const err = new InconsistentResponseError(message)

    // @TODO, once our schemas have matured, we should remove the option and always throw the error here.
    // But as it stands, schemas are new, and we can't easily update all customer's node-sdks,
    // so there will be a long tail of throws if we enable this now.
    if (this._validateResponses) {
      throw err
    }

    console.error(
      `---\nPlease report this error to Transloadit (support@transloadit.com). We are working on better schemas for our API and this looks like something we do not cover yet: \n\n${err}\nThank you in advance!\n---\n`,
    )
  }

  /**
   * Cancel the assembly
   *
   * @param assemblyId assembly ID
   * @returns after the assembly is deleted
   */
  async cancelAssembly(assemblyId: string): Promise<AssemblyStatus> {
    const assembly = await this.getAssembly(assemblyId)
    checkAssemblyUrls(assembly)
    const segment = encodePathSegment(assemblyId, 'assemblyId')
    const requested = { segment, url: `${this._endpoint}/assemblies/${segment}` }
    const rawResult = await this._remoteJson<Record<string, unknown>, OptionalAuthParams>({
      url: getResponseAssemblyUrl(assembly, requested, this._endpoint),
      isTrustedUrl: true,
      method: 'delete',
    })

    const parsedResult = zodParseWithContext(assemblyStatusSchema, rawResult)

    if (!parsedResult.success) {
      this.maybeThrowInconsistentResponseError(
        `The API responded with data that does not match the expected schema while cancelling Assembly: ${assemblyId}.\n${parsedResult.humanReadable}`,
      )
    }

    checkAssemblyUrls(rawResult as AssemblyStatus)
    return rawResult as AssemblyStatus
  }

  /**
   * Replay an Assembly
   *
   * @param assemblyId of the assembly to replay
   * @param optional params
   * @returns after the replay is started
   */
  async replayAssembly(
    assemblyId: string,
    params: ReplayAssemblyParams = {},
  ): Promise<ReplayAssemblyResponse> {
    const result: ReplayAssemblyResponse = await this._remoteJson({
      urlSuffix: `/assemblies/${encodePathSegment(assemblyId, 'assemblyId')}/replay`,
      method: 'post',
      ...(Object.keys(params).length > 0 && { params }),
    })
    checkResult(result)
    return result
  }

  /**
   * Replay an Assembly notification
   *
   * @param assemblyId of the assembly whose notification to replay
   * @param optional params
   * @returns after the replay is started
   */
  async replayAssemblyNotification(
    assemblyId: string,
    params: ReplayAssemblyNotificationParams = {},
  ): Promise<ReplayAssemblyNotificationResponse> {
    return await this._remoteJson({
      urlSuffix: `/assembly_notifications/${encodePathSegment(assemblyId, 'assemblyId')}/replay`,
      method: 'post',
      ...(Object.keys(params).length > 0 && { params }),
    })
  }

  /**
   * List all assemblies
   *
   * @param params optional request options
   * @returns list of Assemblies
   */
  async listAssemblies(
    params?: ListAssembliesParams,
  ): Promise<PaginationListWithCount<AssemblyIndexItem>> {
    const rawResponse = await this._remoteJson<
      PaginationListWithCount<Record<string, unknown>>,
      ListAssembliesParams
    >({
      urlSuffix: '/assemblies',
      method: 'get',
      params: params || {},
    })

    if (
      rawResponse == null ||
      typeof rawResponse !== 'object' ||
      !Array.isArray(rawResponse.items)
    ) {
      throw new InconsistentResponseError(
        'API response for listAssemblies is malformed or missing items array',
      )
    }

    const parsedResult = zodParseWithContext(assemblyIndexSchema, rawResponse.items)

    if (!parsedResult.success) {
      this.maybeThrowInconsistentResponseError(
        `API response for listAssemblies contained items that do not match the expected schema.\n${parsedResult.humanReadable}`,
      )
    }

    return {
      items: rawResponse.items as AssemblyIndex,
      count: rawResponse.count,
    }
  }

  streamAssemblies(params: ListAssembliesParams): Readable {
    return new PaginationStream(async (page) => this.listAssemblies({ ...params, page }))
  }

  /**
   * Get an Assembly
   *
   * @param assemblyId the Assembly Id
   * @param options optional request options
   * @returns the retrieved Assembly
   */
  async getAssembly(
    assemblyId: string,
    options?: { signal?: AbortSignal },
  ): Promise<AssemblyStatus> {
    return await this._fetchAssemblyStatus({
      assemblyId,
      signal: options?.signal,
    })
  }

  private async _fetchAssemblyStatus({
    assemblyId,
    url,
    signal,
  }: {
    assemblyId?: string
    url?: string
    signal?: AbortSignal
  }): Promise<AssemblyStatus> {
    const rawResult = await this._remoteJson<Record<string, unknown>, OptionalAuthParams>({
      url,
      urlSuffix: url ? undefined : `/assemblies/${encodePathSegment(assemblyId, 'assemblyId')}`,
      isTrustedUrl: Boolean(url),
      signal,
    })

    const parsedResult = zodParseWithContext(assemblyStatusSchema, rawResult)

    if (!parsedResult.success) {
      const label = assemblyId ?? url ?? 'unknown'
      this.maybeThrowInconsistentResponseError(
        `The API responded with data that does not match the expected schema while getting Assembly: ${label}.\n${parsedResult.humanReadable}`,
      )
    }

    checkAssemblyUrls(rawResult as AssemblyStatus)
    return rawResult as AssemblyStatus
  }

  /**
   * Create a Credential
   *
   * @param params optional request options
   * @returns when the Credential is created
   */
  async createTemplateCredential(
    params: CreateTemplateCredentialParams,
  ): Promise<TemplateCredentialResponse> {
    return await this._remoteJson({
      urlSuffix: '/template_credentials',
      method: 'post',
      params: params || {},
    })
  }

  /**
   * Edit a Credential
   *
   * @param credentialId the Credential ID
   * @param params optional request options
   * @returns when the Credential is edited
   */
  async editTemplateCredential(
    credentialId: string,
    params: CreateTemplateCredentialParams,
  ): Promise<TemplateCredentialResponse> {
    return await this._remoteJson({
      urlSuffix: `/template_credentials/${encodePathSegment(credentialId, 'credentialId')}`,
      method: 'put',
      params: params || {},
    })
  }

  /**
   * Delete a Credential
   *
   * @param credentialId the Credential ID
   * @returns when the Credential is deleted
   */
  async deleteTemplateCredential(credentialId: string): Promise<BaseResponse> {
    return await this._remoteJson({
      urlSuffix: `/template_credentials/${encodePathSegment(credentialId, 'credentialId')}`,
      method: 'delete',
    })
  }

  /**
   * Get a Credential
   *
   * @param credentialId the Credential ID
   * @returns when the Credential is retrieved
   */
  async getTemplateCredential(credentialId: string): Promise<TemplateCredentialResponse> {
    return await this._remoteJson({
      urlSuffix: `/template_credentials/${encodePathSegment(credentialId, 'credentialId')}`,
      method: 'get',
    })
  }

  /**
   * List all TemplateCredentials
   *
   * @param params optional request options
   * @returns the list of templates
   */
  async listTemplateCredentials(
    params?: ListTemplateCredentialsParams,
  ): Promise<TemplateCredentialsResponse> {
    return await this._remoteJson({
      urlSuffix: '/template_credentials',
      method: 'get',
      params: params || {},
    })
  }

  streamTemplateCredentials(params: ListTemplateCredentialsParams) {
    return new PaginationStream(async (page) => ({
      items: (await this.listTemplateCredentials({ ...params, page })).credentials,
    }))
  }

  /**
   * Create an Assembly Template
   *
   * @param params optional request options
   * @returns when the template is created
   */
  async createTemplate(params: CreateTemplateParams): Promise<TemplateResponse> {
    return await this._remoteJson({
      urlSuffix: '/templates',
      method: 'post',
      params: params || {},
    })
  }

  /**
   * Edit an Assembly Template
   *
   * @param templateId the template ID
   * @param params optional request options
   * @returns when the template is edited
   */
  async editTemplate(templateId: string, params: EditTemplateParams): Promise<TemplateResponse> {
    return await this._remoteJson({
      urlSuffix: `/templates/${encodeTemplatePath(templateId)}`,
      method: 'put',
      params: params || {},
    })
  }

  /**
   * Delete an Assembly Template
   *
   * @param templateId the template ID
   * @returns when the template is deleted
   */
  async deleteTemplate(templateId: string): Promise<BaseResponse> {
    return await this._remoteJson({
      urlSuffix: `/templates/${encodeTemplatePath(templateId)}`,
      method: 'delete',
    })
  }

  /** Revoke the signing Auth Key itself, without granting access to other workspace keys. */
  async revokeOwnAuthKey(): Promise<void> {
    const result = await this._remoteJson<
      unknown,
      OptionalAuthParams & { action: 'revoke_auth_key' }
    >({
      urlSuffix: '/auth_keys/self',
      method: 'delete',
      params: { action: 'revoke_auth_key' },
    })
    checkResult(result)
    z.object({ ok: z.literal('AUTH_KEY_DELETED') }).parse(result)
  }

  /**
   * Get an Assembly Template
   *
   * @param templateId the template ID
   * @returns when the template is retrieved
   */
  async getTemplate(templateId: string): Promise<TemplateResponse> {
    return await this._remoteJson({
      urlSuffix: `/templates/${encodeTemplatePath(templateId)}`,
      method: 'get',
    })
  }

  /**
   * List all Assembly Templates
   *
   * @param params optional request options
   * @returns the list of templates
   */
  async listTemplates(
    params?: ListTemplatesParams,
  ): Promise<PaginationListWithCount<ListedTemplate>> {
    return await this._remoteJson({
      urlSuffix: '/templates',
      method: 'get',
      params: params || {},
    })
  }

  streamTemplates(params?: ListTemplatesParams): PaginationStream<ListedTemplate> {
    return new PaginationStream(async (page) => this.listTemplates({ ...params, page }))
  }

  /** Declare a directory public for unsigned Storage Built-ins. Requires dam:write scope. */
  async publishStoragePrefix(
    prefix: string,
    options?: { signal?: AbortSignal },
  ): Promise<StoragePublicPrefixDeclared> {
    const result = await this._remoteJson<unknown, OptionalAuthParams & { prefix: string }>({
      urlSuffix: '/storage/public_prefixes',
      method: 'post',
      params: { prefix: normalizeStoragePublicPrefix(prefix) },
      signal: options?.signal,
    })
    checkResult(result)
    return storagePublicPrefixDeclaredSchema.parse(result)
  }

  /** Revoke origin access to a public directory; cached or downloaded bytes cannot be recalled. */
  async unpublishStoragePrefix(
    prefix: string,
    options?: { signal?: AbortSignal },
  ): Promise<StoragePublicPrefixRevoked> {
    const result = await this._remoteJson<unknown, OptionalAuthParams & { prefix: string }>({
      urlSuffix: '/storage/public_prefixes',
      method: 'delete',
      params: { prefix: normalizeStoragePublicPrefix(prefix) },
      signal: options?.signal,
    })
    checkResult(result)
    return storagePublicPrefixRevokedSchema.parse(result)
  }

  /** List the workspace's explicitly public directories through the ordinary signed API. */
  async listPublicStoragePrefixes(options?: {
    signal?: AbortSignal
  }): Promise<StoragePublicPrefixes> {
    const result = await this._remoteJson({
      urlSuffix: '/storage/public_prefixes',
      method: 'get',
      signal: options?.signal,
    })
    checkResult(result)
    return storagePublicPrefixesSchema.parse(result)
  }

  /**
   * Get account Billing details for a specific month
   *
   * @param month the date for the required billing in the format yyyy-mm
   * @returns with billing data
   * @see https://transloadit.com/docs/api/bill-date-get/
   */
  async getBill(month: string): Promise<BillResponse> {
    return await this._remoteJson({
      urlSuffix: `/bill/${encodePathSegment(month, 'month')}`,
      method: 'get',
    })
  }

  calcSignature(
    params: CreateAssemblyParams | OptionalAuthParams,
    algorithm?: string,
  ): { signature: string; params: string } {
    if (!this._authKey || !this._authSecret) {
      throw new Error('Cannot sign params without authKey and authSecret.')
    }
    const jsonParams = this._prepareParams(params)
    const signature = this._calcSignature(jsonParams, algorithm)

    return { signature, params: jsonParams }
  }

  /**
   * Construct a signed Smart CDN URL. See https://transloadit.com/docs/topics/signature-authentication/#smart-cdn.
   */
  getSignedSmartCDNUrl(opts: SmartCDNUrlOptions): string {
    if (!this._authKey || !this._authSecret) {
      throw new Error('authKey and authSecret are required to sign Smart CDN URLs.')
    }
    return getSignedSmartCdnUrl({
      ...opts,
      authKey: this._authKey,
      authSecret: this._authSecret,
    })
  }

  private _calcSignature(toSign: string, algorithm: string = this.#signatureAlgorithm): string {
    if (!this._authSecret) {
      throw new Error('Cannot sign params without authSecret.')
    }
    return signParamsSync(toSign, this._authSecret, algorithm)
  }

  // Sets the multipart/form-data for POST, PUT and DELETE requests, including
  // the streams, the signed params, and any additional fields.
  // Returns the signature, if any.
  private _appendForm(
    form: FormData,
    params: OptionalAuthParams,
    fields?: Fields,
  ): string | undefined {
    const shouldSign = Boolean(this._authKey && this._authSecret)
    let jsonParams = JSON.stringify(params ?? {})
    let signature: string | undefined

    if (shouldSign) {
      const sigData = this.calcSignature(params)
      jsonParams = sigData.params
      signature = sigData.signature
    }

    form.append('params', jsonParams)

    if (fields != null) {
      for (const [key, val] of Object.entries(fields)) {
        form.append(key, val)
      }
    }

    if (signature) {
      form.append('signature', signature)
    }
    return signature
  }

  // Implements HTTP GET query params, handling the case where the url already
  // has params.
  private _appendParamsToUrl(url: string, params: OptionalAuthParams): string {
    const prefix = url.indexOf('?') === -1 ? '?' : '&'

    const shouldSign = Boolean(this._authKey && this._authSecret)
    if (!shouldSign) {
      const jsonParams = JSON.stringify(params ?? {})
      return `${url}${prefix}params=${encodeURIComponent(jsonParams)}`
    }

    const { signature, params: jsonParams } = this.calcSignature(params)

    return `${url}${prefix}signature=${signature}&params=${encodeURIComponent(jsonParams)}`
  }

  // Responsible for including auth parameters in all requests
  private _prepareParams(paramsIn?: OptionalAuthParams): string {
    // Keep defaults request-local so reused params do not retain an expired timestamp or key.
    const params = {
      ...paramsIn,
      auth: { ...paramsIn?.auth },
    }
    if (params.auth.key == null) {
      params.auth.key = this._authKey
    }
    if (params.auth.expires == null) {
      params.auth.expires = this._getExpiresDate()
    }

    return JSON.stringify(params)
  }

  // We want to mock this method
  private _getExpiresDate(): string {
    const expiresDate = new Date()
    expiresDate.setDate(expiresDate.getDate() + 1)
    return expiresDate.toISOString()
  }

  // Responsible for making API calls. Automatically sends streams with any POST,
  // PUT or DELETE requests. Automatically adds signature parameters to all
  // requests. Also automatically parses the JSON response.
  private async _remoteJson<TRet, TParams extends OptionalAuthParams>(opts: {
    urlSuffix?: string
    url?: string
    isTrustedUrl?: boolean
    timeout?: Delays
    method?: 'delete' | 'get' | 'patch' | 'post' | 'put'
    params?: TParams
    /** Sign the request's method and path into `params.auth`, as Storage requests require. */
    signEndpoint?: boolean
    /** Sign a fresh random top-level `nonce` into every attempt, as the Portal routes accept. */
    signNonce?: boolean
    fields?: Fields
    headers?: Headers
    signal?: AbortSignal
  }): Promise<TRet> {
    const {
      urlSuffix,
      url: urlInput,
      isTrustedUrl = false,
      timeout = { request: this._defaultTimeout },
      method = 'get',
      params: paramsInput = {},
      signEndpoint = false,
      signNonce = false,
      fields,
      headers,
      signal,
    } = opts

    // Allow providing either a `urlSuffix` or a full `url`
    if (!urlSuffix && !urlInput) throw new Error('No URL provided')
    let url = urlInput || `${this._endpoint}${urlSuffix}`
    if (urlInput && !isTrustedUrl) {
      const allowed = new URL(this._endpoint)
      const candidate = new URL(urlInput)
      if (allowed.origin !== candidate.origin) {
        throw new Error(`Untrusted URL: ${candidate.origin}`)
      }
    }

    const requested: OptionalAuthParams = paramsInput
    const params: OptionalAuthParams = signEndpoint
      ? {
          ...requested,
          auth: { ...requested.auth, method: method.toUpperCase(), path: new URL(url).pathname },
        }
      : requested

    const baseUrl = url

    // todo use got.retry instead because we are no longer using FormData (which is a stream and can only be used once)
    // https://github.com/sindresorhus/got/issues/1282
    for (let retryCount = 0; ; retryCount++) {
      let form: FormData | undefined
      let signature: string | undefined
      const attemptParams: OptionalAuthParams = signNonce
        ? { ...params, nonce: randomUUID() }
        : params

      url = method === 'get' ? this._appendParamsToUrl(baseUrl, attemptParams) : baseUrl
      if (method === 'get') signature = /[?&]signature=([^&]+)/.exec(url)?.[1]
      if (retryCount === 0) log('Sending request', method, baseUrl.split('?')[0])

      if (method === 'post' || method === 'patch' || method === 'put' || method === 'delete') {
        form = new FormData()
        signature = this._appendForm(form, attemptParams, fields)
      }

      const requestOpts: OptionsOfJSONResponseBody = {
        followRedirect: this.#followRedirects,
        retry: this._gotRetry,
        body: form,
        timeout,
        headers: {
          'Transloadit-Client': this._clientName,
          'User-Agent': undefined, // Remove got's user-agent
          ...(this._authToken ? { Authorization: `Bearer ${this._authToken}` } : {}),
          ...this.#extraHeaders,
          ...headers,
        },
        hooks: { beforeRedirect: [checkRedirects(url, Object.keys(this.#extraHeaders))] },
        responseType: 'json',
        signal,
      }

      try {
        const request = got[method]<TRet>(url, requestOpts)
        const { body, statusCode } = await request
        // redirect_url responses can contain a valid Assembly, but an empty redirect cannot
        // fulfill an API request. Keep its Location unfollowed without reporting empty success.
        if (
          !this.#followRedirects &&
          statusCode >= 300 &&
          statusCode < 400 &&
          (body === null || typeof body !== 'object')
        ) {
          throw new InconsistentResponseError(
            'The API returned a redirect without a JSON object while redirects are disabled.',
          )
        }
        return body
      } catch (err) {
        if (!(err instanceof RequestError)) throw err
        const trimError = (): void =>
          trimRequestError(err, {
            headers: this.#extraHeaders,
            // Without the algorithm, whose colon a response may repeat in another encoding.
            values: [this._authToken, signature?.split(':').at(-1)].filter(isPresent),
          })

        if (err instanceof HTTPError) {
          const { statusCode, body } = err.response
          logWarn('HTTP error', statusCode, body)

          // check whether we should retry
          // https://transloadit.com/blog/2012/04/introducing-rate-limiting/
          const retryAfterHeader = err.response?.headers?.['retry-after']
          const retryAfterSeconds =
            typeof retryAfterHeader === 'string' ? Number(retryAfterHeader) : undefined
          const retryInFromInfo =
            typeof body === 'object' &&
            body != null &&
            'info' in body &&
            typeof body.info === 'object' &&
            body.info != null &&
            'retryIn' in body.info &&
            typeof body.info.retryIn === 'number' &&
            body.info.retryIn > 0
              ? body.info.retryIn
              : undefined
          const retryInSec =
            retryInFromInfo ??
            (typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0
              ? retryAfterSeconds
              : undefined)
          const shouldRetry =
            retryCount < this._maxRetries && // 413 taken from https://transloadit.com/blog/2012/04/introducing-rate-limiting/
            // todo can 413 be removed?
            ((statusCode === 413 &&
              body &&
              typeof body === 'object' &&
              body.error === 'RATE_LIMIT_REACHED') ||
              statusCode === 429)

          if (shouldRetry) {
            const retryDelaySec = retryInSec ?? 1
            logWarn(
              `Rate limit reached, retrying request in approximately ${retryDelaySec} seconds.`,
            )
            const retryInMs = 1000 * (retryDelaySec * (1 + 0.1 * Math.random()))
            await delay(retryInMs)
            // Retry
          } else {
            trimError()
            throw new ApiError({
              cause: err,
              body: err.response?.body as TransloaditErrorResponseBody | undefined,
            }) // todo don't assert type
          }
        } else {
          trimError()
          throw err
        }
      }
    }
  }
}
