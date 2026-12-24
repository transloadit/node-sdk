import type { Readable } from 'node:stream'

import type { AssemblyStatus } from '../../alphalib/types/assemblyStatus.ts'
import type { StepsInput } from '../../alphalib/types/template.ts'
import type { CreateAssemblyParams, ReplayAssemblyParams } from '../../apiTypes.ts'
import type { LintFatalLevel } from '../../lintAssemblyInstructions.ts'
import type {
  CompileAssemblyInstructionsFromPromptOptions,
  CreateAssemblyOptions,
  Transloadit,
} from '../../Transloadit.ts'
import type { IOutputCtl } from '../OutputCtl.ts'
import type { NormalizedAssemblyResultFile, NormalizedAssemblyResults } from '../resultFiles.ts'
import type { ResultUrlRow } from '../resultUrls.ts'
import type { AssemblySummary } from '../types.ts'

import { randomUUID } from 'node:crypto'
import EventEmitter from 'node:events'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'
import { Writable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

import { Command, Option } from 'clipanion'
import got, { RequestError } from 'got'
import PQueue from 'p-queue'
import * as t from 'typanion'
import { z } from 'zod'

import { formatLintIssue } from '../../alphalib/assembly-linter.lang.en.ts'
import { tryCatch } from '../../alphalib/tryCatch.ts'
import { assemblyStatusResultSchema } from '../../alphalib/types/assemblyStatus.ts'
import { ensureUniqueCounterValue } from '../../ensureUniqueCounter.ts'
import { prepareInputFiles } from '../../inputFiles.ts'
import { lintAssemblyInstructions } from '../../lintAssemblyInstructions.ts'
import { lintingExamples } from '../docs/assemblyLintingExamples.ts'
import {
  concurrencyOption,
  deleteAfterProcessingOption,
  inputPathsOption,
  printUrlsOption,
  recursiveOption,
  reprocessStaleOption,
  singleAssemblyOption,
  validateSharedFileProcessingOptions,
  watchOption,
} from '../fileProcessingOptions.ts'
import { formatAPIError, readCliInput } from '../helpers.ts'
import { normalizeAssemblyResults } from '../resultFiles.ts'
import { collectNormalizedResultUrlRows, printResultUrls } from '../resultUrls.ts'
import { parseStepsInputJson, readStepsInputFile } from '../stepsInput.ts'
import { assemblySummarySchema, ensureError, isErrnoException } from '../types.ts'
import { AuthenticatedCommand, UnauthenticatedCommand } from './BaseCommand.ts'

// --- From assemblies.ts: Schemas and interfaces ---
export interface AssemblyListOptions {
  before?: string
  after?: string
  fields?: string[]
  keywords?: string[]
  pagesize?: number
}

export interface AssemblyGetOptions {
  assemblies: string[]
}

interface AssemblyDeleteOptions {
  assemblies: string[]
}

export interface AssemblyReplayOptions {
  fields?: Record<string, string>
  reparse?: boolean
  steps?: string
  notify_url?: string
  assemblies: string[]
}

export interface AssemblyLintOptions {
  steps?: string
  template?: string
  fatal?: LintFatalLevel
  fix?: boolean
  providedInput?: string
  json?: boolean
}

export interface AssemblyInstructionsCompileOptions {
  maxAttempts?: number
  mcpServerUrl?: string
  model?: string
  prompt: string
  timeout?: number
}

function formatAssemblyReference({
  assemblyId,
  assemblyUrl,
}: {
  assemblyId: string
  assemblyUrl: string | null
}): string {
  if (assemblyUrl != null) {
    return `Assembly ID: ${assemblyId}, Assembly URL: ${assemblyUrl}`
  }

  return `Assembly ID: ${assemblyId}`
}

function parseTemplateFieldAssignments(
  output: IOutputCtl,
  fields: string[] | undefined,
): Record<string, string> | undefined {
  if (fields == null || fields.length === 0) {
    return undefined
  }

  const fieldsMap: Record<string, string> = {}
  for (const field of fields) {
    const eqIndex = field.indexOf('=')
    if (eqIndex === -1) {
      output.error(`invalid argument for --field: '${field}'`)
      return undefined
    }

    const key = field.slice(0, eqIndex)
    const value = field.slice(eqIndex + 1)
    fieldsMap[key] = value
  }

  return fieldsMap
}

const AssemblySchema = z
  .object({
    id: z.string(),
  })
  .passthrough()

// --- Business logic functions (from assemblies.ts) ---

export function list(
  output: IOutputCtl,
  client: Transloadit,
  { before, after, fields, keywords, pagesize }: AssemblyListOptions,
): Promise<void> {
  const assemblies = client.streamAssemblies({
    fromdate: after,
    todate: before,
    keywords,
    pagesize,
  })

  assemblies.on('readable', () => {
    // Drain the stream, otherwise `end` may never fire.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const assembly: unknown = assemblies.read()
      if (assembly == null) return

      const parsed = AssemblySchema.safeParse(assembly)
      if (!parsed.success) continue

      if (fields == null) {
        output.print(parsed.data.id, assembly)
      } else {
        const record = parsed.data
        const selected = fields.filter((field) => Object.hasOwn(record, field))
        output.print(
          fields
            .map((field) => (Object.hasOwn(record, field) ? record[field] : undefined))
            .join(' '),
          Object.fromEntries(selected.map((field) => [field, record[field]])),
        )
      }
    }
  })

  return new Promise<void>((resolve) => {
    assemblies.on('end', resolve)
    assemblies.on('close', resolve)
    assemblies.on('error', (err: unknown) => {
      output.error(formatAPIError(err))
      resolve()
    })
  })
}

export async function get(
  output: IOutputCtl,
  client: Transloadit,
  { assemblies }: AssemblyGetOptions,
): Promise<void> {
  for (const assembly of assemblies) {
    await delay(1000)
    const result = await client.getAssembly(assembly)
    output.print(result, result)
  }
}

async function deleteAssemblies(
  output: IOutputCtl,
  client: Transloadit,
  { assemblies }: AssemblyDeleteOptions,
): Promise<void> {
  const promises = assemblies.map(async (assembly) => {
    const [err] = await tryCatch(client.cancelAssembly(assembly))
    if (err) {
      output.error(formatAPIError(err))
    }
  })
  await Promise.all(promises)
}

// Export with `delete` alias for tests (can't use `delete` as function name)
export { deleteAssemblies as delete }

export async function replay(
  output: IOutputCtl,
  client: Transloadit,
  { fields, reparse, steps, notify_url, assemblies }: AssemblyReplayOptions,
): Promise<void> {
  if (steps) {
    try {
      await apiCall(await readStepsInputFile(steps, output))
    } catch (err) {
      const error = ensureError(err)
      output.error(error.message)
    }
  } else {
    await apiCall()
  }

  async function apiCall(stepsOverride?: StepsInput): Promise<void> {
    const promises = assemblies.map(async (assembly) => {
      const [err] = await tryCatch(
        client.replayAssembly(assembly, {
          reparse_template: reparse ? 1 : 0,
          fields,
          notify_url,
          steps: stepsOverride as ReplayAssemblyParams['steps'],
        }),
      )
      if (err) {
        output.error(formatAPIError(err))
      }
    })
    await Promise.all(promises)
  }
}

export async function lint(
  output: IOutputCtl,
  client: Transloadit | null,
  { steps, template, fatal, fix, providedInput, json }: AssemblyLintOptions,
): Promise<number> {
  let content: string | null
  let isStdin: boolean
  let inputPath: string | undefined
  try {
    ;({
      content,
      isStdin,
      path: inputPath,
    } = await readCliInput({
      inputPath: steps,
      providedInput,
      allowStdinWhenNoPath: true,
    }))
  } catch (error) {
    output.error(ensureError(error).message)
    return 1
  }

  if (content == null && template == null) {
    output.error('assemblies lint requires --steps or stdin input unless --template is provided')
    return 1
  }

  if (fix && content == null && template != null) {
    output.error('assemblies lint --fix requires local instructions (stdin or --steps)')
    return 1
  }

  let result: Awaited<ReturnType<typeof lintAssemblyInstructions>>
  try {
    if (template != null) {
      if (!client) {
        output.error('Missing client for template lookup')
        return 1
      }
      result = await client.lintAssemblyInstructions({
        assemblyInstructions: content ?? undefined,
        templateId: template,
        fatal,
        fix,
      })
    } else {
      result = await lintAssemblyInstructions({
        assemblyInstructions: content ?? undefined,
        fatal,
        fix,
      })
    }
  } catch (error) {
    output.error(formatAPIError(error))
    return 1
  }

  const issues = result.issues
  // Unchanged wrapped instructions may already include their final newline.
  const fixedInstructions =
    result.fixedInstructions != null && !result.fixedInstructions.endsWith('\n')
      ? `${result.fixedInstructions}\n`
      : result.fixedInstructions

  if (fix && isStdin) {
    if (fixedInstructions == null) {
      output.error('No fixed output available.')
      return 1
    }
    process.stdout.write(fixedInstructions)
    for (const issue of issues) {
      const line = formatLintIssue(issue)
      if (issue.type === 'warning') output.warn(line)
      else output.error(line)
    }
    return result.success ? 0 : 1
  }

  if (fix && inputPath && fixedInstructions != null) {
    await fsp.writeFile(inputPath, fixedInstructions)
  }

  if (json) {
    output.print({ ...result, issues }, result)
  } else if (issues.length === 0) {
    output.print('No issues found', result)
  } else {
    for (const issue of issues) {
      output.print(formatLintIssue(issue), issue)
    }
  }

  return result.success ? 0 : 1
}

function toPositiveInteger(value: number | undefined, optionName: string): number | undefined {
  if (value == null) {
    return undefined
  }

  if (!Number.isInteger(value) || value < 1) {
    throw new Error(`${optionName} must be a positive integer`)
  }

  return value
}

function createCompileOptions({
  maxAttempts,
  mcpServerUrl,
  model,
  prompt,
  timeout,
}: AssemblyInstructionsCompileOptions): CompileAssemblyInstructionsFromPromptOptions {
  return {
    maxAttempts,
    mcpServerUrl,
    model,
    prompt,
    timeout,
  }
}

async function compileAssemblyInstructions(
  output: IOutputCtl,
  client: Transloadit,
  options: AssemblyInstructionsCompileOptions,
): Promise<number> {
  try {
    const result = await client.compileAssemblyInstructionsFromPrompt(createCompileOptions(options))
    output.print(result.instructionsJson, result)
    return 0
  } catch (error) {
    output.error(formatAPIError(error))
    return 1
  }
}

// --- From assemblies-create.ts: Helper classes and functions ---
interface NodeWatcher {
  on(event: 'error', listener: (err: Error) => void): void
  on(event: 'close', listener: () => void): void
  on(event: 'change', listener: (evt: string, filename: string) => void): void
  on(event: string, listener: (...args: unknown[]) => void): void
  close(): void
}

type NodeWatchFn = (path: string, options?: { recursive?: boolean }) => NodeWatcher

let nodeWatch: NodeWatchFn | undefined

async function getNodeWatch(): Promise<NodeWatchFn> {
  if (!nodeWatch) {
    const mod = (await import('node-watch')) as unknown as { default: NodeWatchFn }
    nodeWatch = mod.default
  }
  return nodeWatch
}

// workaround for determining mime-type of stdin
const stdinWithPath = process.stdin as unknown as { path: string }
stdinWithPath.path = '/dev/stdin'

interface OutputPlan {
  mtime: Date
  path?: string
}

interface Job {
  inputPath: string | null
  out: OutputPlan | null
  watchEvent?: boolean
}

type OutputPlanProvider = (inpath: string | null, indir?: string) => Promise<OutputPlan | null>

interface JobEmitterOptions {
  allowOutputCollisions?: boolean
  recursive?: boolean
  outputPlanProvider: OutputPlanProvider
  singleAssembly?: boolean
  watch?: boolean
  reprocessStale?: boolean
}

interface ReaddirJobEmitterOptions {
  dir: string
  recursive?: boolean
  outputPlanProvider: OutputPlanProvider
  topdir?: string
}

