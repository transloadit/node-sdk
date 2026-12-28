import type { PersistableCliCredentials } from '../loginHelpers.ts'

import { lstat, readFile, rm } from 'node:fs/promises'
import { basename } from 'node:path'

import { Command, Option } from 'clipanion'
import { parse } from 'dotenv'

import { tryCatch } from '../../alphalib/tryCatch.ts'
import { Transloadit } from '../../Transloadit.ts'
import { cliClientName } from '../clientName.ts'
import { deviceLogin } from '../deviceLogin.ts'
import {
  formatAPIError,
  getConfiguredCredentialsFilePath,
  parseCliLoginSnapshot,
  readCliInput,
  resolveCliConfig,
} from '../helpers.ts'
import {
  assertWritableCredentialsDestination,
  existingLoginMessage,
  parseDotenvCredentials,
  saveCliCredentials,
  validateLoginEndpoint,
} from '../loginHelpers.ts'
import { isErrnoException } from '../types.ts'
import { UnauthenticatedCommand } from './BaseCommand.ts'

/** Saves CLI-only credentials without passing secrets through command-line arguments. */
export class AuthLoginCommand extends UnauthenticatedCommand {
  static override paths = [['auth', 'login']]
  static override usage = Command.Usage({
    category: 'Authentication',
    description: 'Log in through the browser and save your workspace Auth Key privately',
    details:
      'Opens a one-time browser approval; --no-browser prints the URL without opening it. --stdin accepts existing credentials and verifies a signed Template read. Honors a shell TRANSLOADIT_CREDENTIALS_FILE override, never one from project .env, and refuses app env files. Existing credentials require --replace. Uses production unless --endpoint is explicitly supplied.',
  })

  stdin = Option.Boolean('--stdin', false, {
    description:
      'Read TRANSLOADIT_KEY, TRANSLOADIT_SECRET and optional TRANSLOADIT_WORKSPACE in dotenv format; combined Smart CDN keys also need TRANSLOADIT_SIGNATURE_ALGORITHM=sha256',
  })
  noBrowser = Option.Boolean('--no-browser', false, {
    description: 'Print the device approval URL without launching a browser',
  })
  replace = Option.Boolean('--replace', false, {
    description: 'Explicitly replace an existing regular credentials file',
  })

  protected async run(): Promise<number | undefined> {
    const file = getConfiguredCredentialsFilePath('shell')
    let loginWorkspace: string | undefined
    try {
      await assertWritableCredentialsDestination(file, this.replace)
      // Never send newly pasted credentials to a project-controlled dotenv endpoint.
      const origin = validateLoginEndpoint(this.endpoint)
      let credentials: PersistableCliCredentials
      if (this.stdin) {
        credentials = parseDotenvCredentials((await readCliInput({ inputPath: '-' })).content ?? '')
        const client = new Transloadit({
          clientName: cliClientName,
          ...credentials,
          endpoint: origin,
          maxRetries: 0,
          timeout: 10_000,
        })
        await client.listTemplates({ pagesize: 1 }).catch((error: unknown) => {
          throw new Error(
            `Could not verify these credentials. Check the endpoint, key/secret and read scope at https://transloadit.com/c/${credentials.workspace ?? '<workspace>'}/template-credentials/. Combined Smart CDN keys need TRANSLOADIT_SIGNATURE_ALGORITHM=sha256 in the stdin input. Nothing was saved.`,
            { cause: error },
          )
        })
      } else credentials = await deviceLogin(origin, this.output, this.noBrowser)
      loginWorkspace = credentials.workspace
      await saveCliCredentials({
        file,
        credentials,
        loginMethod: this.stdin ? 'stdin' : 'device',
        endpointOrigin: this.endpoint === undefined ? undefined : origin,
        replace: this.replace,
      })
      // A signed read checks dam:write access and catalog readiness without publishing anything.
      // It does not prove that the worker's object store can accept a later upload.
      const storageClient = new Transloadit({
        clientName: cliClientName,
        ...credentials,
        endpoint: origin,
        maxRetries: 0,
        timeout: 10_000,
      })
      const [storagePolicyError] = await tryCatch(storageClient.listPublicStoragePrefixes())
      const storagePolicyAccess = storagePolicyError === null
      if (!storagePolicyAccess) {
        const workspace =
          credentials.workspace !== undefined &&
          /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(credentials.workspace)
            ? credentials.workspace
            : '<workspace>'
        this.output.warn(
          formatAPIError(
            storagePolicyError,
            `Login saved, but Storage policy access could not be verified. Before uploading, check Storage availability and the Auth Key dam:write scope at https://transloadit.com/c/${workspace}/template-credentials/. A temporary network failure can also prevent this check; retry with transloadit storage publications.`,
          ),
        )
      }
      const message =
        credentials.workspace === undefined
          ? `Verified one signed Template read and saved CLI credentials to ${file}. Application env files were not changed.`
          : `Logged in to workspace ${credentials.workspace}`
      this.output.print(
        `${message}${storagePolicyAccess ? '\nStorage policy access verified.' : ''}`,
        {
          saved: file,
          storagePolicyAccess,
          verified: true,
          ...(credentials.workspace === undefined ? {} : { workspace: credentials.workspace }),
        },
      )
      return undefined
    } catch (error) {
      this.output.error(
        isErrnoException(error) && error.code === 'EEXIST'
          ? [
              await existingLoginMessage(file),
              `This login’s ${this.stdin ? 'verified' : 'approved'} Auth Key was not saved.`,
              this.stdin
                ? 'No new Auth Key was created. The supplied key may still be used by other applications.'
                : `Review it in Console → Credentials: https://transloadit.com/c/${loginWorkspace ?? '<workspace>'}/template-credentials/; revoke it there if no longer needed.`,
              'Be careful: auth logout would use the saved login, not this unsaved one.',
            ].join('\n')
          : formatAPIError(error),
      )
      return 1
    }
  }
}

