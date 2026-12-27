import type { IncomingMessage, Server, ServerResponse } from 'node:http'

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'

import {
  getSignedSmartCdnUrl,
  parseSmartCdnUrl,
  signParamsSync,
} from '../../packages/utils/src/node.ts'

export interface MockTransloaditServerOptions {
  workspace?: string
  authKey?: string
  authSecret?: string
  /** Number of pending token polls before auto-approving device login (0 = approve immediately, Infinity = require explicit GET /c/cli-auth). */
  deviceAutoApproveAfterPolls?: number
  /** Number of ASSEMBLY_EXECUTING polls after upload completes before returning ASSEMBLY_COMPLETED. */
  asyncExecutionPolls?: number
}

export interface MockRequestLogEntry {
  method: string
  path: string
  statusCode: number
  timestampMs: number
}

export interface MockWebhookDelivery {
  assemblyId: string
  notifyUrl: string
  statusCode: number
  ok: boolean
}

export interface StoredMockAsset {
  workspace: string
  asset_id: string
  version_id: string
  path: string
  size: number
  mime: string
  md5hash: string
  sha256: string
  width?: number
  height?: number
  bytes: Buffer
}

interface DeviceSession {
  deviceCode: string
  userCode: string
  approved: boolean
  denied: boolean
  pollCount: number
}

interface TusUploadSession {
  id: string
  assemblyId: string
  fieldname: string
  filename: string
  expectedLength: number | null
  offset: number
  chunks: Buffer[]
  completed: boolean
}

interface AssemblyRecord {
  assemblyId: string
  steps: Record<string, Record<string, unknown>>
  notifyUrl?: string
  expectedUploads: number
  uploadedFiles: Array<{ fieldname: string; filename: string; bytes: Buffer }>
  status: 'ASSEMBLY_UPLOADING' | 'ASSEMBLY_EXECUTING' | 'ASSEMBLY_COMPLETED'
  executionPollsRemaining: number
  results: Record<string, Array<Record<string, unknown>>>
  uploads: Array<Record<string, unknown>>
  webhookDispatched: boolean
}

const DEVICE_ALPHABET = 'BCDFGHJKLMNPQRSTVWXZ23456789'

function generateDamId(seed: string): string {
  // 16 bytes -> 22 base64url chars ending in [AQgw], matching canonical damIdPattern.
  return createHash('sha256').update(seed).digest().subarray(0, 16).toString('base64url')
}

function generateUserCode(counter: number): string {
  const bytes = createHash('sha256').update(`device-code-${counter}`).digest()
  let code = ''
  for (let index = 0; index < 8; index++) {
    if (index === 4) code += '-'
    code += DEVICE_ALPHABET[bytes[index] % DEVICE_ALPHABET.length]
  }
  return code
}

async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
  }
  return Buffer.concat(chunks)
}

function parseMultipartFields(body: Buffer, contentType: string): Record<string, string> {
  const match = contentType.match(/boundary=(?:"([^"]+)"|([^;\s]+))/i)
  if (!match) return {}
  const boundary = match[1] ?? match[2]
  const raw = body.toString('utf8')
  const parts = raw.split(`--${boundary}`)
  const fields: Record<string, string> = {}
  for (const part of parts) {
    const headerEnd = part.indexOf('\r\n\r\n')
    if (headerEnd === -1) continue
    const headers = part.slice(0, headerEnd)
    const nameMatch = headers.match(/name="([^"]+)"/)
    if (!nameMatch) continue
    const value = part.slice(headerEnd + 4).replace(/\r\n$/, '')
    fields[nameMatch[1]] = value
  }
  return fields
}

function parseFormFields(body: Buffer, contentType: string): Record<string, string> {
  if (contentType.includes('multipart/form-data')) {
    return parseMultipartFields(body, contentType)
  }
  if (contentType.includes('application/x-www-form-urlencoded')) {
    const out: Record<string, string> = {}
    for (const [key, value] of new URLSearchParams(body.toString('utf8'))) {
      out[key] = value
    }
    return out
  }
  if (contentType.includes('application/json')) {
    try {
      const parsed: unknown = JSON.parse(body.toString('utf8'))
      if (typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)) {
        const out: Record<string, string> = {}
        for (const [key, value] of Object.entries(parsed)) {
          out[key] = typeof value === 'string' ? value : JSON.stringify(value)
        }
        return out
      }
    } catch {
      return {}
    }
  }
  return {}
}

function parseTusMetadata(header: string | undefined): Record<string, string> {
  if (!header) return {}
  const result: Record<string, string> = {}
  for (const pair of header.split(',')) {
    const trimmed = pair.trim()
    if (!trimmed) continue
    const [key, encoded] = trimmed.split(/\s+/, 2)
    if (!key) continue
    result[key] = encoded ? Buffer.from(encoded, 'base64').toString('utf8') : ''
  }
  return result
}