interface SingleJobEmitterOptions {
  file: string
  outputPlanProvider: OutputPlanProvider
}

interface WatchJobEmitterOptions {
  file: string
  recursive?: boolean
  outputPlanProvider: OutputPlanProvider
}

interface StatLike {
  isDirectory(): boolean
}

const fstatAsync = promisify(fs.fstat)

async function myStat(
  stdioStream: NodeJS.ReadStream | NodeJS.WriteStream,
  filepath: string,
): Promise<fs.Stats> {
  if (filepath === '-') {
    const stream = stdioStream as NodeJS.ReadStream & { fd: number }
    return await fstatAsync(stream.fd)
  }
  return await fsp.stat(filepath)
}

function getJobInputPath(filepath: string): string {
  const normalizedFile = path.normalize(filepath)
  if (normalizedFile === '-') {
    return stdinWithPath.path
  }

  return normalizedFile
}

function hasPipedStdin(): boolean {
  if (process.stdin.isTTY) return false

  try {
    const stats = fs.fstatSync(process.stdin.fd)
    return stats.isFIFO() || stats.isFile()
  } catch {
    // A closed or unavailable descriptor is not an implicit upload.
    return false
  }
}

function createOutputPlan(pathname: string | undefined, mtime: Date): OutputPlan {
  if (pathname == null) {
    return {
      mtime,
    }
  }

  return {
    mtime,
    path: pathname,
  }
}

async function createExistingPathOutputPlan(outputPath: string | undefined): Promise<OutputPlan> {
  if (outputPath == null) {
    return createOutputPlan(undefined, new Date(0))
  }

  const [, stats] = await tryCatch(fsp.stat(outputPath))
  return createOutputPlan(outputPath, stats?.mtime ?? new Date(0))
}

function dirProvider(output: string, transientInputPaths?: Set<string>): OutputPlanProvider {
  const namesByInput = new Map<string, string>()
  const usedNames = new Set<string>()
  return async (inpath, indir) => {
    if (inpath == null) {
      return await createExistingPathOutputPlan(output)
    }
    if (inpath === '-') {
      throw new Error('You must provide an input to output to a directory')
    }

    const inputKey = path.resolve(inpath)
    let relpath = namesByInput.get(inputKey)
    if (relpath == null) {
      const requestedPath = transientInputPaths?.has(inputKey)
        ? path.basename(inpath)
        : path.relative(indir ?? process.cwd(), inpath).replace(/^(\.\.\/)+/, '')
      const parsed = path.parse(requestedPath)
      relpath = await ensureUniqueCounterValue({
        initialValue: requestedPath,
        isTaken: (candidate) => usedNames.has(candidate),
        reserve: (candidate) => usedNames.add(candidate),
        nextValue: (counter) => path.join(parsed.dir, `${parsed.name}__${counter}${parsed.ext}`),
        scope: usedNames,
      })
      namesByInput.set(inputKey, relpath)
    }
    const outpath = path.join(output, relpath)
    return await createExistingPathOutputPlan(outpath)
  }
}

function fileProvider(output: string): OutputPlanProvider {
  return async (_inpath) => {
    if (output === '-') {
      return await createExistingPathOutputPlan(undefined)
    }

    return await createExistingPathOutputPlan(output)
  }
}

function nullProvider(): OutputPlanProvider {
  return async (_inpath) => null
}

async function downloadResultToFile(
  resultUrl: string,
  outPath: string,
  signal: AbortSignal,
  isCurrent: () => boolean,
): Promise<void> {
  await fsp.mkdir(path.dirname(outPath), { recursive: true })

  const tempPath = path.join(
    path.dirname(outPath),
    `.${path.basename(outPath)}.${randomUUID()}.tmp`,
  )
  const outStream = fs.createWriteStream(tempPath)
  outStream.on('error', () => {})

  const [dlErr] = await tryCatch(pipeline(got.stream(resultUrl, { signal }), outStream))
  if (dlErr) {
    await fsp.rm(tempPath, { force: true })
    throw dlErr
  }

  if (!isCurrent()) {
    await fsp.rm(tempPath, { force: true })
    return
  }
  await fsp.rename(tempPath, outPath)
}

async function downloadResultToStdout(resultUrl: string, signal: AbortSignal): Promise<void> {
  const stdoutStream = new Writable({
    write(chunk, _encoding, callback) {
      let settled = false

      const finish = (err?: Error | null) => {
        if (settled) return
        settled = true
        process.stdout.off('drain', onDrain)
        process.stdout.off('error', onError)
        callback(err ?? undefined)
      }

      const onDrain = () => finish()
      const onError = (err: Error) => finish(err)

      process.stdout.once('error', onError)

      try {
        if (process.stdout.write(chunk)) {
          finish()
          return
        }

        process.stdout.once('drain', onDrain)
      } catch (err) {
        finish(ensureError(err))
      }
    },
    final(callback) {
      callback()
    },
  })

  await pipeline(got.stream(resultUrl, { signal }), stdoutStream)
}

function sanitizeResultName(value: string, fallback?: string): string {
  const base = path.basename(value)
  const name = base.replaceAll('\\', '_').replaceAll('/', '_').replaceAll('\u0000', '')
  if (name === '' || name === '.' || name === '..') {
    if (fallback != null) return sanitizeResultName(fallback)
    throw new Error('Assembly result has an unsafe name')
  }
  return name
}

interface OutputNameSensitivity {
  caseSensitive: boolean
  normalizationSensitive: boolean
}

interface DownloadPathReservations extends OutputNameSensitivity {
  allocations: PQueue
  bundleCommits: PQueue
  bundleOwners: Map<string, { prefixLength: number; byOrigin: Map<string, string> }>
  directories: Set<string>
  ownersByPath: Map<string, string>
  pathsByOwner: Map<string, string>
}

async function outputNameSensitivity(root: string): Promise<OutputNameSensitivity> {
  await fsp.mkdir(root, { recursive: true })
  const probe = await fsp.mkdtemp(path.join(root, '.transloadit-names-'))
  async function distinguishesNames(first: string, second: string): Promise<boolean> {
    await fsp.writeFile(path.join(probe, first), '')
    const [error] = await tryCatch(fsp.lstat(path.join(probe, second)))
    if (error && (!isErrnoException(error) || error.code !== 'ENOENT')) throw error
    return error != null
  }
  try {
    // Assume this tree shares the root's naming rules; nested filesystems are tracked in #615.
    return {
      caseSensitive: await distinguishesNames('case', 'CASE'),
      normalizationSensitive: await distinguishesNames('\u00e9', 'e\u0301'),
    }
  } finally {
    await fsp.rm(probe, { recursive: true, force: true })
  }
}

function downloadPathKey(target: string, reservedPaths: DownloadPathReservations): string {
  const absolutePath = path.resolve(target)
  const folded = reservedPaths.caseSensitive ? absolutePath : absolutePath.toLowerCase()
  return reservedPaths.normalizationSensitive ? folded : folded.normalize('NFC')
}

function hasReservedFileAncestor(target: string, reservedPaths: DownloadPathReservations): boolean {
  let current = downloadPathKey(target, reservedPaths)
  while (true) {
    if (reservedPaths.ownersByPath.has(current) && !reservedPaths.directories.has(current)) {
      return true
    }
    const parent = path.dirname(current)
    if (parent === current) return false
    current = parent
  }
}

function reserveDownloadPath(
  target: string,
  owner: string,
  reservedPaths: DownloadPathReservations,
  directory = false,
): void {
  const key = downloadPathKey(target, reservedPaths)
  reservedPaths.ownersByPath.set(key, owner)
  let current = directory ? key : path.dirname(key)
  while (true) {
    reservedPaths.directories.add(current)
    const parent = path.dirname(current)
    if (parent === current) return
    current = parent
  }
}

async function ensureUniquePath(
  targetPath: string,
  reservedPaths: DownloadPathReservations,
  owner: string,
  directory = false,
  overwriteExistingFile = false,
): Promise<string> {
  const selectedPath = reservedPaths.pathsByOwner.get(owner)
  if (selectedPath != null) return selectedPath
  const parsed = path.parse(targetPath)
  return await ensureUniqueCounterValue({
    initialValue: targetPath,
    isTaken: async (candidate) =>
      await isDownloadPathTaken(
        candidate,
        reservedPaths,
        owner,
        directory,
        overwriteExistingFile && candidate === targetPath,
      ),
    reserve: (candidate) => {
      reserveDownloadPath(candidate, owner, reservedPaths, directory)
      reservedPaths.pathsByOwner.set(owner, candidate)
    },
    nextValue: (counter) =>
      path.join(
        parsed.dir,
        directory ? `${parsed.base}__${counter}` : `${parsed.name}__${counter}${parsed.ext}`,
      ),
    scope: reservedPaths,
  })
}

const resultPathSchema = z.object({
  meta: z.object({ relative_path: z.string().nullish() }).nullish(),
})

function getResultRelativePath(file: NormalizedAssemblyResultFile): string | null {
  const parsed = resultPathSchema.safeParse(file.file)
  if (!parsed.success) throw new Error('Assembly result has invalid relative path metadata')
  const relativePath = parsed.data.meta?.relative_path
  if (relativePath == null) return null
  const name = sanitizeResultName(file.name)
  // Adaptive video results use an empty directory for the master playlist.
  if (relativePath === '') return name

  const normalizedPath = relativePath.replaceAll('\\', '/')
  if (
    normalizedPath.includes('\u0000') ||
    path.win32.isAbsolute(normalizedPath) ||
    /^[a-z]:/i.test(normalizedPath) ||
    normalizedPath.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    throw new Error('Assembly result has an unsafe relative path')
  }

  return path.join(normalizedPath, name)
}

interface AssemblyDownloadTarget {
  bundleRoot?: string
  resultUrl: string
  targetPath: string | null
}

interface BundleDownloadTarget {
  resultUrl: string
  targetPath: string
}

interface StagedBundleDownloadTarget extends BundleDownloadTarget {
  stagingPath: string
}

async function downloadResultBundle(
  targets: BundleDownloadTarget[],
  signal: AbortSignal,
  isCurrent: () => boolean,
  commits: PQueue,
  onDownload: () => void,
): Promise<void> {
  const stagingDirs = new Map<string, string>()
  const staged: StagedBundleDownloadTarget[] = []
  let publicationFailed = false
  try {
    for (const [index, target] of targets.entries()) {
      if (!isCurrent()) return
      const parent = path.dirname(target.targetPath)
      await fsp.mkdir(parent, { recursive: true })
      let stagingDir = stagingDirs.get(parent)
      if (stagingDir == null) {
        // Stage beside each destination so publication also works across nested filesystems.
        stagingDir = await fsp.mkdtemp(path.join(parent, '.transloadit-bundle-'))
        stagingDirs.set(parent, stagingDir)
      }
      const stagingPath = path.join(stagingDir, String(index))
      staged.push({ ...target, stagingPath })
      onDownload()
      await downloadResultToFile(target.resultUrl, stagingPath, signal, () => true)
    }
    await commits.add(async () => {
      if (!isCurrent()) return
      // Finish publication once it starts, even if superseded. A failed newer job must not
      // strand this playlist without its segments, and newer commits must wait for this one.
      const published: { targetPath: string; backupPath: string | null }[] = []
      // Publish segments first. An older playlist can still reference reused segment names.
      const playlistOrder = ({ targetPath }: BundleDownloadTarget): number =>
        /\.m3u8$/i.test(targetPath) ? 1 : 0
      staged.sort((a, b) => playlistOrder(a) - playlistOrder(b))
      try {
        for (const { stagingPath, targetPath } of staged) {
          await fsp.mkdir(path.dirname(targetPath), { recursive: true })
          // Clone where supported, keeping the old file readable until replacement.
          const backupPath = `${stagingPath}.bak`
          const [backupError] = await tryCatch(
            fsp.copyFile(targetPath, backupPath, fs.constants.COPYFILE_FICLONE),
          )
          if (backupError && (!isErrnoException(backupError) || backupError.code !== 'ENOENT')) {
            throw backupError
          }
          await fsp.rename(stagingPath, targetPath)
          published.push({ targetPath, backupPath: backupError ? null : backupPath })
        }
      } catch (error) {
        publicationFailed = true
        const rollbackErrors: Error[] = []
        for (const { targetPath, backupPath } of published.reverse()) {
          const [rollbackError] = await tryCatch(
            backupPath == null
              ? fsp.rm(targetPath, { force: true })
              : fsp.rename(backupPath, targetPath),
          )
          if (!rollbackError) continue
          // Keep the backup for manual recovery if it could not be restored.
          if (backupPath != null) stagingDirs.delete(path.dirname(targetPath))
          rollbackErrors.push(rollbackError)
        }
        if (rollbackErrors.length === 0) throw error
        throw new AggregateError(
          [error, ...rollbackErrors],
          `${ensureError(error).message}. Bundle rollback incomplete: ${rollbackErrors[0].message}`,
          { cause: error },
        )
      }
    })
  } finally {
    const cleanup = [...stagingDirs.values()].map((dir) =>
      fsp.rm(dir, { recursive: true, force: true }),
    )
    // A cleanup error must not mask the publication failure.
    if (publicationFailed) await Promise.allSettled(cleanup)
    else await Promise.all(cleanup)
  }
}

