/**
 * Compares the requests that the client really sends with the public OpenAPI document.
 * Run it with `yarn test:api-coverage`; add `--update` to accept the result as the new baseline.
 */
import type { IncomingMessage, ServerResponse } from 'node:http'

import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { readFile, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { basename } from 'node:path'
import { Readable } from 'node:stream'

import nock from 'nock'
import ts from 'typescript'
import { z } from 'zod'

import PaginationStream from '../src/PaginationStream.ts'
import { Transloadit } from '../src/Transloadit.ts'

const documentUrl = 'https://api2.transloadit.com/openapi.json'
const baselineUrl = new URL('./api-coverage.baseline.txt', import.meta.url)

const parameterSchema = z.object({
  in: z.string(),
  name: z.string(),
  schema: z.object({ pattern: z.string().optional() }).optional(),
})
const operationSchema = z.object({
  operationId: z.string(),
  parameters: z.array(parameterSchema).default([]),
})
const documentSchema = z.object({ paths: z.record(z.record(z.unknown())) })

interface Operation {
  id: string
  method: string
  template: string
  pattern: RegExp
}

/** Sample arguments per method; the check calls the method of the same name with them. */
type Samples = { [Name in keyof Transloadit]?: Parameters<Transloadit[Name]> }

/** Public members that need no sample, with the reason. */
const noRequest: Record<string, string> = {
  calcSignature: 'signs locally',
  getLastUsedAssemblyUrl: 'reads local state',
  getSignedSmartCDNUrl: 'signs a URL locally',
  getStoredAssetUrl: 'signs a URL locally',
  maybeThrowInconsistentResponseError: 'reports a schema mismatch locally',
  setDefaultTimeout: 'changes local state',
  'PaginationStream._read': 'Node.js stream hook, exercised by the stream* samples',
}

// The script itself is the file that the upload samples send.
const file = import.meta.filename
const bytes = await readFile(file)
const hexId = 'a'.repeat(32)
const asset = {
  workspace: 'my-app',
  asset_id: 'A'.repeat(22),
  version_id: 'A'.repeat(22),
  path: 'docs/sample.ts',
  size: bytes.length,
  mime: 'image/png',
  md5hash: createHash('md5').update(bytes).digest('hex'),
  width: 1,
  height: 1,
}
const expected = { path: asset.path, size: asset.size, md5hash: asset.md5hash }
const steps = {
  resized: { robot: '/image/resize', use: ':original', result: true, width: 1 },
} as const
const credential = { name: 'sample', type: 's3', content: { key: 'fake', secret: 'fake' } } as const
const prefix = { prefix: 'public/', created_at: '2026-01-01T00:00:00Z' }

const createSamples = (origin: string): Samples => ({
  awaitAssemblyCompletion: [hexId],
  cancelAssembly: [hexId],
  compileAssemblyInstructionsFromPrompt: [{ prompt: 'Resize to 1px' }],
  createAssembly: [{ params: { steps }, files: { file }, waitForCompletion: true }],
  createTemplate: [{ name: 'sample', template: { steps } }],
  createTemplateCredential: [credential],
  deleteStoredAsset: [asset.asset_id],
  deleteTemplate: [hexId],
  deleteTemplateCredential: [hexId],
  editTemplate: [hexId, { name: 'sample', template: { steps } }],
  editTemplateCredential: [hexId, credential],
  getAssembly: [hexId],
  getBill: ['2026-01'],
  getStoredAssemblyResults: [{ assemblyId: hexId, workspace: asset.workspace }],
  getStoredAsset: [asset.asset_id],
  getStoredAssetReceipt: [{ assemblyId: hexId, expected }],
  getStoredImageReceipt: [{ assemblyId: hexId, expected }],
  getTemplate: [hexId],
  getTemplateCredential: [hexId],
  lintAssemblyInstructions: [{ templateId: hexId }],
  listAssemblies: [],
  listPublicStoragePrefixes: [],
  listStoredAssets: [],
  listTemplateCredentials: [],
  listTemplates: [],
  mintBearerToken: [],
  moveStoredAsset: [asset.asset_id, { filename: 'moved.ts' }],
  publishStoragePrefix: [prefix.prefix],
  replayAssembly: [hexId],
  replayAssemblyNotification: [hexId],
  resumeAssemblyUploads: [{ assemblyUrl: `${origin}/assemblies/${hexId}`, files: { file } }],
  revokeOwnAuthKey: [],
  storeAsset: [file, { path: asset.path }],
  storeImage: [file, { path: asset.path }],
  streamAssemblies: [{}],
  streamTemplateCredentials: [{ order: 'asc' }],
  streamTemplates: [],
  unpublishStoragePrefix: [prefix.prefix],
})

const listed = { workspace: asset.workspace, assets: [asset], next_cursor: null }
/** Replies for methods that cannot use the default Assembly reply. */
const replies: Record<string, object> = {
  deleteStoredAsset: { ok: 'DAM_ASSET_DELETED', ...asset, deleted_at: prefix.created_at },
  getStoredAsset: { ok: 'DAM_ASSET_FOUND', message: 'Found', asset },
  listPublicStoragePrefixes: { ok: 'STORAGE_PUBLIC_PREFIXES_LISTED', public_prefixes: [prefix] },
  listStoredAssets: { ok: 'DAM_ASSETS_LISTED', message: 'Listed', ...listed },
  mintBearerToken: { access_token: 'fake', expires_in: 60 },
  moveStoredAsset: { ok: 'DAM_ASSET_MOVED', asset },
  publishStoragePrefix: { ok: 'STORAGE_PUBLIC_PREFIX_DECLARED', ...prefix, created: true },
  revokeOwnAuthKey: { ok: 'AUTH_KEY_DELETED' },
  unpublishStoragePrefix: { ok: 'STORAGE_PUBLIC_PREFIX_REVOKED', ...prefix, deleted: true },
}

const upload = {
  fieldname: 'file',
  filename: basename(file),
  size: bytes.length,
  offset: 0,
  finished: false,
}

/** A completed Assembly with one unfinished upload, plus the fields of lists and Templates. */
const createDefaultReply = (origin: string): object => ({
  ok: 'ASSEMBLY_COMPLETED',
  assembly_id: hexId,
  assembly_url: `${origin}/assemblies/${hexId}`,
  assembly_ssl_url: `${origin}/assemblies/${hexId}`,
  // The API chooses this URL. Its real value ends in a slash, which the document leaves out.
  tus_url: `${origin}/resumable/files`,
  tus_uploads: [{ ...upload, upload_url: `${origin}/resumable/files/sample` }],
  results: { ':original': [{ ...asset, id: hexId }], ai: [{ url: `${origin}/ai-result.json` }] },
  content: { steps },
  items: [],
  credentials: [],
  count: 0,
})

async function downloadDocument(): Promise<string> {
  const response = await fetch(documentUrl)
  if (!response.ok) throw new Error(`Could not download ${documentUrl}: ${response.status}`)
  return await response.text()
}

async function loadOperations(): Promise<Operation[]> {
  const text = process.env.TRANSLOADIT_OPENAPI
    ? await readFile(process.env.TRANSLOADIT_OPENAPI, 'utf8')
    : await downloadDocument()
  const operations: Operation[] = []
  for (const [template, item] of Object.entries(documentSchema.parse(JSON.parse(text)).paths)) {
    if ('$ref' in item) throw new Error(`The check does not support the $ref in path ${template}`)
    const segments = template.split('/')
    if (segments.some((segment) => /.\{|\}./.test(segment))) {
      throw new Error(`The check does not support text next to a parameter in path ${template}`)
    }
    for (const [method, value] of Object.entries(item)) {
      const { operationId, parameters } = operationSchema.parse(value, { path: [template, method] })
      // Documented parameter patterns keep `/auth_keys/self` from matching `/auth_keys/{authKeyId}`.
      const patterns = segments.map((segment) => {
        if (!segment.startsWith('{')) return segment
        const parameter = parameters.find((p) => p.in === 'path' && `{${p.name}}` === segment)
        return `(?:${parameter?.schema?.pattern?.replaceAll(/^\^|\$$/g, '') ?? '[^/]+'})`
      })
      const pattern = new RegExp(`^${patterns.join('/')}$`)
      operations.push({ id: operationId, method: method.toUpperCase(), template, pattern })
    }
  }
  // `{` sorts after letters and digits, so a literal path comes before a template.
  return operations.sort((a, b) => (a.template < b.template ? -1 : 1))
}

/** JavaScript reflection cannot see TypeScript's `private`, so read those names from the source. */
async function getPrivateNames(className: string): Promise<Set<string>> {
  const text = await readFile(new URL(`../src/${className}.ts`, import.meta.url), 'utf8')
  const source = ts.createSourceFile(className, text, ts.ScriptTarget.Latest)
  const classes = source.statements.filter(ts.isClassDeclaration)
  const members = classes.find(({ name }) => name?.text === className)?.members ?? []
  const hidden = ts.ModifierFlags.Private | ts.ModifierFlags.Protected
  return new Set(
    members
      .filter((member) => ts.getCombinedModifierFlags(member) & hidden)
      .map((member) => member.name?.getText(source) ?? ''),
  )
}

async function getPublicMembers(client: Transloadit): Promise<string[]> {
  const clientPrivate = await getPrivateNames('Transloadit')
  const streamPrivate = await getPrivateNames('PaginationStream')
  const statics = Object.getOwnPropertyNames(Transloadit).filter(
    (name) => !['length', 'name', 'prototype', ...clientPrivate].includes(name),
  )
  const members = [Transloadit.prototype, client].flatMap((o) => Object.getOwnPropertyNames(o))
  return [
    ...members.filter((name) => name !== 'constructor' && !clientPrivate.has(name)),
    ...statics.map((name) => `static ${name}`),
    ...Object.getOwnPropertyNames(PaginationStream.prototype)
      .filter((name) => name !== 'constructor' && !streamPrivate.has(name))
      .map((name) => `PaginationStream.${name}`),
  ]
}

async function main(): Promise<void> {
  let current = 'loading the document'
  // One limit for every wait: the download, each request, polling, pagination and upload retries.
  setTimeout(() => {
    console.error(`API coverage check timed out during: ${current}`)
    process.exit(1)
  }, 60_000).unref()

  const operations = await loadOperations()
  nock.disableNetConnect()
  nock.enableNetConnect('127.0.0.1')

  const requests = new Map<string, Set<string>>()
  let reply: object = {}
  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    // The client generates random Assembly IDs, which must not end up in the baseline.
    const path = new URL(req.url ?? '/', origin).pathname.replace(/[0-9a-f]{32}/, hexId)
    let size = 0
    for await (const chunk of req) size += chunk.length
    // An Assembly result, which the real API hosts on storage rather than on an API path.
    if (path === '/ai-result.json') {
      res.end(JSON.stringify({ message: 'Done', instructions: { steps } }))
      return
    }
    const key = `${req.method} ${path}`
    requests.set(key, (requests.get(key) ?? new Set()).add(current))
    if (req.headers['tus-resumable']) {
      res.statusCode = req.method === 'POST' ? 201 : 204
      res.setHeader('Location', `${origin}/resumable/files/sample`)
      res.setHeader('Upload-Offset', size)
      res.setHeader('Upload-Length', bytes.length)
      res.end()
      return
    }
    res.setHeader('Content-Type', 'application/json')
    res.end(JSON.stringify(reply))
  }
  const server = createServer((req, res) => {
    handle(req, res).catch((err) => res.destroy(err))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('Expected a TCP address')
  const origin = `http://127.0.0.1:${address.port}`

  const client = new Transloadit({
    authKey: 'fake-key',
    authSecret: 'fake-secret',
    endpoint: origin,
    timeout: 10_000,
    validateResponses: true,
  })
  const failures: string[] = []
  const samples = createSamples(origin)
  const members = await getPublicMembers(client)
  for (const name of members) {
    if (!Object.hasOwn(samples, name) && !Object.hasOwn(noRequest, name)) {
      failures.push(`${name} is public but has no sample; add one, or a reason to noRequest`)
    }
  }
  for (const name of [...Object.keys(samples), ...Object.keys(noRequest)]) {
    if (!members.includes(name)) failures.push(`${name} is listed but is not a public member`)
  }
  for (const [name, args] of Object.entries(samples)) {
    const method: unknown = Object.getOwnPropertyDescriptor(Transloadit.prototype, name)?.value
    if (typeof method !== 'function') {
      failures.push(`${name} is not a method, so its sample cannot run`)
      continue
    }
    current = name
    reply = replies[name] ?? createDefaultReply(origin)
    try {
      const result: unknown = await Reflect.apply(method, client, args)
      if (result instanceof Readable) await result.toArray()
      const type = result instanceof Object ? result.constructor : Object
      if (![Object, Array, PaginationStream].some((known) => known === type)) {
        failures.push(`${name} returns ${type.name}; add that class to getPublicMembers`)
      }
    } catch (err) {
      failures.push(`${name} failed on its sample: ${err}`)
    }
    if (![...requests.values()].some((names) => names.has(name))) {
      failures.push(`${name} sent no request; fix its sample or move it to noRequest`)
    }
  }
  server.close()
  server.closeAllConnections()

  const covered = new Map<string, Set<string>>()
  const outside = new Map<string, Set<string>>()
  for (const [request, names] of requests) {
    const [method, path = ''] = request.split(' ')
    const template = operations.find(({ pattern }) => pattern.test(path))?.template
    const operation = operations.find(
      (o) => o.template === template && o.method === method && o.pattern.test(path),
    )
    const target = operation ? covered : outside
    const key = operation?.id ?? `${method} ${template ?? path}`
    target.set(key, (target.get(key) ?? new Set()).union(names))
  }
  const describe = ([key, names]: [string, Set<string>]): string =>
    `${key}: ${[...names].sort().join(', ')}`
  const isResumable = (id: string): boolean =>
    operations.some((o) => o.id === id && /^\/resumable\/files(\/|$)/.test(o.template))
  const missing = operations.filter(({ id }) => !covered.has(id) && !isResumable(id))
  const sections = [
    missing.map(({ id }) => `missing ${id}`),
    [...outside].map((entry) => `outside ${describe(entry)}`),
    // Sent by tus-js-client.
    [...covered].filter(([id]) => isResumable(id)).map((entry) => `resumable ${describe(entry)}`),
    [...covered].filter(([id]) => !isResumable(id)).map((entry) => `supported ${describe(entry)}`),
  ].map((lines) => lines.sort())
  const actual = sections.flat()
  const report = `${sections.map((lines) => lines.join('\n')).join('\n\n')}\n`
  console.log(report)
  console.log(sections.map((lines) => `${lines.length} ${lines[0]?.split(' ')[0]}`).join(', '))
  if (process.argv.includes('--update') && failures.length === 0) {
    await writeFile(baselineUrl, report)
  }
  const baseline = (await readFile(baselineUrl, 'utf8')).split(/\r?\n/).filter(Boolean)
  const name = basename(baselineUrl.pathname)
  for (const line of actual) {
    if (!baseline.includes(line)) failures.push(`${name}: add the line “${line}”`)
  }
  for (const line of baseline) {
    if (!actual.includes(line)) failures.push(`${name}: remove the line “${line}”`)
  }
  if (failures.length > 0) {
    console.error(`API coverage check failed:\n${failures.map((line) => `- ${line}`).join('\n')}`)
    process.exitCode = 1
    return
  }
  console.log('API coverage matches the baseline.')
}

await main()
