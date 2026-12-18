import type { CliKeySecretCredentials } from './helpers.ts'

import { randomUUID } from 'node:crypto'
import { lstat, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { basename, dirname } from 'node:path'

import { parse } from 'dotenv'
import { z } from 'zod'

import { cliSignatureAlgorithmSchema } from './helpers.ts'
import { quoteCredential } from './secretInput.ts'
import { isErrnoException } from './types.ts'

const credentialSchema = z
  .string()
  .trim()
  .min(1)
  .max(4096)
  .regex(/^[^\r\n\0]+$/)

const credentialsSchema = z.object({
  TRANSLOADIT_SIGNATURE_ALGORITHM: cliSignatureAlgorithmSchema.optional(),
  TRANSLOADIT_KEY: credentialSchema,
  TRANSLOADIT_SECRET: credentialSchema,
  TRANSLOADIT_WORKSPACE: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/)
    .optional(),
})

/** Validated CLI credentials payload persisted to a private credentials file. */
export interface PersistableCliCredentials extends CliKeySecretCredentials {
  workspace?: string
  authKeyId?: string
  description?: string
}

/** Options for atomically persisting CLI credentials without touching app env files. */
export interface SaveCliCredentialsOptions {
  file: string
  credentials: PersistableCliCredentials
  loginMethod: 'stdin' | 'device'
  endpointOrigin?: string
  replace: boolean
}

/** Builds a safe summary of an existing credentials file without exposing secrets. */
export async function existingLoginMessage(file: string): Promise<string> {
  const metadata = await lstat(file)
    .then(async (info) => {
      if (!info.isFile()) return 'Saved login metadata unavailable (not a regular file).'
      const fields = parse(await readFile(file, 'utf8'))
      // Only identity fields are displayed; JSON quoting keeps saved terminal controls inert.
      return [
        `Workspace: ${fields.TRANSLOADIT_WORKSPACE ? JSON.stringify(fields.TRANSLOADIT_WORKSPACE) : 'not recorded'}`,
        `Description: ${fields.TRANSLOADIT_AUTH_KEY_DESCRIPTION ? JSON.stringify(fields.TRANSLOADIT_AUTH_KEY_DESCRIPTION) : 'not recorded'}`,
        `File modified: ${info.mtime.toISOString()}`,
      ].join('\n')
    })
    .catch(() => 'Saved login metadata unavailable (could not read the file).')
  return [
    `Credentials already exist at ${JSON.stringify(file)}. The saved file was preserved.`,
    metadata,
    'For a separate login, set TRANSLOADIT_CREDENTIALS_FILE to another file path and run transloadit auth login again.',
    'Use --replace only if you intend to overwrite this saved login.',
  ].join('\n')
}

/** Ensures login endpoints use HTTPS (or loopback HTTP for local testing) without path or query. */
export function validateLoginEndpoint(endpointInput?: string): string {
  const endpoint = new URL(endpointInput ?? 'https://api2.transloadit.com')
  if (
    (endpoint.protocol !== 'https:' &&
      !(
        endpoint.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '[::1]'].includes(endpoint.hostname)
      )) ||
    endpoint.username ||
    endpoint.password ||
    endpoint.search ||
    endpoint.hash ||
    endpoint.pathname !== '/'
  ) {
    throw new Error('Login endpoint must be an HTTPS API origin (HTTP is allowed only on loopback)')
  }
  return endpoint.origin
}

/** Parses dotenv-formatted credentials from stdin for non-interactive CLI login. */
export function parseDotenvCredentials(raw: string): PersistableCliCredentials {
  const input = credentialsSchema.safeParse(parse(raw))
  if (!input.success) {
    throw new Error(
      'Provide a valid TRANSLOADIT_KEY and TRANSLOADIT_SECRET pair; nothing was saved',
    )
  }
  return {
    authKey: input.data.TRANSLOADIT_KEY,
    authSecret: input.data.TRANSLOADIT_SECRET,
    workspace: input.data.TRANSLOADIT_WORKSPACE,
    ...(input.data.TRANSLOADIT_SIGNATURE_ALGORITHM === undefined
      ? {}
      : { signatureAlgorithm: input.data.TRANSLOADIT_SIGNATURE_ALGORITHM }),
  }
}

/** Rejects app `.env*` files, symlinks/directories, and unintended overwrites before auth starts. */
export async function assertWritableCredentialsDestination(
  file: string,
  replace: boolean,
): Promise<void> {
  if (/^\.env(?:\.|$)/i.test(basename(file))) {
    throw new Error('Credentials destination must not be an app env file')
  }
  const info = await lstat(file).catch((error: unknown) => {
    if (isErrnoException(error) && error.code === 'ENOENT') return undefined
    throw error
  })
  if (info !== undefined) {
    if (!info.isFile()) {
      throw new Error(
        'Credentials must be a regular file; symlinks and directories are not replaced',
      )
    }
    if (!replace) throw new Error(await existingLoginMessage(file))
  }
}

/** Writes CLI credentials with owner-only `0o600` permissions, using atomic rename on replace. */
export async function saveCliCredentials(options: SaveCliCredentialsOptions): Promise<void> {
  const { file, credentials, loginMethod, endpointOrigin, replace } = options
  const temporary = `${file}.${randomUUID()}.tmp`
  let ownsTemporary = false
  try {
    const fields = {
      TRANSLOADIT_KEY: credentials.authKey,
      TRANSLOADIT_SECRET: credentials.authSecret,
      TRANSLOADIT_WORKSPACE: credentials.workspace,
      TRANSLOADIT_WORKSPACE_VERIFIED: loginMethod === 'stdin' ? undefined : 'true',
      TRANSLOADIT_LOGIN_METHOD: loginMethod,
      TRANSLOADIT_SIGNATURE_ALGORITHM: credentials.signatureAlgorithm,
      TRANSLOADIT_ENDPOINT: endpointOrigin,
      TRANSLOADIT_AUTH_KEY_ID: credentials.authKeyId,
      TRANSLOADIT_AUTH_KEY_DESCRIPTION: credentials.description,
    }
    const data = `${Object.entries(fields)
      .flatMap(([name, value]) =>
        value === undefined ? [] : [`${name}=${quoteCredential(value)}`],
      )
      .join('\n')}\n`
    await mkdir(dirname(file), { recursive: true, mode: 0o700 })
    if (replace) {
      const info = await lstat(file).catch((error: unknown) => {
        if (isErrnoException(error) && error.code === 'ENOENT') return undefined
        throw error
      })
      if (info !== undefined && !info.isFile()) {
        throw new Error(
          'Credentials must be a regular file; symlinks and directories are not replaced',
        )
      }
      await writeFile(temporary, data, { flag: 'wx', mode: 0o600 })
      ownsTemporary = true
      await rename(temporary, file)
      ownsTemporary = false
    } else {
      await writeFile(file, data, { flag: 'wx', mode: 0o600 })
    }
  } finally {
    if (ownsTemporary) await rm(temporary, { force: true })
  }
}