async function assertNoOutputSymlinks(root: string, target: string): Promise<void> {
  // Reject preexisting descendant symlinks; another process can still race filesystem checks.
  const relativePath = path.relative(root, target)
  // The caller explicitly selected the root; only descendants come from result/input metadata.
  if (relativePath === '') return
  if (
    relativePath.startsWith(`..${path.sep}`) ||
    relativePath === '..' ||
    path.isAbsolute(relativePath)
  ) {
    throw new Error('Assembly result path escapes the output directory')
  }

  let current = root
  for (const part of relativePath.split(path.sep)) {
    current = path.join(current, part)
    const [error, stats] = await tryCatch(fsp.lstat(current))
    if (error) {
      if (isErrnoException(error) && (error.code === 'ENOENT' || error.code === 'ENOTDIR')) return
      throw error
    }
    if (stats.isSymbolicLink()) {
      throw new Error('Assembly result path contains a symbolic link')
    }
  }
}

async function isDownloadPathTaken(
  target: string,
  reservedPaths: DownloadPathReservations,
  owner: string,
  directory = false,
  overwriteExistingFile = false,
): Promise<boolean> {
  const key = downloadPathKey(target, reservedPaths)
  if (directory && reservedPaths.directories.has(key)) return false
  const existingOwner = reservedPaths.ownersByPath.get(key)
  if (existingOwner != null) return existingOwner !== owner
  if (reservedPaths.directories.has(key) || hasReservedFileAncestor(target, reservedPaths)) {
    return true
  }
  const [error, stats] = await tryCatch(fsp.lstat(target))
  if (isErrnoException(error) && error.code === 'ENOTDIR') return true
  if (error && (!isErrnoException(error) || error.code !== 'ENOENT')) throw error
  if (error != null) return false
  if (directory) return !stats?.isDirectory()
  return !overwriteExistingFile || !stats?.isFile()
}

async function prepareDownloadDirectory(
  root: string,
  target: string,
  reservedPaths: DownloadPathReservations,
): Promise<void> {
  await assertNoOutputSymlinks(root, target)
  if (hasReservedFileAncestor(target, reservedPaths)) {
    throw new Error('Output directory conflicts with a result file')
  }
  await fsp.mkdir(target, { recursive: true })
}

const STALE_OUTPUT_GRACE_MS = 1000

function isMeaningfullyNewer(newer: Date, older: Date): boolean {
  return newer.getTime() - older.getTime() > STALE_OUTPUT_GRACE_MS
}

interface DirectoryResultFile {
  file: NormalizedAssemblyResultFile
  relativePath: string | null
}

interface DirectoryResultGroup {
  directoryName: string | null
  files: DirectoryResultFile[]
  ownerKey: string | null
  separateDirectory?: boolean
  sourceName?: string | null
  stepName: string
}

const resultSourceSchema = assemblyStatusResultSchema.pick({
  original_basename: true,
  original_id: true,
  original_name: true,
  original_path: true,
})

function isRootPlaylist({ relativePath }: DirectoryResultFile): boolean {
  return relativePath != null && path.dirname(relativePath) === '.' && /\.m3u8$/i.test(relativePath)
}

function storedBundleRoot({ file, relativePath }: DirectoryResultFile): string | null {
  if (relativePath == null || !URL.canParse(file.url)) return null
  const { origin, pathname } = new URL(file.url)
  // Match the entire advertised suffix without interpreting an encoded slash as a separator.
  const parts = pathname.split('/')
  try {
    for (const name of relativePath.split(path.sep).reverse()) {
      const part = parts.pop()
      if (part == null || decodeURIComponent(part) !== name) return null
    }
  } catch (error) {
    if (error instanceof URIError) return null
    throw error
  }
  return origin + parts.join('/')
}

function splitMergedBundles(
  group: DirectoryResultGroup,
  stepsById: Map<string, string[]>,
  reservedPaths: DownloadPathReservations,
  owner: string,
): DirectoryResultGroup[] {
  const { files, ownerKey, sourceName, stepName } = group
  if (files[0].relativePath == null) return [group]
  function hasDuplicatePaths(results: DirectoryResultFile[]): boolean {
    const names = new Set<string>()
    for (const { relativePath } of results) {
      if (relativePath != null) names.add(downloadPathKey(relativePath, reservedPaths))
    }
    return names.size !== results.length
  }
  const sourceKey = JSON.stringify([owner, stepName, ownerKey])
  const previous = reservedPaths.bundleOwners.get(sourceKey)
  const collides = hasDuplicatePaths(files)
  if (!collides && !previous) return [group]

  const duplicate = new Error('Assembly results have duplicate relative paths')
  const seenIds = new Set<string>()
  const origins = files.map((result) => {
    const { id } = result.file.file
    const keys: string[] = []
    if (typeof id === 'string' && id) {
      if (seenIds.has(id) && collides) throw duplicate
      seenIds.add(id)
      for (const name of stepsById.get(id) ?? []) {
        if (name !== stepName) keys.push(`step:${name}`)
      }
    }
    const root = storedBundleRoot(result)
    if (root != null) keys.push(`url:${root}`)
    return { result, keys, root }
  })

  // Each root playlist anchors a bundle. A filter may repeat only some of its files,
  // so compare each known Step and storage directory against the same playlist.
  const playlists = origins
    .filter(({ result }) => isRootPlaylist(result))
    .map(({ keys, root }) => {
      const files: DirectoryResultFile[] = []
      return { keys, root, files }
    })
  const byOrigin = new Map<string, (typeof playlists)[number]>()
  for (const playlist of playlists) {
    for (const key of playlist.keys) {
      if (byOrigin.has(key)) {
        if (!collides) return [group]
        throw duplicate
      }
      byOrigin.set(key, playlist)
    }
  }
  for (const { result, keys } of origins) {
    const playlist = byOrigin.get(keys[0])
    if (!playlist || keys.some((key) => byOrigin.get(key) !== playlist)) {
      if (!collides) return [group]
      throw duplicate
    }
    playlist.files.push(result)
  }

  // Remember how much of a storage path was shared on the first split. Assembly prefixes
  // can change on watch updates, and adding or removing siblings must not change ownership.
  const roots = playlists.flatMap(({ root }) => (root == null ? [] : [root.split('/')]))
  const prefix = roots[0]?.slice(0, -1) ?? []
  for (const parts of roots) {
    const mismatch = prefix.findIndex((part, index) => parts[index] !== part)
    if (mismatch >= 0) prefix.length = mismatch
  }
  const prefixLength = previous?.prefixLength ?? prefix.length
  const aliases = new Map(previous?.byOrigin)
  const directoryName =
    group.directoryName ?? sanitizeResultName(path.parse(sourceName ?? stepName).name, stepName)
  const owners = new Set<string>()
  const groups = playlists.map(({ keys, root, files: bundle }) => {
    if (collides && (bundle.length < 2 || hasDuplicatePaths(bundle))) throw duplicate
    // Either a Step or a storage path may be the only remaining identifier on an update.
    const identities = keys.filter((key) => key.startsWith('step:'))
    if (root != null) identities.push(`path:${root.split('/').slice(prefixLength).join('/')}`)
    const knownOwners = new Set(identities.flatMap((id) => aliases.get(id) ?? []))
    const [existing] = knownOwners
    const key = existing ?? JSON.stringify([ownerKey, identities[0]])
    if (knownOwners.size > 1 || owners.has(key)) throw duplicate
    owners.add(key)
    for (const id of identities) aliases.set(id, key)
    return { directoryName, files: bundle, ownerKey: key, separateDirectory: true, stepName }
  })
  reservedPaths.bundleOwners.set(sourceKey, { prefixLength, byOrigin: aliases })
  return groups
}

function groupDirectoryResults(
  allFiles: NormalizedAssemblyResultFile[],
  reservedPaths: DownloadPathReservations,
  owner: string,
): DirectoryResultGroup[] {
  const steps = new Map<string, DirectoryResultFile[]>()
  for (const file of allFiles) {
    const files = steps.get(file.stepName) ?? []
    files.push({ file, relativePath: getResultRelativePath(file) })
    steps.set(file.stepName, files)
  }

  const groups: DirectoryResultGroup[] = []
  const stepsById = new Map<string, string[]>()
  for (const [stepName, stepFiles] of steps) {
    if (!stepFiles.some((file) => file.relativePath != null)) {
      groups.push({ directoryName: null, files: stepFiles, ownerKey: null, stepName })
      continue
    }

    const sources = new Map<
      string,
      { identity: string; name: string | null; files: DirectoryResultFile[] }
    >()
    for (const file of stepFiles) {
      const parsed = resultSourceSchema.safeParse(file.file.file)
      const source = parsed.success ? parsed.data : undefined
      const sourceId = JSON.stringify(source?.original_id ?? null)
      const name = source?.original_name ?? source?.original_basename ?? null
      const group = sources.get(sourceId) ?? {
        // original_path can be a shared directory, so the source filename is also required.
        identity: JSON.stringify([source?.original_path ?? null, name]),
        name,
        files: [],
      }
      group.files.push(file)
      sources.set(sourceId, group)
    }

    const sourceOccurrences = new Map<string, number>()
    for (const { identity, name, files } of sources.values()) {
      const occurrence = sourceOccurrences.get(identity) ?? 0
      sourceOccurrences.set(identity, occurrence + 1)
      // Ordinary files can be renamed independently, even when they share an HLS source.
      for (const linked of [true, false]) {
        const groupFiles = files.filter(({ relativePath }) => (relativePath != null) === linked)
        if (groupFiles.length === 0) continue
        groups.push({
          directoryName:
            sources.size > 1
              ? sanitizeResultName(path.parse(name ?? stepName).name, stepName)
              : null,
          files: groupFiles,
          // Upload IDs change between watch runs. Paths and names keep source ownership stable
          // even when results arrive in a different order.
          ownerKey: JSON.stringify([identity, occurrence, linked]),
          sourceName: name,
          stepName,
        })
        // /file/filter preserves IDs. Only Steps with one root playlist for this upload
        // establish membership, and several passthrough Steps may repeat a bundle.
        if (!linked || groupFiles.length < 2 || groupFiles.filter(isRootPlaylist).length !== 1)
          continue
        for (const { file } of groupFiles) {
          const { id } = file.file
          if (typeof id !== 'string' || !id) continue
          const names = stepsById.get(id) ?? []
          names.push(stepName)
          stepsById.set(id, names)
        }
      }
    }
  }
  return groups.flatMap((group) => splitMergedBundles(group, stepsById, reservedPaths, owner))
}