/** Shows the saved CLI login, never a signing key or secret. */
export class AuthStatusCommand extends UnauthenticatedCommand {
  static override paths = [['auth', 'status']]
  static override usage = Command.Usage({
    category: 'Authentication',
    description: 'Show the saved CLI workspace and key description',
  })
  effective = Option.Boolean('--effective', false, {
    description:
      'Check effective key-pair configuration, including environment overrides (offline)',
  })

  protected async run(): Promise<number | undefined> {
    if (this.effective) {
      const config = resolveCliConfig()
      // Match requireCliCredentials: a usable pair takes precedence over a broken fallback file.
      if (config.credentials == null && (config.loadError != null || config.auth != null)) {
        this.output.error(
          'The effective signing credentials are incomplete or invalid. Check your shell, project .env and saved credentials before logging in again.',
        )
        return 1
      }
      const configured = config.credentials != null
      // Login never overwrites an existing file implicitly, even if it has no usable key pair.
      if (!configured) {
        const saved = await lstat(getConfiguredCredentialsFilePath('shell')).catch(
          (error: unknown) => {
            if (isErrnoException(error) && error.code === 'ENOENT') return undefined
            throw error
          },
        )
        if (saved !== undefined) {
          this.output.error(
            'The saved credentials file has no usable key pair. It was preserved. Choose a separate TRANSLOADIT_CREDENTIALS_FILE for browser login, or use auth login --replace only if you intend to replace it.',
          )
          return 1
        }
      }
      const source = config.credentialsSource ?? null
      this.output.print(
        configured
          ? `Key pair configured from ${source}; remote access has not been checked.`
          : 'No key pair configured.',
        { configured, source },
      )
      return undefined
    }
    const config = resolveCliConfig('login')
    if (config.credentials === undefined) {
      this.output.error(config.loadError ?? 'Not logged in. Run transloadit auth login.')
      return 1
    }
    const workspace = config.credentialsWorkspace ?? 'not recorded'
    const description =
      config.credentialsDescription ?? 'Existing Auth Key (description not recorded)'
    this.output.print(
      `Saved login: ${workspace}\n${description}\nStorage commands report any shell or project credential override before use.`,
      { workspace, description },
    )
    return undefined
  }
}

/** Revokes browser-login keys; imported application keys need explicit revocation consent. */
export class AuthLogoutCommand extends UnauthenticatedCommand {
  static override paths = [['auth', 'logout']]
  static override usage = Command.Usage({
    category: 'Authentication',
    description: 'Remove saved credentials; browser-login keys are also revoked',
  })
  revoke = Option.Boolean('--revoke', {
    description: 'Also revoke an imported Auth Key; other applications using it will stop working',
  })
  protected async run(): Promise<number | undefined> {
    try {
      if (this.revoke === false)
        throw new Error(
          '--no-revoke is not supported. Nothing was changed; browser-login logout revokes its key.',
        )
      const file = getConfiguredCredentialsFilePath('shell')
      if (/^\.env(?:\.|$)/i.test(basename(file)))
        throw new Error('Logout never removes application env files')
      const info = await lstat(file)
      if (!info.isFile())
        throw new Error('Logout requires a regular credentials file, not a symlink or directory')
      const before = await readFile(file, 'utf8')
      // Imported and legacy keys may be shared with applications; never infer disposability.
      const revoke = this.revoke === true || parse(before).TRANSLOADIT_LOGIN_METHOD === 'device'
      if (revoke) {
        const config = parseCliLoginSnapshot(before)
        if (config.credentials === undefined) throw new Error(config.loadError ?? 'Not logged in')
        const endpoint = config.credentialsEndpoint ?? 'https://api2.transloadit.com'
        if (
          this.endpoint !== undefined &&
          new URL(this.endpoint).origin !== new URL(endpoint).origin
        )
          throw new Error('Logout must use the saved login endpoint; no credentials were sent')
        await new Transloadit({
          clientName: cliClientName,
          ...config.credentials,
          endpoint,
          maxRetries: 0,
          timeout: 10_000,
        })
          .revokeOwnAuthKey()
          .catch((cause: unknown) => {
            throw new Error(
              'The CLI key was not revoked. Check connectivity and Console key permissions, then retry; the credentials file was kept.',
              { cause },
            )
          })
      }
      if (!(await lstat(file)).isFile() || (await readFile(file, 'utf8')) !== before)
        throw new Error(
          `${revoke ? 'The key was revoked, but the' : 'The'} credentials file changed during logout and was preserved`,
        )
      await rm(file)
      this.output.print(
        revoke
          ? 'CLI key revoked and saved credentials removed.'
          : 'Saved credentials removed. Remote credentials were not revoked.',
        {
          revoked: revoke,
          removed: true,
        },
      )
      return undefined
    } catch (error) {
      this.output.error(
        isErrnoException(error) && error.code === 'ENOENT'
          ? 'Not logged in; no saved credentials file.'
          : formatAPIError(error),
      )
      return 1
    }
  }
}