function inferMimeFromFilename(filename: string): string {
  const lower = filename.toLowerCase()
  if (lower.endsWith('.png')) return 'image/png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg'
  if (lower.endsWith('.webp')) return 'image/webp'
  if (lower.endsWith('.avif')) return 'image/avif'
  if (lower.endsWith('.mp4') || lower.endsWith('.mov')) return 'video/mp4'
  if (lower.endsWith('.m3u8')) return 'application/vnd.apple.mpegurl'
  if (lower.endsWith('.ts')) return 'video/mp2t'
  if (lower.endsWith('.mp3')) return 'audio/mpeg'
  if (lower.endsWith('.wav')) return 'audio/wav'
  if (lower.endsWith('.pdf')) return 'application/pdf'
  if (lower.endsWith('.md')) return 'text/markdown'
  if (lower.endsWith('.srt')) return 'application/x-subrip'
  if (lower.endsWith('.json')) return 'application/json'
  return 'application/octet-stream'
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStorageRobot(robot: unknown): boolean {
  return robot === '/transloadit/store' || robot === '/tl/store'
}

/**
 * Deterministic local Transloadit API, device-login, tus, `/transloadit/store`, Smart CDN,
 * and webhook mock server. Binds strictly to `127.0.0.1` so zero real credentials or external
 * network egress are ever used.
 */
export class MockTransloaditServer {
  readonly workspace: string
  readonly authKey: string
  readonly authSecret: string
  readonly requestLog: MockRequestLogEntry[] = []
  readonly webhookDeliveries: MockWebhookDelivery[] = []
  readonly storedAssets = new Map<string, StoredMockAsset>()
  readonly storedAssetsById = new Map<string, StoredMockAsset>()
  readonly publicPrefixes = new Map<string, string>()

  #server: Server | undefined
  #origin = ''
  #deviceAutoApproveAfterPolls: number
  #asyncExecutionPolls: number
  #deviceCounter = 0
  #deviceSessions = new Map<string, DeviceSession>()
  #deviceByUserCode = new Map<string, DeviceSession>()
  #templates = new Map<string, { id: string; name: string; content: unknown }>()
  #assemblies = new Map<string, AssemblyRecord>()
  #tusUploads = new Map<string, TusUploadSession>()

  constructor(options: MockTransloaditServerOptions = {}) {
    this.workspace = options.workspace ?? 'mock-onboard'
    this.authKey = options.authKey ?? 'mock_key_deterministic_001'
    this.authSecret = options.authSecret ?? 'mock_secret_deterministic_001'
    this.#deviceAutoApproveAfterPolls = options.deviceAutoApproveAfterPolls ?? 1
    this.#asyncExecutionPolls = options.asyncExecutionPolls ?? 0
  }

  get origin(): string {
    if (!this.#origin) throw new Error('MockTransloaditServer has not been started')
    return this.#origin
  }

  setAsyncExecutionPolls(polls: number): void {
    this.#asyncExecutionPolls = polls
  }

  async start(): Promise<string> {
    if (this.#server) return this.#origin
    const server = createServer((req, res) => {
      void this.#handle(req, res).catch((error: unknown) => {
        const message = error instanceof Error ? error.message : String(error)
        this.#sendJson(req, res, 500, { error: 'MOCK_SERVER_ERROR', message })
      })
    })
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', () => {
        server.off('error', reject)
        resolve()
      })
    })
    const address = server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind mock server to loopback port')
    }
    this.#server = server
    this.#origin = `http://127.0.0.1:${address.port}`
    return this.#origin
  }

  async stop(): Promise<void> {
    if (!this.#server) return
    const server = this.#server
    this.#server = undefined
    this.#origin = ''
    await new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()))
      server.closeAllConnections()
    })
  }

  approveDeviceByUserCode(userCode: string): boolean {
    const session = this.#deviceByUserCode.get(userCode)
    if (!session) return false
    session.approved = true
    return true
  }

  denyDeviceByUserCode(userCode: string): boolean {
    const session = this.#deviceByUserCode.get(userCode)
    if (!session) return false
    session.denied = true
    return true
  }

  #sendJson(req: IncomingMessage, res: ServerResponse, statusCode: number, body: unknown): void {
    const payload = JSON.stringify(body)
    const parsedUrl = new URL(req.url ?? '/', this.#origin || 'http://127.0.0.1')
    this.requestLog.push({
      method: req.method ?? 'GET',
      path: parsedUrl.pathname,
      statusCode,
      timestampMs: Date.now(),
    })
    res.writeHead(statusCode, {
      'content-type': 'application/json; charset=utf-8',
      'content-length': String(Buffer.byteLength(payload)),
    })
    res.end(payload)
  }

  #verifySignedRequest(
    paramsRaw: string | undefined,
    signatureRaw: string | undefined,
  ): { ok: true; params: Record<string, unknown> } | { ok: false; error: string; message: string } {
    if (!paramsRaw) {
      return { ok: false, error: 'NO_PARAMS_FIELD', message: 'Missing params field' }
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(paramsRaw)
    } catch {
      return { ok: false, error: 'INVALID_PARAMS_JSON', message: 'Invalid params JSON' }
    }
    if (!isRecord(parsed)) {
      return { ok: false, error: 'INVALID_PARAMS', message: 'Params must be an object' }
    }
    const auth = isRecord(parsed.auth) ? parsed.auth : undefined
    if (!auth || auth.key !== this.authKey) {
      return { ok: false, error: 'GET_ACCOUNT_UNKNOWN_AUTH_KEY', message: 'Unknown auth key' }
    }
    if (!signatureRaw) {
      return { ok: false, error: 'NO_SIGNATURE_FIELD', message: 'Missing request signature' }
    }
    const algo = signatureRaw.includes(':') ? signatureRaw.split(':', 1)[0] : 'sha1'
    const expected = signParamsSync(paramsRaw, this.authSecret, algo)
    const expectedNoPrefix = expected.split(':').slice(1).join(':')
    const candidate = signatureRaw.includes(':') ? signatureRaw : `${algo}:${signatureRaw}`
    const actualBuf = Buffer.from(candidate)
    const expectedBuf = Buffer.from(expected)
    const plainMatch =
      !signatureRaw.includes(':') &&
      Buffer.from(signatureRaw).length === Buffer.from(expectedNoPrefix).length &&
      timingSafeEqual(Buffer.from(signatureRaw), Buffer.from(expectedNoPrefix))
    const prefixedMatch =
      actualBuf.length === expectedBuf.length && timingSafeEqual(actualBuf, expectedBuf)
    if (!prefixedMatch && !plainMatch) {
      return { ok: false, error: 'INVALID_SIGNATURE', message: 'Signature verification failed' }
    }
    return { ok: true, params: parsed }
  }

  async #handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const method = (req.method ?? 'GET').toUpperCase()
    const url = new URL(req.url ?? '/', this.#origin)
    const pathname = url.pathname

    // 1. Device login flow
    if (method === 'POST' && pathname === '/cli/device_authorizations') {
      await readBody(req)
      this.#deviceCounter += 1
      const deviceCode = `mock_device_${this.#deviceCounter}_${randomBytes(6).toString('hex')}`
      const userCode = generateUserCode(this.#deviceCounter)
      const session: DeviceSession = {
        deviceCode,
        userCode,
        approved: false,
        denied: false,
        pollCount: 0,
      }
      this.#deviceSessions.set(deviceCode, session)
      this.#deviceByUserCode.set(userCode, session)
      this.#sendJson(req, res, 200, {
        ok: 'CLI_DEVICE_AUTHORIZATION_CREATED',
        device_code: deviceCode,
        user_code: userCode,
        verification_url: `${this.#origin}/c/cli-auth?code=${userCode}`,
        expires_in: 600,
        interval: 1,
      })
      return
    }

    if (method === 'GET' && pathname === '/c/cli-auth') {
      const code = url.searchParams.get('code') ?? ''
      const approved = this.approveDeviceByUserCode(code)
      this.#sendJson(req, res, approved ? 200 : 404, {
        ok: approved ? 'CLI_DEVICE_APPROVED' : undefined,
        error: approved ? undefined : 'CLI_DEVICE_AUTHORIZATION_NOT_FOUND',
        user_code: code,
      })
      return
    }

    if (method === 'POST' && pathname === '/cli/device_authorizations/token') {
      const body = await readBody(req)
      const fields = parseFormFields(body, req.headers['content-type'] ?? '')
      const session = this.#deviceSessions.get(fields.device_code ?? '')
      if (!session) {
        this.#sendJson(req, res, 404, {
          error: 'CLI_DEVICE_AUTHORIZATION_NOT_FOUND',
          message: 'Device code not found',
        })
        return
      }
      session.pollCount += 1
      if (session.denied) {
        this.#sendJson(req, res, 403, {
          error: 'CLI_DEVICE_AUTHORIZATION_DENIED',
          message: 'Login refused.',
        })
        return
      }
      if (!session.approved && session.pollCount > this.#deviceAutoApproveAfterPolls) {
        session.approved = true
      }
      if (!session.approved) {
        this.#sendJson(req, res, 200, {
          ok: 'CLI_DEVICE_AUTHORIZATION_PENDING',
          expires_in: 590,
        })
        return
      }
      this.#deviceSessions.delete(session.deviceCode)
      this.#sendJson(req, res, 200, {
        ok: 'CLI_DEVICE_AUTHORIZED',
        signature_algo: 'sha256',
        workspace: this.workspace,
        auth_key: this.authKey,
        auth_secret: this.authSecret,
        auth_key_id: 'mock_key_001',
        description: 'Mocked Transloadit CLI Device Key',
      })
      return
    }

    // 2. Tus resumable uploads
    if (pathname === '/tus' || pathname === '/tus/') {
      if (method === 'POST') {
        await this.#handleTusCreate(req, res)
        return
      }
    }
    if (pathname.startsWith('/tus/')) {
      const uploadId = pathname.slice('/tus/'.length)
      if (method === 'HEAD') {
        this.#handleTusHead(req, res, uploadId)
        return
      }
      if (method === 'PATCH') {
        await this.#handleTusPatch(req, res, uploadId)
        return
      }
    }

    // 3. Mocked Smart CDN delivery: GET /file/:workspace/:template/:input
    if (method === 'GET' && pathname.startsWith('/file/')) {
      this.#handleSmartCdn(req, res, url)
      return
    }

    // 4. Signed API endpoints
    const body = method === 'GET' ? Buffer.alloc(0) : await readBody(req)
    const fields = method === 'GET' ? {} : parseFormFields(body, req.headers['content-type'] ?? '')
    const paramsRaw =
      method === 'GET' ? (url.searchParams.get('params') ?? undefined) : fields.params
    const signatureRaw =
      method === 'GET' ? (url.searchParams.get('signature') ?? undefined) : fields.signature

    // GET /assemblies/:id is readable without signature in Transloadit (status polling)
    const assemblyMatch = pathname.match(/^\/assemblies\/([^/]+)$/)
    if (method === 'GET' && assemblyMatch) {
      this.#handleGetAssembly(req, res, assemblyMatch[1])
      return
    }

    const verified = this.#verifySignedRequest(paramsRaw, signatureRaw)
    if (!verified.ok) {
      this.#sendJson(req, res, 403, { error: verified.error, message: verified.message })
      return
    }

    if (pathname === '/templates' && method === 'GET') {
      const items = [...this.#templates.values()]
      this.#sendJson(req, res, 200, { items, count: items.length })
      return
    }

    if (pathname === '/templates' && method === 'POST') {
      const id = `tpl_${randomBytes(6).toString('hex')}`
      const name = typeof verified.params.name === 'string' ? verified.params.name : id
      const content = verified.params.template
      this.#templates.set(id, { id, name, content })
      this.#sendJson(req, res, 200, { ok: 'TEMPLATE_CREATED', id, name, content })
      return
    }

    if (pathname === '/auth_keys/self' && method === 'DELETE') {
      this.#sendJson(req, res, 200, { ok: 'AUTH_KEY_DELETED' })
      return
    }

    if (pathname === '/storage/public_prefixes') {
      if (method === 'GET') {
        const public_prefixes = [...this.publicPrefixes.entries()].map(([prefix, created_at]) => ({
          prefix,
          created_at,
        }))
        this.#sendJson(req, res, 200, {
          ok: 'STORAGE_PUBLIC_PREFIXES_LISTED',
          public_prefixes,
        })
        return
      }
      if (method === 'POST') {
        const prefix = typeof verified.params.prefix === 'string' ? verified.params.prefix : ''
        const created_at = new Date().toISOString()
        const existed = this.publicPrefixes.has(prefix)
        this.publicPrefixes.set(prefix, created_at)
        this.#sendJson(req, res, 200, {
          ok: 'STORAGE_PUBLIC_PREFIX_DECLARED',
          prefix,
          created_at,
          created: !existed,
        })
        return
      }
      if (method === 'DELETE') {
        const prefix = typeof verified.params.prefix === 'string' ? verified.params.prefix : ''
        const deleted = this.publicPrefixes.delete(prefix)
        this.#sendJson(req, res, 200, {
          ok: 'STORAGE_PUBLIC_PREFIX_REVOKED',
          prefix,
          deleted,
        })
        return
      }
    }

    if (pathname === '/dam/assets' && method === 'GET') {
      const prefix = typeof verified.params.prefix === 'string' ? verified.params.prefix : ''
      const assets = [...this.storedAssets.values()]
        .filter((asset) => asset.path.startsWith(prefix))
        .map(({ bytes: _bytes, ...receipt }) => receipt)
      this.#sendJson(req, res, 200, {
        ok: 'DAM_ASSETS_LISTED',
        message: 'Assets listed',
        workspace: this.workspace,
        assets,
        next_cursor: null,
      })
      return
    }

    if (assemblyMatch && method === 'POST') {
      const assemblyId = assemblyMatch[1]
      const expectedUploads = Number.parseInt(fields.tus_num_expected_upload_files ?? '0', 10) || 0
      await this.#handleCreateAssembly(req, res, assemblyId, verified.params, expectedUploads)
      return
    }

    this.#sendJson(req, res, 404, {
      error: 'NOT_FOUND',
      message: `Unhandled mock route: ${method} ${pathname}`,
    })
  }

  async #handleCreateAssembly(
    req: IncomingMessage,
    res: ServerResponse,
    assemblyId: string,
    params: Record<string, unknown>,
    expectedUploads: number,
  ): Promise<void> {
    const rawSteps = isRecord(params.steps) ? params.steps : {}
    const steps: Record<string, Record<string, unknown>> = {}
    for (const [stepName, value] of Object.entries(rawSteps)) {
      if (isRecord(value)) steps[stepName] = value
    }

    const notifyUrl = typeof params.notify_url === 'string' ? params.notify_url : undefined
    const record: AssemblyRecord = {
      assemblyId,
      steps,
      notifyUrl,
      expectedUploads,
      uploadedFiles: [],
      status: expectedUploads > 0 ? 'ASSEMBLY_UPLOADING' : 'ASSEMBLY_EXECUTING',
      executionPollsRemaining: this.#asyncExecutionPolls,
      results: {},
      uploads: [],
      webhookDispatched: false,
    }
    this.#assemblies.set(assemblyId, record)

    if (expectedUploads === 0 && record.executionPollsRemaining === 0) {
      await this.#completeAssembly(record)
    }

    this.#sendJson(req, res, 200, this.#serializeAssembly(record))
  }

  async #handleTusCreate(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const metadata = parseTusMetadata(
      typeof req.headers['upload-metadata'] === 'string'
        ? req.headers['upload-metadata']
        : undefined,
    )
    const assemblyUrl = metadata.assembly_url ?? ''
    const match = assemblyUrl.match(/\/assemblies\/([^/?#]+)/)
    const assemblyId = match?.[1] ?? ''
    const assembly = this.#assemblies.get(assemblyId)
    if (!assembly) {
      this.#sendJson(req, res, 404, {
        error: 'ASSEMBLY_NOT_FOUND',
        message: `Unknown assembly for tus upload: ${assemblyUrl}`,
      })
      return
    }

    const uploadId = `tus_${randomBytes(8).toString('hex')}`
    const uploadLengthHeader = req.headers['upload-length']
    const expectedLength =
      typeof uploadLengthHeader === 'string' ? Number.parseInt(uploadLengthHeader, 10) : null
    const initialBody = await readBody(req)
    const session: TusUploadSession = {
      id: uploadId,
      assemblyId,
      fieldname: metadata.fieldname ?? 'file',
      filename: metadata.filename ?? 'upload.bin',
      expectedLength: Number.isFinite(expectedLength) ? expectedLength : null,
      offset: initialBody.length,
      chunks: initialBody.length > 0 ? [initialBody] : [],
      completed: false,
    }
    this.#tusUploads.set(uploadId, session)

    if (session.expectedLength !== null && session.offset >= session.expectedLength) {
      await this.#finalizeTusUpload(session)
    }

    this.requestLog.push({
      method: 'POST',
      path: '/tus/',
      statusCode: 201,
      timestampMs: Date.now(),
    })
    res.writeHead(201, {
      location: `${this.#origin}/tus/${uploadId}`,
      'tus-resumable': '1.0.0',
      'upload-offset': String(session.offset),
    })
    res.end()
  }

  #handleTusHead(req: IncomingMessage, res: ServerResponse, uploadId: string): void {
    const session = this.#tusUploads.get(uploadId)
    if (!session) {
      this.#sendJson(req, res, 404, { error: 'TUS_UPLOAD_NOT_FOUND' })
      return
    }
    this.requestLog.push({
      method: 'HEAD',
      path: `/tus/${uploadId}`,
      statusCode: 200,
      timestampMs: Date.now(),
    })
    res.writeHead(200, {
      'cache-control': 'no-store',
      'tus-resumable': '1.0.0',
      'upload-offset': String(session.offset),
      ...(session.expectedLength === null
        ? { 'upload-defer-length': '1' }
        : { 'upload-length': String(session.expectedLength) }),
    })
    res.end()
  }

  async #handleTusPatch(
    req: IncomingMessage,
    res: ServerResponse,
    uploadId: string,
  ): Promise<void> {
    const session = this.#tusUploads.get(uploadId)
    if (!session) {
      this.#sendJson(req, res, 404, { error: 'TUS_UPLOAD_NOT_FOUND' })
      return
    }
    const clientOffset = Number.parseInt(String(req.headers['upload-offset'] ?? '0'), 10)
    if (clientOffset !== session.offset) {
      this.#sendJson(req, res, 409, {
        error: 'TUS_OFFSET_MISMATCH',
        message: `Expected offset ${session.offset}, got ${clientOffset}`,
      })
      return
    }
    if (typeof req.headers['upload-length'] === 'string') {
      const parsed = Number.parseInt(req.headers['upload-length'], 10)
      if (Number.isFinite(parsed)) session.expectedLength = parsed
    }
    const chunk = await readBody(req)
    if (chunk.length > 0) {
      session.chunks.push(chunk)
      session.offset += chunk.length
    }
    if (session.expectedLength !== null && session.offset >= session.expectedLength) {
      await this.#finalizeTusUpload(session)
    }
    this.requestLog.push({
      method: 'PATCH',
      path: `/tus/${uploadId}`,
      statusCode: 204,
      timestampMs: Date.now(),
    })
    res.writeHead(204, {
      'tus-resumable': '1.0.0',
      'upload-offset': String(session.offset),
    })
    res.end()
  }

  async #finalizeTusUpload(session: TusUploadSession): Promise<void> {
    if (session.completed) return
    session.completed = true
    const assembly = this.#assemblies.get(session.assemblyId)
    if (!assembly) return
    assembly.uploadedFiles.push({
      fieldname: session.fieldname,
      filename: session.filename,
      bytes: Buffer.concat(session.chunks),
    })
    if (assembly.uploadedFiles.length >= assembly.expectedUploads) {
      assembly.status = 'ASSEMBLY_EXECUTING'
      if (assembly.executionPollsRemaining === 0) {
        await this.#completeAssembly(assembly)
      }
    }
  }

  async #handleGetAssembly(
    req: IncomingMessage,
    res: ServerResponse,
    assemblyId: string,
  ): Promise<void> {
    const record = this.#assemblies.get(assemblyId)
    if (!record) {
      this.#sendJson(req, res, 404, {
        error: 'ASSEMBLY_NOT_FOUND',
        message: `Assembly ${assemblyId} not found`,
      })
      return
    }
    if (record.status === 'ASSEMBLY_EXECUTING') {
      if (record.executionPollsRemaining > 0) {
        record.executionPollsRemaining -= 1
      } else {
        await this.#completeAssembly(record)
      }
    }
    this.#sendJson(req, res, 200, this.#serializeAssembly(record))
  }

  #storeInCatalog(
    storagePath: string,
    bytes: Buffer,
    mime: string,
    dimensions?: { width: number; height: number },
  ): StoredMockAsset {
    const md5hash = createHash('md5').update(bytes).digest('hex')
    const sha256 = createHash('sha256').update(bytes).digest('hex')
    const existing = this.storedAssets.get(storagePath)
    const asset_id = existing?.asset_id ?? generateDamId(`asset:${this.workspace}:${storagePath}`)
    const version_id = generateDamId(
      `version:${asset_id}:${md5hash}:${Date.now()}:${this.storedAssets.size}`,
    )
    const asset: StoredMockAsset = {
      workspace: this.workspace,
      asset_id,
      version_id,
      path: storagePath,
      size: bytes.length,
      mime,
      md5hash,
      sha256,
      ...(dimensions ?? {}),
      bytes,
    }
    this.storedAssets.set(storagePath, asset)
    this.storedAssetsById.set(asset_id, asset)
    return asset
  }

  #toResultEntry(asset: StoredMockAsset, name: string, stepName: string): Record<string, unknown> {
    return {
      id: asset.asset_id,
      name,
      basename: name.replace(/\.[^.]+$/, ''),
      ext: name.includes('.') ? name.slice(name.lastIndexOf('.') + 1) : '',
      size: asset.size,
      mime: asset.mime,
      type: asset.mime.split('/')[0],
      md5hash: asset.md5hash,
      sha256: asset.sha256,
      workspace: asset.workspace,
      asset_id: asset.asset_id,
      version_id: asset.version_id,
      path: asset.path,
      ...(asset.width === undefined ? {} : { width: asset.width }),
      ...(asset.height === undefined ? {} : { height: asset.height }),
      ssl_url: `${this.#origin}/file/${this.workspace}/raw/${asset.asset_id}?step=${encodeURIComponent(stepName)}`,
      url: `${this.#origin}/file/${this.workspace}/raw/${asset.asset_id}?step=${encodeURIComponent(stepName)}`,
    }
  }

  #resolveStorePath(templatePath: unknown, filename: string, stepName: string): string {
    if (typeof templatePath === 'string' && templatePath.length > 0) {
      return templatePath
        .replaceAll('${file.url_name}', filename)
        .replaceAll('${file.name}', filename)
        .replaceAll('${file.basename}', filename.replace(/\.[^.]+$/, ''))
        .replaceAll(
          '${file.ext}',
          filename.includes('.') ? filename.slice(filename.lastIndexOf('.') + 1) : '',
        )
        .replaceAll('${previous_step.name}', stepName)
        .replaceAll(/\/{2,}/g, '/')
        .replace(/^\//, '')
    }
    return `${stepName}/${filename}`
  }

  async #completeAssembly(record: AssemblyRecord): Promise<void> {
    if (record.status === 'ASSEMBLY_COMPLETED') return

    const primaryUpload = record.uploadedFiles[0] ?? {
      fieldname: 'file',
      filename: 'input.bin',
      bytes: Buffer.from('synthetic-payload'),
    }
    const primaryMime = inferMimeFromFilename(primaryUpload.filename)

    record.uploads = record.uploadedFiles.map((file, index) => {
      const uploadId = generateDamId(`upload:${record.assemblyId}:${index}:${file.filename}`)
      const mime = inferMimeFromFilename(file.filename)
      const ext = file.filename.includes('.')
        ? file.filename.slice(file.filename.lastIndexOf('.') + 1)
        : ''
      const uploadUrl = `${this.#origin}/assemblies/${record.assemblyId}/uploads/${uploadId}`
      return {
        id: uploadId,
        original_id: uploadId,
        name: file.filename,
        basename: file.filename.replace(/\.[^.]+$/, ''),
        ext,
        field: file.fieldname,
        size: file.bytes.length,
        mime,
        type: mime.split('/')[0],
        md5hash: createHash('md5').update(file.bytes).digest('hex'),
        url: uploadUrl,
        ssl_url: uploadUrl,
        meta: {},
      }
    })

    const storageSteps = Object.entries(record.steps).filter(([, step]) =>
      isStorageRobot(step.robot),
    )

    // Store :original if any storage step uses :original
    for (const [, storeStep] of storageSteps) {
      const uses = Array.isArray(storeStep.use)
        ? storeStep.use.map(String)
        : typeof storeStep.use === 'string'
          ? [storeStep.use]
          : []
      if (uses.includes(':original')) {
        const destPath = this.#resolveStorePath(storeStep.path, primaryUpload.filename, 'original')
        const dims = primaryMime.startsWith('image/') ? { width: 640, height: 480 } : undefined
        const asset = this.#storeInCatalog(destPath, primaryUpload.bytes, primaryMime, dims)
        record.results[':original'] = [
          ...(record.results[':original'] ?? []),
          this.#toResultEntry(asset, primaryUpload.filename, ':original'),
        ]
      }
    }

    // Produce deterministic outputs for non-storage processing steps
    for (const [stepName, step] of Object.entries(record.steps)) {
      const robot = typeof step.robot === 'string' ? step.robot : ''
      if (robot === '' || robot === '/upload/handle' || isStorageRobot(robot)) continue

      const matchingStore = storageSteps.find(([, storeStep]) => {
        if (typeof storeStep.use === 'string') return storeStep.use === stepName
        if (Array.isArray(storeStep.use)) return storeStep.use.includes(stepName)
        return false
      })
      const storePathTemplate = matchingStore?.[1].path

      const produced: Array<{
        filename: string
        mime: string
        bytes: Buffer
        dims?: { width: number; height: number }
      }> = []

      if (robot === '/video/encode') {
        const preset = typeof step.preset === 'string' ? step.preset : ''
        if (preset.includes('hls') || step.ffmpeg_stack === 'hls' || step.format === 'hls') {
          produced.push(
            {
              filename: `${stepName}.m3u8`,
              mime: 'application/vnd.apple.mpegurl',
              bytes: Buffer.from(
                '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXTINF:4.0,\nsegment-000.ts\n#EXT-X-ENDLIST\n',
              ),
            },
            {
              filename: 'segment-000.ts',
              mime: 'video/mp2t',
              bytes: Buffer.from(`mock-hls-ts-${record.assemblyId}`),
            },
          )
        } else {
          produced.push({
            filename: `${stepName}.mp4`,
            mime: 'video/mp4',
            bytes: Buffer.from(`mock-mp4-video-${record.assemblyId}`),
          })
        }
      } else if (robot === '/video/thumbs') {
        const count = typeof step.count === 'number' && step.count > 0 ? Math.min(step.count, 5) : 1
        for (let index = 0; index < count; index++) {
          produced.push({
            filename: `${stepName}-frame-${index + 1}.jpg`,
            mime: 'image/jpeg',
            bytes: Buffer.from(`mock-keyframe-jpg-${record.assemblyId}-${index + 1}`),
            dims: { width: 640, height: 360 },
          })
        }
      } else if (robot === '/speech/transcribe') {
        produced.push(
          {
            filename: `${stepName}.srt`,
            mime: 'application/x-subrip',
            bytes: Buffer.from('1\n00:00:00,000 --> 00:00:02,000\nTransloadit verified caption.\n'),
          },
          {
            filename: `${stepName}.json`,
            mime: 'application/json',
            bytes: Buffer.from(
              JSON.stringify({
                language: 'en',
                segments: [{ start: 0, end: 2, text: 'Transloadit verified caption.' }],
              }),
            ),
          },
        )
      } else if (robot === '/video/subtitle') {
        produced.push({
          filename: `${stepName}-captioned.mp4`,
          mime: 'video/mp4',
          bytes: Buffer.from(`mock-burned-captions-mp4-${record.assemblyId}`),
        })
      } else if (robot === '/image/resize') {
        const width = typeof step.width === 'number' ? step.width : 800
        const height = typeof step.height === 'number' ? step.height : 600
        const format = typeof step.format === 'string' ? step.format : 'webp'
        produced.push({
          filename: `${stepName}.${format}`,
          mime: inferMimeFromFilename(`x.${format}`),
          bytes: Buffer.from(
            `mock-resized-image-${width}x${height}-${step.watermark_url ?? 'plain'}`,
          ),
          dims: { width, height },
        })
      } else if (robot === '/document/convert' || robot === '/document/thumbs') {
        const format = typeof step.format === 'string' ? step.format : 'md'
        if (format === 'md' || format === 'markdown') {
          produced.push({
            filename: `${stepName}.md`,
            mime: 'text/markdown',
            bytes: Buffer.from('# Extracted Document\n\nConverted from PDF into Markdown.\n'),
          })
        } else {
          produced.push({
            filename: `${stepName}-page-1.png`,
            mime: 'image/png',
            bytes: Buffer.from(`mock-pdf-page-1-${record.assemblyId}`),
            dims: { width: 1240, height: 1754 },
          })
        }
      } else {
        produced.push({
          filename: `${stepName}.json`,
          mime: 'application/json',
          bytes: Buffer.from(JSON.stringify({ step: stepName, robot, ok: true })),
        })
      }

      record.results[stepName] = produced.map((item) => {
        const destPath = this.#resolveStorePath(storePathTemplate, item.filename, stepName)
        const asset = this.#storeInCatalog(destPath, item.bytes, item.mime, item.dims)
        return this.#toResultEntry(asset, item.filename, stepName)
      })
    }

    record.status = 'ASSEMBLY_COMPLETED'

    if (record.notifyUrl && !record.webhookDispatched) {
      record.webhookDispatched = true
      await this.#dispatchWebhook(record)
    }
  }

  async #dispatchWebhook(record: AssemblyRecord): Promise<void> {
    if (!record.notifyUrl) return
    const target = new URL(record.notifyUrl)
    // Security guard: mock server only delivers webhooks to loopback addresses.
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)) {
      this.webhookDeliveries.push({
        assemblyId: record.assemblyId,
        notifyUrl: record.notifyUrl,
        statusCode: 0,
        ok: false,
      })
      return
    }
    const payload = JSON.stringify(this.#serializeAssembly(record))
    const signature = signParamsSync(payload, this.authSecret, 'sha384')
    const form = new URLSearchParams({
      transloadit: payload,
      signature,
    })
    const response = await fetch(record.notifyUrl, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
      signal: AbortSignal.timeout(5_000),
    })
    this.webhookDeliveries.push({
      assemblyId: record.assemblyId,
      notifyUrl: record.notifyUrl,
      statusCode: response.status,
      ok: response.ok,
    })
  }

  #serializeAssembly(record: AssemblyRecord): Record<string, unknown> {
    const assemblyUrl = `${this.#origin}/assemblies/${record.assemblyId}`
    return {
      ok: record.status,
      message:
        record.status === 'ASSEMBLY_COMPLETED'
          ? 'The Assembly was successfully completed.'
          : record.status === 'ASSEMBLY_EXECUTING'
            ? 'The Assembly is currently executing.'
            : 'The Assembly is waiting for uploads.',
      assembly_id: record.assemblyId,
      assembly_url: assemblyUrl,
      assembly_ssl_url: assemblyUrl,
      tus_url: `${this.#origin}/tus/`,
      uploads: record.uploads,
      results: record.results,
    }
  }

  #handleSmartCdn(req: IncomingMessage, res: ServerResponse, url: URL): void {
    let parsed: ReturnType<typeof parseSmartCdnUrl>
    try {
      parsed = parseSmartCdnUrl(url.href, { baseUrl: `${this.#origin}/file/{workspace}` })
    } catch {
      this.#sendJson(req, res, 400, {
        error: 'INVALID_SMART_CDN_URL',
        message: 'Could not parse Smart CDN URL',
      })
      return
    }

    if (parsed.workspace !== this.workspace) {
      this.#sendJson(req, res, 404, { error: 'WORKSPACE_NOT_FOUND' })
      return
    }

    const asset = this.storedAssetsById.get(parsed.input) ?? this.storedAssets.get(parsed.input)
    if (!asset) {
      this.#sendJson(req, res, 404, { error: 'ASSET_NOT_FOUND' })
      return
    }

    const isPublic = [...this.publicPrefixes.keys()].some((prefix) => asset.path.startsWith(prefix))

    if (!isPublic) {
      if (!parsed.auth) {
        this.#sendJson(req, res, 403, {
          error: 'SMART_CDN_SIGNATURE_REQUIRED',
          message: 'Private Transloadit Storage assets require a signed Smart CDN URL',
        })
        return
      }
      if (parsed.auth.key !== this.authKey) {
        this.#sendJson(req, res, 400, {
          error: 'GET_ACCOUNT_UNKNOWN_AUTH_KEY',
          message: 'Unknown auth key',
        })
        return
      }
      if (parsed.auth.expiresAt < Date.now()) {
        this.#sendJson(req, res, 403, {
          error: 'SMART_CDN_EXPIRED',
          message: 'Smart CDN signature expired',
        })
        return
      }
      const expectedUrl = getSignedSmartCdnUrl({
        authKey: this.authKey,
        authSecret: this.authSecret,
        workspace: parsed.workspace,
        template: parsed.template,
        input: parsed.input,
        expiresAt: parsed.auth.expiresAt,
        urlParams: parsed.urlParams,
        baseUrl: `${this.#origin}/file/{workspace}`,
      })
      const expectedSig = new URL(expectedUrl).searchParams.get('sig') ?? ''
      const actualSig = parsed.auth.signature
      const expectedBuf = Buffer.from(expectedSig)
      const actualBuf = Buffer.from(actualSig)
      if (expectedBuf.length !== actualBuf.length || !timingSafeEqual(expectedBuf, actualBuf)) {
        this.#sendJson(req, res, 403, {
          error: 'SMART_CDN_INVALID_SIGNATURE',
          message: 'Invalid Smart CDN signature',
        })
        return
      }
    }

    const requestedFormat = typeof parsed.urlParams.f === 'string' ? parsed.urlParams.f : undefined
    const contentType = requestedFormat
      ? inferMimeFromFilename(`file.${requestedFormat}`)
      : asset.mime

    this.requestLog.push({
      method: 'GET',
      path: url.pathname,
      statusCode: 200,
      timestampMs: Date.now(),
    })
    res.writeHead(200, {
      'content-type': contentType,
      'content-length': String(asset.bytes.length),
      'x-mock-transloadit-storage': isPublic ? 'public' : 'private-signed',
      'x-mock-asset-id': asset.asset_id,
    })
    res.end(asset.bytes)
  }
}