async function buildDirectoryDownloadTargets({
  allFiles,
  baseDir,
  groupByStep,
  owner,
  outputRoot,
  overwritePath,
  reservedPaths,
}: {
  allFiles: NormalizedAssemblyResultFile[]
  baseDir: string
  groupByStep: boolean
  owner: string
  outputRoot: string
  overwritePath?: string
  reservedPaths: DownloadPathReservations
}): Promise<AssemblyDownloadTarget[]> {
  await prepareDownloadDirectory(outputRoot, baseDir, reservedPaths)

  const targets: AssemblyDownloadTarget[] = []
  const groups = groupDirectoryResults(allFiles, reservedPaths, owner)
  for (const { directoryName, files, ownerKey, separateDirectory, stepName } of groups) {
    const safeStepName = sanitizeResultName(stepName)
    let targetDir = groupByStep ? path.join(baseDir, safeStepName) : baseDir
    if (directoryName != null) targetDir = path.join(targetDir, directoryName)
    const linked = files.some((file) => file.relativePath != null)
    const groupOwner = JSON.stringify([owner, stepName, ownerKey])
    const selectedGroupDir = linked ? reservedPaths.pathsByOwner.get(groupOwner) : undefined
    if (selectedGroupDir != null) targetDir = selectedGroupDir
    const names = files.map(
      ({ file, relativePath }) => relativePath ?? sanitizeResultName(file.name),
    )
    for (const name of names) {
      await assertNoOutputSymlinks(outputRoot, path.join(targetDir, name))
    }

    if (linked) {
      // Source folders share this parent, so changing their suffix cannot fix a blocked parent.
      if (directoryName != null) {
        await prepareDownloadDirectory(outputRoot, path.dirname(targetDir), reservedPaths)
      }
      const initialDir = targetDir
      // Selection and reservation share the same lock as ordinary result paths. A bundle must
      // move together on collisions, while later watch updates reuse its owned destinations.
      targetDir = await ensureUniqueCounterValue({
        initialValue: initialDir,
        isTaken: async (candidate) => {
          const heldBy = reservedPaths.ownersByPath.get(downloadPathKey(candidate, reservedPaths))
          if (directoryName != null && heldBy != null && heldBy !== groupOwner) return true
          if (
            (separateDirectory || candidate !== initialDir) &&
            (await isDownloadPathTaken(candidate, reservedPaths, groupOwner))
          )
            return true
          const collisions = await Promise.all(
            names.map((name) =>
              isDownloadPathTaken(path.join(candidate, name), reservedPaths, groupOwner),
            ),
          )
          const collides = collisions.some(Boolean)
          // Moving an already downloaded bundle would leave its previous playlist stale.
          if (collides && selectedGroupDir != null) {
            throw new Error('Assembly result path conflicts with an existing download')
          }
          return collides
        },
        reserve: (candidate) => {
          if (separateDirectory || candidate !== initialDir)
            reserveDownloadPath(candidate, groupOwner, reservedPaths, true)
          for (const name of names) {
            reserveDownloadPath(path.join(candidate, name), groupOwner, reservedPaths)
          }
          reservedPaths.pathsByOwner.set(groupOwner, candidate)
        },
        nextValue: (counter) => {
          if (directoryName != null) {
            return path.join(path.dirname(initialDir), `${directoryName}__${counter}`)
          }
          const suffix = groupByStep ? counter : counter - 1
          return path.join(baseDir, suffix === 0 ? safeStepName : `${safeStepName}__${suffix}`)
        },
        scope: reservedPaths,
      })
    }

    await prepareDownloadDirectory(outputRoot, targetDir, reservedPaths)
    const nameOccurrences = new Map<string, number>()
    for (const [index, { file }] of files.entries()) {
      const name = names[index]
      const occurrence = nameOccurrences.get(name) ?? 0
      nameOccurrences.set(name, occurrence + 1)
      const targetPath = path.join(targetDir, name)
      const selectedPath = linked
        ? targetPath
        : await ensureUniquePath(
            targetPath,
            reservedPaths,
            JSON.stringify([groupOwner, name, occurrence]),
            false,
            overwritePath != null && path.resolve(targetPath) === path.resolve(overwritePath),
          )
      await assertNoOutputSymlinks(outputRoot, selectedPath)
      targets.push({
        bundleRoot: linked ? targetDir : undefined,
        resultUrl: file.url,
        targetPath: selectedPath,
      })
    }
  }

  return targets
}

function getSingleResultDownloadTarget(
  allFiles: NormalizedAssemblyResultFile[],
  targetPath: string | null,
): AssemblyDownloadTarget[] {
  const first = allFiles[0]
  const resultUrl = first?.url ?? null
  if (resultUrl == null) {
    return []
  }

  return [{ resultUrl, targetPath }]
}

async function resolveResultDownloadTargets({
  hasDirectoryInput,
  inPath,
  inputs,
  normalizedResults,
  outputMode,
  outputPath,
  outputRoot,
  outputRootIsDirectory,
  owner,
  reservedPaths,
  singleAssembly,
}: {
  hasDirectoryInput: boolean
  inPath: string | null
  inputs: string[]
  normalizedResults: NormalizedAssemblyResults
  outputMode?: 'directory' | 'file'
  outputPath: string | null
  outputRoot: string
  outputRootIsDirectory: boolean
  owner: string
  reservedPaths: DownloadPathReservations
  singleAssembly?: boolean
}): Promise<AssemblyDownloadTarget[]> {
  const { allFiles, entries } = normalizedResults
  const linked = allFiles.some((file) => getResultRelativePath(file) != null)
  // Ordinary CLI outputs retain their input/Step layout. HLS uses linked result paths so
  // playlist references remain reachable; moving those formerly broken outputs is intentional.
  const keepInputStepLayout =
    outputMode !== 'directory' && inPath != null && allFiles.length > 1 && !linked
  const shouldGroupByInput =
    !singleAssembly &&
    inPath != null &&
    (hasDirectoryInput ||
      (inputs.length > 1 && (allFiles.length > 1 || outputMode === 'directory')))

  const resolveDirectoryBaseDir = (): string => {
    if (outputPath != null && (keepInputStepLayout || hasDirectoryInput)) {
      return allFiles.length === 1 && outputMode !== 'directory'
        ? path.dirname(outputPath)
        : path.join(path.dirname(outputPath), path.parse(outputPath).name)
    }
    if (!linked && outputMode !== 'directory' && inPath != null && outputPath != null) {
      return path.dirname(outputPath)
    }
    if (!shouldGroupByInput || inPath == null) return outputRoot
    return path.join(outputRoot, path.parse(path.basename(outputPath ?? inPath)).name)
  }

  if (!outputRootIsDirectory) {
    if (allFiles.length > 1) {
      if (outputPath == null) {
        throw new Error('stdout can only receive a single result file')
      }

      throw new Error(
        'file outputs can only receive a single result file; use -o <dir>/ to write multiple results to a directory',
      )
    }

    return getSingleResultDownloadTarget(allFiles, outputPath)
  }

  if (singleAssembly) {
    return await buildDirectoryDownloadTargets({
      allFiles,
      baseDir: outputRoot,
      groupByStep: inputs.length === 0,
      owner,
      outputRoot,
      reservedPaths,
    })
  }

  let baseDir = resolveDirectoryBaseDir()
  if (path.resolve(baseDir) !== path.resolve(outputRoot)) {
    // Input grouping directories share the result namespace, including files already reserved
    // by another Assembly. Reuse existing directories and suffix a conflicting filename.
    await assertNoOutputSymlinks(outputRoot, baseDir)
    await prepareDownloadDirectory(outputRoot, path.dirname(baseDir), reservedPaths)
    baseDir = await ensureUniquePath(
      baseDir,
      reservedPaths,
      JSON.stringify([owner, 'input-directory']),
      true,
    )
  }

  return await buildDirectoryDownloadTargets({
    allFiles,
    baseDir,
    groupByStep: keepInputStepLayout || inPath == null || entries.length > 1,
    owner,
    outputRoot,
    // The mapped single-file destination is also the historical freshness marker. Updating it
    // lets an unchanged rerun skip processing; differently named results retain collision suffixes.
    overwritePath:
      inPath != null && allFiles.length === 1 && !linked ? (outputPath ?? undefined) : undefined,
    reservedPaths,
  })
}

async function shouldSkipStaleOutput({
  inputPaths,
  outputPath,
  outputPlanMtime,
  outputRootIsDirectory,
  reprocessStale,
  singleInputReference = 'output-plan',
}: {
  inputPaths: string[]
  outputPath: string | null
  outputPlanMtime: Date
  outputRootIsDirectory: boolean
  reprocessStale?: boolean
  singleInputReference?: 'input' | 'output-plan'
}): Promise<boolean> {
  if (reprocessStale || outputPath == null || outputRootIsDirectory) {
    return false
  }

  if (inputPaths.length === 0 || inputPaths.some((inputPath) => inputPath === stdinWithPath.path)) {
    return false
  }

  const [outputErr, outputStat] = await tryCatch(fsp.stat(outputPath))
  if (outputErr != null || outputStat == null) {
    return false
  }

  if (inputPaths.length === 1) {
    if (singleInputReference === 'output-plan') {
      return isMeaningfullyNewer(outputStat.mtime, outputPlanMtime)
    }

    const [inputErr, inputStat] = await tryCatch(fsp.stat(inputPaths[0]))
    if (inputErr != null || inputStat == null) {
      return false
    }

    return isMeaningfullyNewer(outputStat.mtime, inputStat.mtime)
  }

  const inputStats = await Promise.all(
    inputPaths.map(async (inputPath) => {
      const [inputErr, inputStat] = await tryCatch(fsp.stat(inputPath))
      if (inputErr != null || inputStat == null) {
        return null
      }
      return inputStat
    }),
  )

  if (inputStats.some((inputStat) => inputStat == null)) {
    return false
  }

  return inputStats.every((inputStat) => {
    return inputStat != null && isMeaningfullyNewer(outputStat.mtime, inputStat.mtime)
  })
}

async function materializeAssemblyResults({
  abortSignal,
  hasDirectoryInput,
  inPath,
  isCurrent,
  inputs,
  normalizedResults,
  outputMode,
  outputPath,
  outputRoot,
  outputRootIsDirectory,
  outputctl,
  owner,
  reservedPaths,
  singleAssembly,
}: {
  abortSignal: AbortSignal
  hasDirectoryInput: boolean
  inPath: string | null
  isCurrent: () => boolean
  inputs: string[]
  normalizedResults: NormalizedAssemblyResults
  outputMode?: 'directory' | 'file'
  outputPath: string | null
  outputRoot: string | null
  outputRootIsDirectory: boolean
  outputctl: IOutputCtl
  owner: string
  reservedPaths: DownloadPathReservations
  singleAssembly?: boolean
}): Promise<void> {
  if (outputRoot == null) {
    return
  }

  // Directory creation and filename reservation must share a lock across concurrent jobs.
  const targets = await reservedPaths.allocations.add(
    async () =>
      await resolveResultDownloadTargets({
        hasDirectoryInput,
        inPath,
        inputs,
        normalizedResults,
        outputMode,
        outputPath,
        outputRoot,
        outputRootIsDirectory,
        owner,
        reservedPaths,
        singleAssembly,
      }),
  )

  const bundles = new Map<string, BundleDownloadTarget[]>()
  const downloads: Array<() => Promise<void>> = []
  for (const { bundleRoot, resultUrl, targetPath } of targets) {
    if (bundleRoot != null && targetPath != null) {
      const files = bundles.get(bundleRoot) ?? []
      files.push({ resultUrl, targetPath })
      bundles.set(bundleRoot, files)
      continue
    }
    downloads.push(async () => {
      outputctl.debug('DOWNLOADING')
      if (targetPath == null) await downloadResultToStdout(resultUrl, abortSignal)
      else await downloadResultToFile(resultUrl, targetPath, abortSignal, isCurrent)
    })
  }
  for (const files of bundles.values()) {
    downloads.push(
      async () =>
        await downloadResultBundle(files, abortSignal, isCurrent, reservedPaths.bundleCommits, () =>
          outputctl.debug('DOWNLOADING'),
        ),
    )
  }

  for (const download of downloads) {
    const [dlErr] = await tryCatch(download())
    if (dlErr) {
      if (dlErr.name === 'AbortError') {
        continue
      }
      outputctl.error(dlErr.message)
      throw dlErr
    }
  }
}

class MyEventEmitter extends EventEmitter {
  protected hasEnded: boolean

  constructor() {
    super()
    this.hasEnded = false
  }

  override emit(event: string | symbol, ...args: unknown[]): boolean {
    if (this.hasEnded) return false
    if (event === 'end' || event === 'error') {
      this.hasEnded = true
      return super.emit(event, ...args)
    }
    return super.emit(event, ...args)
  }
}

class ReaddirJobEmitter extends MyEventEmitter {
  constructor({ dir, recursive, outputPlanProvider, topdir = dir }: ReaddirJobEmitterOptions) {
    super()

    process.nextTick(() => {
      this.processDirectory({
        dir,
        recursive,
        outputPlanProvider,
        topdir,
      }).catch((err) => {
        this.emit('error', err)
      })
    })
  }

  private async processDirectory({
    dir,
    recursive,
    outputPlanProvider,
    topdir,
  }: ReaddirJobEmitterOptions & { topdir: string }): Promise<void> {
    const files = await fsp.readdir(dir)

    const pendingOperations: Promise<void>[] = []

    for (const filename of files) {
      const file = path.normalize(path.join(dir, filename))
      pendingOperations.push(this.processFile({ file, recursive, outputPlanProvider, topdir }))
    }

    await Promise.all(pendingOperations)
    this.emit('end')
  }

  private async processFile({
    file,
    recursive = false,
    outputPlanProvider,
    topdir,
  }: {
    file: string
    recursive?: boolean
    outputPlanProvider: OutputPlanProvider
    topdir: string
  }): Promise<void> {
    const stats = await fsp.stat(file)

    if (stats.isDirectory()) {
      if (recursive) {
        await new Promise<void>((resolve, reject) => {
          const subdirEmitter = new ReaddirJobEmitter({
            dir: file,
            recursive,
            outputPlanProvider,
            topdir,
          })
          subdirEmitter.on('job', (job: Job) => this.emit('job', job))
          subdirEmitter.on('error', (error: Error) => reject(error))
          subdirEmitter.on('end', () => resolve())
        })
      }
    } else {
      const outputPlan = await outputPlanProvider(file, topdir)
      this.emit('job', { inputPath: getJobInputPath(file), out: outputPlan })
    }
  }
}

class SingleJobEmitter extends MyEventEmitter {
  constructor({ file, outputPlanProvider }: SingleJobEmitterOptions) {
    super()

    const normalizedFile = path.normalize(file)
    outputPlanProvider(normalizedFile)
      .then((outputPlan) => {
        process.nextTick(() => {
          this.emit('job', { inputPath: getJobInputPath(normalizedFile), out: outputPlan })
          this.emit('end')
        })
      })
      .catch((err: unknown) => {
        process.nextTick(() => {
          this.emit('error', ensureError(err))
        })
      })
  }
}

class InputlessJobEmitter extends MyEventEmitter {
  constructor({ outputPlanProvider }: { outputPlanProvider: OutputPlanProvider }) {
    super()

    process.nextTick(() => {
      outputPlanProvider(null)
        .then((outputPlan) => {
          try {
            this.emit('job', { inputPath: null, out: outputPlan })
          } catch (err) {
            this.emit('error', ensureError(err))
            return
          }

          this.emit('end')
        })
        .catch((err: unknown) => {
          this.emit('error', ensureError(err))
        })
    })
  }
}

class NullJobEmitter extends MyEventEmitter {
  constructor() {
    super()
    process.nextTick(() => this.emit('end'))
  }
}

class WatchJobEmitter extends MyEventEmitter {
  private watcher: NodeWatcher | null = null

  constructor({ file, recursive, outputPlanProvider }: WatchJobEmitterOptions) {
    super()

    this.init({ file, recursive, outputPlanProvider }).catch((err) => {
      this.emit('error', err)
    })

    // Clean up watcher on process exit signals
    const cleanup = () => this.close()
    process.once('SIGINT', cleanup)
    process.once('SIGTERM', cleanup)
  }

  /** Close the file watcher and release resources */
  close(): void {
    if (this.watcher) {
      this.watcher.close()
      this.watcher = null
    }
  }

  private async init({
    file,
    recursive,
    outputPlanProvider,
  }: WatchJobEmitterOptions): Promise<void> {
    const stats = await fsp.stat(file)
    const topdir = stats.isDirectory() ? file : undefined

    const watchFn = await getNodeWatch()
    this.watcher = watchFn(file, { recursive })

    this.watcher.on('error', (err: Error) => {
      this.close()
      this.emit('error', err)
    })
    this.watcher.on('close', () => this.emit('end'))
    this.watcher.on('change', (_evt: string, filename: string) => {
      const normalizedFile = path.normalize(filename)
      this.handleChange(normalizedFile, topdir, outputPlanProvider).catch((err) => {
        this.emit('error', err)
      })
    })
  }

  private async handleChange(
    normalizedFile: string,
    topdir: string | undefined,
    outputPlanProvider: OutputPlanProvider,
  ): Promise<void> {
    const stats = await fsp.stat(normalizedFile)
    if (stats.isDirectory()) return

    const outputPlan = await outputPlanProvider(normalizedFile, topdir)
    this.emit('job', {
      inputPath: getJobInputPath(normalizedFile),
      out: outputPlan,
      watchEvent: true,
    })
  }
}

class MergedJobEmitter extends MyEventEmitter {
  constructor(...jobEmitters: MyEventEmitter[]) {
    super()

    let ncomplete = 0

    for (const jobEmitter of jobEmitters) {
      jobEmitter.on('error', (err: Error) => this.emit('error', err))
      jobEmitter.on('job', (job: Job) => this.emit('job', job))
      jobEmitter.on('end', () => {
        if (++ncomplete === jobEmitters.length) this.emit('end')
      })
    }

    if (jobEmitters.length === 0) {
      this.emit('end')
    }
  }
}

class ConcattedJobEmitter extends MyEventEmitter {
  constructor(emitterFn: () => MyEventEmitter, ...emitterFns: (() => MyEventEmitter)[]) {
    super()

    const emitter = emitterFn()

    emitter.on('error', (err: Error) => this.emit('error', err))
    emitter.on('job', (job: Job) => this.emit('job', job))

    if (emitterFns.length === 0) {
      emitter.on('end', () => this.emit('end'))
    } else {
      emitter.on('end', () => {
        const firstFn = emitterFns[0]
        if (!firstFn) {
          this.emit('end')
          return
        }
        const restEmitter = new ConcattedJobEmitter(firstFn, ...emitterFns.slice(1))
        restEmitter.on('error', (err: Error) => this.emit('error', err))
        restEmitter.on('job', (job: Job) => this.emit('job', job))
        restEmitter.on('end', () => this.emit('end'))
      })
    }
  }
}

function detectConflicts(jobEmitter: EventEmitter): MyEventEmitter {
  const emitter = new MyEventEmitter()
  const outfileAssociations: Record<string, string> = {}

  jobEmitter.on('end', () => emitter.emit('end'))
  jobEmitter.on('error', (err: Error) => emitter.emit('error', err))
  jobEmitter.on('job', (job: Job) => {
    if (job.watchEvent) {
      emitter.emit('job', job)
      return
    }

    if (job.inputPath == null || job.out == null) {
      emitter.emit('job', job)
      return
    }
    const inPath = job.inputPath
    const outPath = job.out.path
    if (outPath == null) {
      emitter.emit('job', job)
      return
    }
    if (Object.hasOwn(outfileAssociations, outPath) && outfileAssociations[outPath] !== inPath) {
      emitter.emit(
        'error',
        new Error(`Output collision between '${inPath}' and '${outfileAssociations[outPath]}'`),
      )
    } else {
      outfileAssociations[outPath] = inPath
      emitter.emit('job', job)
    }
  })

  return emitter
}

function dismissStaleJobs(jobEmitter: EventEmitter): MyEventEmitter {
  const emitter = new MyEventEmitter()
  const pendingChecks: Promise<void>[] = []

  jobEmitter.on('end', () => Promise.all(pendingChecks).then(() => emitter.emit('end')))
  jobEmitter.on('error', (err: Error) => emitter.emit('error', err))
  jobEmitter.on('job', (job: Job) => {
    // An older download can finish after a watch change and have a misleading newer mtime.
    if (job.watchEvent || job.inputPath == null || job.out == null) {
      emitter.emit('job', job)
      return
    }

    const inPath = job.inputPath
    const checkPromise = fsp
      .stat(inPath)
      .then((stats) => {
        const inM = stats.mtime
        const outM = job.out?.mtime ?? new Date(0)

        if (outM <= inM) emitter.emit('job', job)
      })
      .catch(() => {
        emitter.emit('job', job)
      })
    pendingChecks.push(checkPromise)
  })

  return emitter
}

function passthroughJobs(jobEmitter: EventEmitter): MyEventEmitter {
  const emitter = new MyEventEmitter()

  jobEmitter.on('end', () => emitter.emit('end'))
  jobEmitter.on('error', (err: Error) => emitter.emit('error', err))
  jobEmitter.on('job', (job: Job) => emitter.emit('job', job))

  return emitter
}

function makeJobEmitter(
  inputs: string[],
  {
    allowOutputCollisions,
    recursive,
    outputPlanProvider,
    singleAssembly,
    watch: watchOption,
    reprocessStale,
  }: JobEmitterOptions,
): MyEventEmitter {
  const emitter = new EventEmitter()

  const emitterFns: (() => MyEventEmitter)[] = []
  const watcherFns: (() => MyEventEmitter)[] = []

  async function processInputs(): Promise<void> {
    for (const input of inputs) {
      if (input === '-') {
        emitterFns.push(() => new SingleJobEmitter({ file: input, outputPlanProvider }))
        watcherFns.push(() => new NullJobEmitter())
      } else {
        const stats = await fsp.stat(input)
        if (stats.isDirectory()) {
          emitterFns.push(
            () =>
              new ReaddirJobEmitter({
                dir: input,
                recursive,
                outputPlanProvider,
              }),
          )
          watcherFns.push(
            () =>
              new WatchJobEmitter({
                file: input,
                recursive,
                outputPlanProvider,
              }),
          )
        } else {
          emitterFns.push(() => new SingleJobEmitter({ file: input, outputPlanProvider }))
          watcherFns.push(
            () =>
              new WatchJobEmitter({
                file: input,
                recursive,
                outputPlanProvider,
              }),
          )
        }
      }
    }

    if (inputs.length === 0) {
      emitterFns.push(() => new InputlessJobEmitter({ outputPlanProvider }))
    }

    startEmitting()
  }

  function startEmitting(): void {
    let source: MyEventEmitter = new MergedJobEmitter(...emitterFns.map((f) => f()))

    if (watchOption) {
      source = new ConcattedJobEmitter(
        () => source,
        () => new MergedJobEmitter(...watcherFns.map((f) => f())),
      )
    }

    source.on('job', (job: Job) => emitter.emit('job', job))
    source.on('error', (err: Error) => emitter.emit('error', err))
    source.on('end', () => emitter.emit('end'))
  }

  processInputs().catch((err) => {
    emitter.emit('error', err)
  })

  const conflictFilter = allowOutputCollisions ? passthroughJobs : detectConflicts
  const staleFilter = reprocessStale || singleAssembly ? passthroughJobs : dismissStaleJobs

  return staleFilter(conflictFilter(emitter))
}

export interface AssembliesCreateOptions {
  steps?: string
  stepsData?: StepsInput
  template?: string
  fields?: Record<string, string>
  outputMode?: 'directory' | 'file'
  watch?: boolean
  recursive?: boolean
  inputs: string[]
  /** Prepared URL/base64 uploads whose temporary parent paths must not enter the output layout. */
  transientInputPaths?: string[]
  output?: string | null
  del?: boolean
  reprocessStale?: boolean
  singleAssembly?: boolean
  concurrency?: number
  printUrls?: boolean
  urlDownloadTimeoutMs?: number
}

const DEFAULT_CONCURRENCY = 5
const DEFAULT_URL_DOWNLOAD_TIMEOUT_MS = 5 * 60 * 1000

interface PreparedCreateOptions {
  transientInputPaths?: Set<string>
  effectiveStepsData: StepsInput | undefined
  hasDirectoryInput: boolean
  outstat: StatLike | undefined
  resolvedOutput: string | null | undefined
}

function isUrlInput(input: string): boolean {
  return /^https?:\/\//i.test(input)
}

async function prepareCreateOptions(
  outputctl: IOutputCtl,
  {
    steps,
    stepsData,
    outputMode,
    output,
    inputs,
    singleAssembly,
    transientInputPaths,
  }: AssembliesCreateOptions,
): Promise<PreparedCreateOptions> {
  // Quick fix for https://github.com/transloadit/transloadify/issues/13
  // Only default to stdout when output is undefined (not provided), not when explicitly null
  let resolvedOutput = output
  if (resolvedOutput === undefined && !process.stdout.isTTY) resolvedOutput = '-'

  // Read steps file async before entering the Promise constructor
  // We use StepsInput (the input type) rather than the transformed output type
  // to avoid zod adding default values that the API may reject
  let effectiveStepsData = stepsData
  if (steps) {
    effectiveStepsData = await readStepsInputFile(steps, outputctl)
  }

  // Determine output stat async before entering the Promise constructor
  let outstat: StatLike | undefined
  if (resolvedOutput != null) {
    const isDirectoryOutput =
      outputMode === 'directory' || resolvedOutput.endsWith('/') || resolvedOutput.endsWith('\\')
    const [err, stat] = await tryCatch(myStat(process.stdout, resolvedOutput))
    if (err && (!isErrnoException(err) || err.code !== 'ENOENT')) throw err
    outstat =
      stat ??
      ({
        isDirectory: () => isDirectoryOutput,
      } satisfies StatLike)

    if (outputMode === 'directory' && stat != null && !stat.isDirectory()) {
      const msg = 'Output must be a directory for this command'
      outputctl.error(msg)
      throw new Error(msg)
    }

    if (!outstat.isDirectory() && inputs.length !== 0 && !singleAssembly) {
      const firstInput = inputs[0]
      if (firstInput) {
        const firstInputStat = isUrlInput(firstInput)
          ? { isDirectory: () => false }
          : await myStat(process.stdin, firstInput)
        if (inputs.length > 1 || firstInputStat.isDirectory()) {
          const msg = 'Output must be a directory when specifying multiple inputs'
          outputctl.error(msg)
          throw new Error(msg)
        }
      }
    }
  }

  const inputStats = await Promise.all(
    inputs.map(async (input) => {
      if (input === '-' || isUrlInput(input)) return null
      return await myStat(process.stdin, input)
    }),
  )
  const hasDirectoryInput = inputStats.some((stat) => stat?.isDirectory() === true)
  return {
    effectiveStepsData,
    hasDirectoryInput,
    outstat,
    resolvedOutput,
    transientInputPaths:
      transientInputPaths == null
        ? undefined
        : new Set(transientInputPaths.map((inputPath) => path.resolve(inputPath))),
  }
}

// --- Main assembly create function ---
/** Create Assemblies after materializing URL inputs as temporary local uploads. */
export async function create(
  outputctl: IOutputCtl,
  client: Transloadit,
  options: AssembliesCreateOptions,
): ReturnType<typeof createWithLocalInputs> {
  const preparedOptions = await prepareCreateOptions(outputctl, options)
  const urlDownloadTimeoutMs =
    toPositiveInteger(options.urlDownloadTimeoutMs, '--url-download-timeout') ??
    DEFAULT_URL_DOWNLOAD_TIMEOUT_MS
  if (!options.inputs.some(isUrlInput))
    return await createWithLocalInputs(outputctl, client, options, preparedOptions)
  if (options.watch) throw new Error('--watch requires local inputs')

  const preparedInputs: Array<Awaited<ReturnType<typeof prepareInputFiles>>> = []
  const localInputs: string[] = []
  const transientInputPaths = preparedOptions.transientInputPaths ?? new Set<string>()
  try {
    for (const [index, input] of options.inputs.entries()) {
      if (!isUrlInput(input)) {
        localInputs.push(input)
        continue
      }
      const field = String(index)
      // Separate staging roots protect case-only filenames and repeated URLs from aliasing.
      const prepared = await prepareInputFiles({
        inputFiles: [{ kind: 'url', field, url: input }],
        allowPrivateUrls: false,
        // Uploading preserves :original and Template semantics, just as Intents do.
        urlStrategy: 'download',
        urlDownloadTimeoutMs,
      })
      preparedInputs.push(prepared)
      const localPath = prepared.files[field]
      if (localPath == null) throw new Error('URL input could not be prepared')
      localInputs.push(localPath)
      transientInputPaths.add(path.resolve(localPath))
    }
    return await createWithLocalInputs(
      outputctl,
      client,
      {
        ...options,
        inputs: localInputs,
      },
      { ...preparedOptions, transientInputPaths },
    )
  } finally {
    await Promise.all(
      preparedInputs.flatMap((prepared) => prepared.cleanup.map((cleanup) => cleanup())),
    )
  }
}

async function createWithLocalInputs(
  outputctl: IOutputCtl,
  client: Transloadit,
  {
    template,
    fields,
    outputMode,
    watch: watchOption,
    recursive,
    inputs,
    del,
    reprocessStale,
    singleAssembly,
    concurrency = DEFAULT_CONCURRENCY,
    printUrls = false,
  }: AssembliesCreateOptions,
  preparedOptions: PreparedCreateOptions,
): Promise<{
  assemblies: AssemblySummary[]
  resultUrls: ResultUrlRow[]
  results: unknown[]
  hasFailures: boolean
}> {
  const { effectiveStepsData, hasDirectoryInput, outstat, resolvedOutput } = preparedOptions
  const nameSensitivity =
    resolvedOutput != null && outstat?.isDirectory()
      ? await outputNameSensitivity(resolvedOutput)
      : { caseSensitive: true, normalizationSensitive: true }

  return new Promise((resolve, reject) => {
    const params: CreateAssemblyParams = (
      effectiveStepsData
        ? { steps: effectiveStepsData as CreateAssemblyParams['steps'] }
        : { template_id: template }
    ) as CreateAssemblyParams
    if (fields) {
      params.fields = fields
    }

    const outputPlanProvider: OutputPlanProvider =
      resolvedOutput == null
        ? nullProvider()
        : outstat?.isDirectory()
          ? dirProvider(resolvedOutput, preparedOptions.transientInputPaths)
          : fileProvider(resolvedOutput)

    const emitter = makeJobEmitter(inputs, {
      allowOutputCollisions: singleAssembly,
      outputPlanProvider,
      recursive,
      watch: watchOption,
      singleAssembly,
      reprocessStale,
    })

    // Use p-queue for concurrency management
    const queue = new PQueue({ concurrency })
    const results: unknown[] = []
    const assemblies: AssemblySummary[] = []
    const resultUrls: ResultUrlRow[] = []
    const reservedResultPaths: DownloadPathReservations = {
      allocations: new PQueue({ concurrency: 1 }),
      bundleCommits: new PQueue({ concurrency: 1 }),
      ...nameSensitivity,
      directories: new Set(),
      ownersByPath: new Map(),
      pathsByOwner: new Map(),
      bundleOwners: new Map(),
    }
    const latestWatchJobTokenByOutputPath = new Map<string, number>()
    let hasFailures = false
    let nextWatchJobToken = 0
    // AbortController to cancel all in-flight createAssembly calls when an error occurs
    const abortController = new AbortController()
    const outputRootIsDirectory = Boolean(resolvedOutput != null && outstat?.isDirectory())

    function reserveWatchJobToken(outputPath: string | null): number | null {
      if (!watchOption || outputPath == null) {
        return null
      }

      const token = ++nextWatchJobToken
      latestWatchJobTokenByOutputPath.set(outputPath, token)
      return token
    }

    function isSupersededWatchJob(outputPath: string | null, token: number | null): boolean {
      if (!watchOption || outputPath == null || token == null) {
        return false
      }

      return latestWatchJobTokenByOutputPath.get(outputPath) !== token
    }

    function createAssemblyOptions({
      files,
      uploads,
    }: {
      files?: Record<string, string>
      uploads?: Record<string, Readable>
    } = {}): CreateAssemblyOptions {
      const createOptions: CreateAssemblyOptions = {
        params,
        signal: abortController.signal,
      }
      if (files != null && Object.keys(files).length > 0) {
        createOptions.files = files
      }
      if (uploads != null && Object.keys(uploads).length > 0) {
        createOptions.uploads = uploads
      }
      return createOptions
    }

    async function awaitCompletedAssembly(createOptions: CreateAssemblyOptions): Promise<{
      assembly: Awaited<ReturnType<typeof client.awaitAssemblyCompletion>>
      assemblyId: string
    }> {
      let assemblyReference: string | undefined
      function reportCreatedAssembly(rawAssembly: AssemblyStatus): void {
        const assembly = assemblySummarySchema.parse(rawAssembly)
        if (assemblyReference || !assembly.assembly_id) return
        assemblyReference = formatAssemblyReference({
          assemblyId: assembly.assembly_id,
          assemblyUrl: assembly.assembly_ssl_url ?? assembly.assembly_url ?? null,
        })
        outputctl.notice(assemblyReference)
      }

      const creation = client.createAssembly({
        ...createOptions,
        onAssemblyCreated: reportCreatedAssembly,
      })
      const [creationError, result] = await tryCatch(creation)
      if (creationError) {
        if (!assemblyReference && creationError instanceof RequestError && creation.assemblyId) {
          const requestUrl = creationError.options.url
          assemblyReference = formatAssemblyReference({
            assemblyId: creation.assemblyId,
            assemblyUrl:
              requestUrl instanceof URL ? `${requestUrl.origin}${requestUrl.pathname}` : null,
          })
        }
        if (!assemblyReference) throw creationError
        throw new Error(`${formatAPIError(creationError)} (${assemblyReference})`, {
          cause: creationError,
        })
      }
      reportCreatedAssembly(result)
      const createdSummary = assemblySummarySchema.parse(result)
      const assemblyId = createdSummary.assembly_id
      if (!assemblyId || !assemblyReference) throw new Error('No assembly_id in result')

      let assembly: Awaited<ReturnType<typeof client.awaitAssemblyCompletion>>
      try {
        assembly = await client.awaitAssemblyCompletion(assemblyId, {
          signal: abortController.signal,
          onPoll: () => true,
          onAssemblyProgress: (status) => {
            const summary = assemblySummarySchema.parse(status)
            outputctl.debug(`Assembly status: ${summary.ok ?? 'unknown'}`)
          },
        })
      } catch (err) {
        const error = ensureError(err)
        const message =
          error instanceof RequestError
            ? formatAPIError(error)
            : formatAPIError(error, error.message)
        throw new Error(`${message} (${assemblyReference})`, { cause: error })
      }

      const summary = assemblySummarySchema.parse(assembly)
      summary.assembly_id = assemblyId
      summary.assembly_url ??= createdSummary.assembly_url
      summary.assembly_ssl_url ??= createdSummary.assembly_ssl_url
      const ignoredErrors = summary.ignored_errors
      const ignoredErrorCount = Math.max(summary.ignored_error_count, ignoredErrors.length)
      summary.ignored_error_count = ignoredErrorCount
      // Preserve stdout file bytes. URL mode combines all summaries with its existing JSON object.
      if (resolvedOutput !== '-') {
        if (printUrls) assemblies.push(summary)
        else outputctl.print(undefined, summary)
      }
      if (ignoredErrorCount > 0) {
        const details = ignoredErrors
          .map((ignored) => {
            const code = typeof ignored.error === 'string' ? ignored.error : ignored.error?.code
            const message =
              ignored.message ||
              (typeof ignored.error === 'object' ? ignored.error.message : undefined)
            return [ignored.step, code, message].filter(Boolean).join(': ')
          })
          .filter(Boolean)
          .slice(0, 5)
        outputctl.warn(
          `${ignoredErrorCount} ignored error${ignoredErrorCount === 1 ? '' : 's'} (${assemblyReference})${details.length > 0 ? `: ${details.join('; ')}` : ''}`,
        )
      }

      // Retain the response so final formatting can show its reason after bounding a long message.
      if (assembly.error || (assembly.ok && assembly.ok !== 'ASSEMBLY_COMPLETED')) {
        const details =
          [summary.error ?? summary.ok, summary.message].filter(Boolean).join(': ') ||
          'Unknown Assembly error'
        const msg = `Assembly failed: ${details} (${assemblyReference})`
        throw new Error(msg, { cause: assembly })
      }

      return { assembly, assemblyId }
    }

    async function executeAssemblyLifecycle({
      createOptions,
      inPath,
      inputPaths,
      outputPlan,
      outputToken,
      singleAssemblyMode,
    }: {
      createOptions: CreateAssemblyOptions
      inPath: string | null
      inputPaths: string[]
      outputPlan: OutputPlan | null
      outputToken: number | null
      singleAssemblyMode?: boolean
    }): Promise<unknown> {
      outputctl.debug(`PROCESSING JOB ${inPath ?? 'null'} ${outputPlan?.path ?? 'null'}`)

      const { assembly, assemblyId } = await awaitCompletedAssembly(createOptions)
      if (!assembly.results) throw new Error('No results in assembly')
      const normalizedResults = normalizeAssemblyResults(assembly.results)

      if (isSupersededWatchJob(outputPlan?.path ?? null, outputToken)) {
        outputctl.debug(
          `SKIPPED SUPERSEDED WATCH RESULT ${inPath ?? 'null'} ${outputPlan?.path ?? 'null'}`,
        )
        return assembly
      }

      if (
        !singleAssemblyMode &&
        !watchOption &&
        (await shouldSkipStaleOutput({
          inputPaths,
          outputPath: outputPlan?.path ?? null,
          outputPlanMtime: outputPlan?.mtime ?? new Date(0),
          outputRootIsDirectory,
          reprocessStale,
        }))
      ) {
        outputctl.debug(`SKIPPED STALE RESULT ${inPath ?? 'null'} ${outputPlan?.path ?? 'null'}`)
        return assembly
      }

      resultUrls.push(...collectNormalizedResultUrlRows({ assemblyId, normalizedResults }))

      await materializeAssemblyResults({
        abortSignal: abortController.signal,
        hasDirectoryInput: singleAssemblyMode ? false : hasDirectoryInput,
        inPath,
        isCurrent: () => !isSupersededWatchJob(outputPlan?.path ?? null, outputToken),
        inputs: singleAssemblyMode ? inputPaths : inputs,
        normalizedResults,
        outputMode,
        outputPath: outputPlan?.path ?? null,
        outputRoot: resolvedOutput ?? null,
        outputRootIsDirectory,
        outputctl,
        // Only watch updates reuse destinations; independent Assemblies retain every result.
        owner: JSON.stringify([
          inPath,
          singleAssemblyMode ? inputPaths : [],
          watchOption ? null : assemblyId,
        ]),
        reservedPaths: reservedResultPaths,
        singleAssembly: singleAssemblyMode,
      })

      // Only the current watch job may delete its input; a failed newer job must retain it.
      if (isSupersededWatchJob(outputPlan?.path ?? null, outputToken)) return assembly
      outputctl.debug(`COMPLETED ${inPath ?? 'null'} ${outputPlan?.path ?? 'null'}`)

      if (del) {
        for (const inputPath of inputPaths) {
          if (inputPath === stdinWithPath.path) {
            continue
          }
          await fsp.unlink(inputPath)
        }
      }
      return assembly
    }

    // Helper to process a single assembly job
    async function processAssemblyJob(
      inPath: string | null,
      outputPlan: OutputPlan | null,
      outputToken: number | null,
    ): Promise<unknown> {
      const files =
        inPath != null && inPath !== stdinWithPath.path
          ? {
              in: inPath,
            }
          : undefined
      const uploads =
        inPath === stdinWithPath.path
          ? {
              in: process.stdin,
            }
          : undefined

      return await executeAssemblyLifecycle({
        createOptions: createAssemblyOptions({ files, uploads }),
        inPath,
        inputPaths: inPath == null ? [] : [inPath],
        outputPlan,
        outputToken,
      })
    }

    function handleEmitterError(err: Error): void {
      abortController.abort()
      queue.clear()
      outputctl.error(formatAPIError(err))
      reject(err)
    }

    function runSingleAssemblyEmitter(): void {
      const collectedPaths: string[] = []
      let inputlessOutputPlan: OutputPlan | null = null

      emitter.on('job', (job: Job) => {
        if (job.inputPath != null) {
          const inPath = job.inputPath
          outputctl.debug(`COLLECTING JOB ${inPath}`)
          collectedPaths.push(inPath)
          return
        }

        inputlessOutputPlan = job.out ?? null
      })

      emitter.on('end', async () => {
        if (
          await shouldSkipStaleOutput({
            inputPaths: collectedPaths,
            outputPath: resolvedOutput ?? null,
            outputPlanMtime: new Date(0),
            outputRootIsDirectory,
            reprocessStale,
            singleInputReference: 'input',
          })
        ) {
          outputctl.debug(`SKIPPED STALE SINGLE ASSEMBLY ${resolvedOutput ?? 'null'}`)
          resolve({ assemblies, resultUrls, results: [], hasFailures: false })
          return
        }

        // Preserve original basenames/extensions for filesystem uploads so the backend
        // can infer types like Markdown correctly.
        const files: Record<string, string> = {}
        const uploads: Record<string, Readable> = {}
        const inputPaths: string[] = []
        for (const inPath of collectedPaths) {
          const basename = path.basename(inPath)
          const collection = inPath === stdinWithPath.path ? uploads : files
          const key = await ensureUniqueCounterValue({
            initialValue: basename,
            isTaken: (candidate) => candidate in collection,
            nextValue: (counter) =>
              `${path.parse(basename).name}_${counter}${path.parse(basename).ext}`,
            reserve: () => {},
            scope: collection,
          })
          if (inPath === stdinWithPath.path) {
            uploads[key] = process.stdin
          } else {
            files[key] = inPath
          }
          inputPaths.push(inPath)
        }

        outputctl.debug(
          `Creating single assembly with ${Object.keys(files).length + Object.keys(uploads).length} files`,
        )

        try {
          const assembly = await queue.add(async () => {
            return await executeAssemblyLifecycle({
              createOptions: createAssemblyOptions({ files, uploads }),
              inPath: null,
              inputPaths,
              outputPlan:
                inputlessOutputPlan ??
                (resolvedOutput == null ? null : createOutputPlan(resolvedOutput, new Date(0))),
              outputToken: null,
              singleAssemblyMode: true,
            })
          })
          results.push(assembly)
        } catch (err) {
          hasFailures = true
          outputctl.error(formatAPIError(err))
        }

        resolve({ assemblies, resultUrls, results, hasFailures })
      })
    }

    function runPerFileEmitter(): void {
      emitter.on('job', (job: Job) => {
        const inPath = job.inputPath
        const outputPlan = job.out
        const outputToken = reserveWatchJobToken(outputPlan?.path ?? null)
        outputctl.debug(`GOT JOB ${inPath ?? 'null'} ${outputPlan?.path ?? 'null'}`)
        queue
          .add(async () => {
            const result = await processAssemblyJob(inPath, outputPlan, outputToken)
            if (result !== undefined) {
              results.push(result)
            }
          })
          .catch((err: unknown) => {
            hasFailures = true
            outputctl.error(formatAPIError(err))
          })
      })

      emitter.on('end', async () => {
        await queue.onIdle()
        resolve({ assemblies, resultUrls, results, hasFailures })
      })
    }

    emitter.on('error', handleEmitterError)

    if (singleAssembly) {
      runSingleAssemblyEmitter()
    } else {
      runPerFileEmitter()
    }
  })
}

// --- Command classes ---
export class AssemblyInstructionsCompileCommand extends AuthenticatedCommand {
  static override paths = [
    ['assembly-instructions', 'compile'],
    ['assembly-instruction', 'compile'],
    ['instructions', 'compile'],
  ]

  static override usage = Command.Usage({
    category: 'Assembly Instructions',
    description: 'Compile a prompt into Assembly Instructions',
    details: `
      Compile a natural-language prompt into validated Transloadit Assembly Instructions JSON.
    `,
    examples: [
      [
        'Compile instructions',
        'transloadit assembly-instructions compile "resize uploaded images to 400px wide"',
      ],
    ],
  })

  prompt = Option.String({ required: true })

  model = Option.String('--model', {
    description: 'AI model to use for instruction compilation',
  })

  mcpServerUrl = Option.String('--mcp-server', {
    description: 'MCP server URL used for Robot docs and instruction linting',
  })

  maxAttempts = Option.String('--max-attempts', {
    description: 'Maximum validation attempts',
    validator: t.applyCascade(t.isNumber(), [t.isAtLeast(1)]),
  })

  timeout = Option.String('--timeout', {
    description: 'Compiler Assembly timeout in milliseconds',
    validator: t.applyCascade(t.isNumber(), [t.isAtLeast(1)]),
  })

  protected async run(): Promise<number | undefined> {
    return await compileAssemblyInstructions(this.output, this.client, {
      maxAttempts: toPositiveInteger(
        this.maxAttempts == null ? undefined : Number(this.maxAttempts),
        '--max-attempts',
      ),
      mcpServerUrl: this.mcpServerUrl,
      model: this.model,
      prompt: this.prompt,
      timeout: toPositiveInteger(
        this.timeout == null ? undefined : Number(this.timeout),
        '--timeout',
      ),
    })
  }
}

export class AssembliesCreateCommand extends AuthenticatedCommand {
  static override paths = [
    ['assemblies', 'create'],
    ['assembly', 'create'],
    ['a', 'create'],
    ['a', 'c'],
  ]

  static override usage = Command.Usage({
    category: 'Assemblies',
    description: 'Create assemblies to process media',
    details: `
      Create assemblies to process media files using Transloadit.
      You must specify either --steps or --template.
      Without uploads, directory outputs are saved as <output>/<step>/<result name>.
      Stdin is read with --input -, or implicitly with --steps when piped or redirected from a file.
    `,
    examples: [
      [
        'Process a file with steps',
        'transloadit assemblies create --steps steps.json -i input.jpg -o output.jpg',
      ],
      [
        'Process with a template',
        'transloadit assemblies create --template TEMPLATE_ID -i input.jpg -o output/',
      ],
      [
        'Download results from import-only or prompt-only steps',
        'transloadit assemblies create --steps steps.json -o output/',
      ],
      [
        'Watch for changes',
        'transloadit assemblies create --steps steps.json -i input/ -o output/ --watch',
      ],
    ],
  })

  steps = Option.String('--steps,-s', {
    description: 'Specify assembly instructions with a JSON file',
  })

  template = Option.String('--template,-t', {
    description: 'Specify a template to use for these assemblies',
  })

  inputs = inputPathsOption()

  outputPath = Option.String('--output,-o', {
    description:
      'Specify an output file or directory; a trailing / or \\ creates a directory recursively',
  })

  fields = Option.Array('--field,-f', {
    description: 'Set a template field (KEY=VAL)',
  })

  watch = watchOption()

  recursive = recursiveOption()

  deleteAfterProcessing = deleteAfterProcessingOption()

  reprocessStale = reprocessStaleOption()

  singleAssembly = singleAssemblyOption()

  concurrency = concurrencyOption()

  urlDownloadTimeoutMs = Option.String('--url-download-timeout', {
    description: 'Maximum time per URL input download in milliseconds (default: 300000)',
  })

  printUrls = printUrlsOption()

  protected async run(): Promise<number | undefined> {
    if (!this.steps && !this.template) {
      this.output.error('assemblies create requires exactly one of either --steps or --template')
      return 1
    }
    if (this.steps && this.template) {
      this.output.error('assemblies create requires exactly one of either --steps or --template')
      return 1
    }

    const inputList = this.inputs ?? []

    // Templates keep requiring explicit stdin; steps also accept pipes and redirected files.
    if (this.steps && inputList.length === 0 && hasPipedStdin()) {
      inputList.push('-')
    }

    const fieldsMap = parseTemplateFieldAssignments(this.output, this.fields)
    if (this.fields != null && fieldsMap == null) {
      return 1
    }

    const sharedValidationError = validateSharedFileProcessingOptions({
      explicitInputCount: this.inputs?.length ?? 0,
      singleAssembly: this.singleAssembly,
      watch: this.watch,
      watchRequiresInputsMessage: 'assemblies create --watch requires at least one input',
    })
    if (sharedValidationError != null) {
      this.output.error(sharedValidationError)
      return 1
    }

    const { assemblies, hasFailures, resultUrls } = await create(this.output, this.client, {
      steps: this.steps,
      template: this.template,
      fields: fieldsMap ?? {},
      watch: this.watch,
      recursive: this.recursive,
      inputs: inputList,
      output: this.outputPath ?? null,
      del: this.deleteAfterProcessing,
      reprocessStale: this.reprocessStale,
      singleAssembly: this.singleAssembly,
      concurrency: this.concurrency == null ? undefined : Number(this.concurrency),
      printUrls: this.printUrls,
      urlDownloadTimeoutMs:
        this.urlDownloadTimeoutMs == null ? undefined : Number(this.urlDownloadTimeoutMs),
    })
    if (this.printUrls) {
      printResultUrls(this.output, resultUrls, assemblies)
    }
    return hasFailures ? 1 : undefined
  }
}

export class RunCommand extends AuthenticatedCommand {
  static override paths = [['run']]

  static override usage = Command.Usage({
    category: 'Assemblies',
    description: 'Compile Assembly Instructions and run them as an Assembly',
    details: `
      Compile a natural-language prompt into Assembly Instructions, then run those instructions directly.
    `,
    examples: [
      [
        'Compile and run',
        'transloadit run "resize uploaded images to 400px wide" -i input.jpg -o output.jpg',
      ],
      [
        'Print result URLs',
        'transloadit run "extract a waveform image from this audio" -i input.mp3 --print-urls',
      ],
    ],
  })

  prompt = Option.String({ required: true })

  model = Option.String('--model', {
    description: 'AI model to use for instruction compilation',
  })

  mcpServerUrl = Option.String('--mcp-server', {
    description: 'MCP server URL used for Robot docs and instruction linting',
  })

  maxAttempts = Option.String('--max-attempts', {
    description: 'Maximum validation attempts',
    validator: t.applyCascade(t.isNumber(), [t.isAtLeast(1)]),
  })

  timeout = Option.String('--timeout', {
    description: 'Compiler Assembly timeout in milliseconds',
    validator: t.applyCascade(t.isNumber(), [t.isAtLeast(1)]),
  })

  inputs = inputPathsOption()

  outputPath = Option.String('--output,-o', {
    description:
      'Specify an output file or directory; a trailing / or \\ creates a directory recursively',
  })

  fields = Option.Array('--field,-f', {
    description: 'Set an Assembly field (KEY=VAL)',
  })

  watch = watchOption()

  recursive = recursiveOption()

  deleteAfterProcessing = deleteAfterProcessingOption()

  reprocessStale = reprocessStaleOption()

  singleAssembly = singleAssemblyOption()

  concurrency = concurrencyOption()

  urlDownloadTimeoutMs = Option.String('--url-download-timeout', {
    description: 'Maximum time per URL input download in milliseconds (default: 300000)',
  })

  printUrls = printUrlsOption()

  protected async run(): Promise<number | undefined> {
    const inputList = this.inputs ?? []

    if (inputList.length === 0 && hasPipedStdin()) {
      inputList.push('-')
    }

    const fieldsMap = parseTemplateFieldAssignments(this.output, this.fields)
    if (this.fields != null && fieldsMap == null) {
      return 1
    }

    const sharedValidationError = validateSharedFileProcessingOptions({
      explicitInputCount: this.inputs?.length ?? 0,
      singleAssembly: this.singleAssembly,
      watch: this.watch,
      watchRequiresInputsMessage: 'run --watch requires at least one input',
    })
    if (sharedValidationError != null) {
      this.output.error(sharedValidationError)
      return 1
    }

    let compiled: Awaited<ReturnType<Transloadit['compileAssemblyInstructionsFromPrompt']>>
    try {
      compiled = await this.client.compileAssemblyInstructionsFromPrompt(
        createCompileOptions({
          maxAttempts: toPositiveInteger(
            this.maxAttempts == null ? undefined : Number(this.maxAttempts),
            '--max-attempts',
          ),
          mcpServerUrl: this.mcpServerUrl,
          model: this.model,
          prompt: this.prompt,
          timeout: toPositiveInteger(
            this.timeout == null ? undefined : Number(this.timeout),
            '--timeout',
          ),
        }),
      )
    } catch (error) {
      this.output.error(formatAPIError(error))
      return 1
    }

    const { assemblies, hasFailures, resultUrls } = await create(this.output, this.client, {
      stepsData: parseStepsInputJson(JSON.stringify(compiled.instructions.steps), this.output),
      fields: fieldsMap ?? {},
      watch: this.watch,
      recursive: this.recursive,
      inputs: inputList,
      output: this.outputPath ?? null,
      del: this.deleteAfterProcessing,
      reprocessStale: this.reprocessStale,
      singleAssembly: this.singleAssembly,
      concurrency: this.concurrency == null ? undefined : Number(this.concurrency),
      printUrls: this.printUrls,
      urlDownloadTimeoutMs:
        this.urlDownloadTimeoutMs == null ? undefined : Number(this.urlDownloadTimeoutMs),
    })
    if (this.printUrls) {
      printResultUrls(this.output, resultUrls, assemblies)
    }
    return hasFailures ? 1 : undefined
  }
}

export class AssembliesListCommand extends AuthenticatedCommand {
  static override paths = [
    ['assemblies', 'list'],
    ['assembly', 'list'],
    ['a', 'list'],
    ['a', 'l'],
  ]

  static override usage = Command.Usage({
    category: 'Assemblies',
    description: 'List assemblies matching given criteria',
    examples: [
      ['List recent assemblies', 'transloadit assemblies list'],
      ['List assemblies after a date', 'transloadit assemblies list --after 2024-01-01'],
    ],
  })

  before = Option.String('--before,-b', {
    description: 'Return only assemblies created before specified date',
  })

  after = Option.String('--after,-a', {
    description: 'Return only assemblies created after specified date',
  })

  keywords = Option.String('--keywords', {
    description: 'Comma-separated list of keywords to match assemblies',
  })

  fields = Option.String('--fields', {
    description: 'Comma-separated list of fields to return for each assembly',
  })

  protected async run(): Promise<number | undefined> {
    const keywordList = this.keywords ? this.keywords.split(',') : undefined
    const fieldList = this.fields ? this.fields.split(',') : undefined

    await list(this.output, this.client, {
      before: this.before,
      after: this.after,
      keywords: keywordList,
      fields: fieldList,
    })
    return undefined
  }
}

export class AssembliesGetCommand extends AuthenticatedCommand {
  static override paths = [
    ['assemblies', 'get'],
    ['assembly', 'get'],
    ['a', 'get'],
    ['a', 'g'],
  ]

  static override usage = Command.Usage({
    category: 'Assemblies',
    description: 'Fetch assembly statuses',
    examples: [['Get assembly status', 'transloadit assemblies get ASSEMBLY_ID']],
  })

  assemblyIds = Option.Rest({ required: 1 })

  protected async run(): Promise<number | undefined> {
    await get(this.output, this.client, {
      assemblies: this.assemblyIds,
    })
    return undefined
  }
}

export class AssembliesDeleteCommand extends AuthenticatedCommand {
  static override paths = [
    ['assemblies', 'delete'],
    ['assembly', 'delete'],
    ['a', 'delete'],
    ['a', 'd'],
    ['assemblies', 'cancel'],
    ['assembly', 'cancel'],
  ]

  static override usage = Command.Usage({
    category: 'Assemblies',
    description: 'Cancel assemblies',
    examples: [['Cancel an assembly', 'transloadit assemblies delete ASSEMBLY_ID']],
  })

  assemblyIds = Option.Rest({ required: 1 })

  protected async run(): Promise<number | undefined> {
    await deleteAssemblies(this.output, this.client, {
      assemblies: this.assemblyIds,
    })
    return undefined
  }
}

export class AssembliesReplayCommand extends AuthenticatedCommand {
  static override paths = [
    ['assemblies', 'replay'],
    ['assembly', 'replay'],
    ['a', 'replay'],
    ['a', 'r'],
  ]

  static override usage = Command.Usage({
    category: 'Assemblies',
    description: 'Replay assemblies',
    details: `
      Replay one or more assemblies. By default, replays use the original assembly instructions.
      Use --steps to override the instructions, or --reparse-template to use the latest template version.
    `,
    examples: [
      ['Replay an assembly with original steps', 'transloadit assemblies replay ASSEMBLY_ID'],
      [
        'Replay with different steps',
        'transloadit assemblies replay --steps new-steps.json ASSEMBLY_ID',
      ],
      [
        'Replay with updated template',
        'transloadit assemblies replay --reparse-template ASSEMBLY_ID',
      ],
    ],
  })

  fields = Option.Array('--field,-f', {
    description: 'Set a template field (KEY=VAL)',
  })

  steps = Option.String('--steps,-s', {
    description: 'Optional JSON file to override assembly instructions',
  })

  notifyUrl = Option.String('--notify-url', {
    description: 'Specify a new URL for assembly notifications',
  })

  reparseTemplate = Option.Boolean('--reparse-template', false, {
    description: 'Use the most up-to-date version of the template',
  })

  assemblyIds = Option.Rest({ required: 1 })

  protected async run(): Promise<number | undefined> {
    const fieldsMap = parseTemplateFieldAssignments(this.output, this.fields)
    if (this.fields != null && fieldsMap == null) {
      return 1
    }

    await replay(this.output, this.client, {
      fields: fieldsMap ?? {},
      reparse: this.reparseTemplate,
      steps: this.steps,
      notify_url: this.notifyUrl,
      assemblies: this.assemblyIds,
    })
    return undefined
  }
}

export class AssembliesLintCommand extends UnauthenticatedCommand {
  static override paths = [
    ['assemblies', 'lint'],
    ['assembly', 'lint'],
    ['a', 'lint'],
  ]

  static override usage = Command.Usage({
    category: 'Assemblies',
    description: 'Lint Assembly Instructions',
    details: `
      Lint Assembly Instructions locally using Transloadit's linter.
      Provide instructions via --steps or stdin (steps-only JSON is accepted).
      Optionally pass --template to
      merge template content with steps before linting (same merge behavior as the API).
    `,
    examples: lintingExamples,
  })

  steps = Option.String('--steps,-s', {
    description: 'JSON file with Assembly Instructions (use "-" for stdin)',
  })

  template = Option.String('--template,-t', {
    description:
      'Template ID to merge before linting. If the template forbids step overrides, linting will fail when steps are provided.',
  })

  fatal = Option.String('--fatal', {
    description: 'Treat issues at this level as fatal (error or warning)',
    validator: t.isEnum(['error', 'warning']),
  })

  fix = Option.Boolean('--fix', false, {
    description:
      'Apply auto-fixes. For files, overwrites in place. For stdin, writes fixed JSON to stdout.',
  })

  protected async run(): Promise<number | undefined> {
    let client: Transloadit | null = null
    if (this.template) {
      if (!this.setupClient()) return 1
      client = this.client
    }

    return await lint(this.output, client, {
      steps: this.steps,
      template: this.template,
      fatal: this.fatal as LintFatalLevel | undefined,
      fix: this.fix,
      json: this.json,
    })
  }
}
