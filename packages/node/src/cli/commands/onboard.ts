import type { StoredAssetReceipt } from '../../storageAsset.ts'
import type { ResolvedCliConfig } from '../helpers.ts'
import type { PersistableCliCredentials } from '../loginHelpers.ts'
import type { IOutputCtl } from '../OutputCtl.ts'

import { randomUUID } from 'node:crypto'
import { constants } from 'node:fs'
import { lstat, mkdir, mkdtemp, open, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { validateStoragePathPrefix } from '@transloadit/utils'
import { originalBuiltinTemplateId } from '@transloadit/utils/builtinTemplates'
import { getSignedSmartCdnUrl } from '@transloadit/utils/node'
import { Command, Option } from 'clipanion'

import { tryCatch } from '../../alphalib/tryCatch.ts'
import {
  ONBOARDING_DEFAULTS,
  ONBOARDING_NEXTJS_QUICKSTART_SNIPPET,
  renderOnboardingQuickstartHash,
  renderOnboardingQuickstartMarkdown,
} from '../../onboarding.ts'
import { Transloadit } from '../../Transloadit.ts'
import { deviceLogin } from '../deviceLogin.ts'
import {
  formatAPIError,
  getConfiguredCredentialsFilePath,
  readCliInput,
  resolveCliConfig,
} from '../helpers.ts'
import {
  assertWritableCredentialsDestination,
  parseDotenvCredentials,
  saveCliCredentials,
  validateLoginEndpoint,
} from '../loginHelpers.ts'
import { resolveStorageWorkspace } from '../storageCatalog.ts'
import { assertStorageWorkspace, storageCatalogDelivery } from '../storageReceipts.ts'
import { isErrnoException } from '../types.ts'
import { UnauthenticatedCommand } from './BaseCommand.ts'

// Valid 1x1 transparent PNG used for the zero-config /transloadit/store verification probe.
const probePngBase64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

const defaultStorageRobot = ONBOARDING_DEFAULTS.storageRobot

type OnboardAuthMode = 'device' | 'device-no-browser' | 'env' | 'saved' | 'stdin'

interface VerifiedAssemblySummary {
  storageRobot: string
  workspace: string
  asset_id: string
  version_id: string
  path: string
  size: number
  md5hash: string
  smartCdnUrl: string
}

/** Single-step onboarding: authenticate (browser or headless), verify /transloadit/store, and run a probe Assembly. */
export class OnboardInitCommand extends UnauthenticatedCommand {
  static override paths = [['onboard', 'init']]
  static override usage = Command.Usage({
    category: 'Getting started',
    description:
      'Authenticate, verify zero-config /transloadit/store Storage, and run a first verified Assembly',
    details:
      'Supports both interactive browser device login and non-interactive CI/container onboarding (--headless, --stdin, or --no-browser). Uses Transloadit Storage (/transloadit/store) by default so no AWS/S3/IAM credentials are required.',
    examples: [
      ['Interactive browser login and verification', 'transloadit onboard init'],
      ['Headless CI onboarding with env credentials', 'transloadit onboard init --headless --json'],
      [
        'Headless CI onboarding via stdin credentials',
        'printf "TRANSLOADIT_KEY=...\\nTRANSLOADIT_SECRET=...\\n" | transloadit onboard init --headless --stdin --json',
      ],
      ['Device login without spawning a browser', 'transloadit onboard init --no-browser --json'],
    ],
  })

  headless = Option.Boolean('--headless', false, {
    description:
      'Non-interactive CI/container mode; uses env, saved login, or --stdin and never launches a browser',
  })

  stdin = Option.Boolean('--stdin', false, {
    description:
      'Read TRANSLOADIT_KEY, TRANSLOADIT_SECRET and optional TRANSLOADIT_WORKSPACE in dotenv format from stdin and save them',
  })

  noBrowser = Option.Boolean('--no-browser', false, {
    description: 'Print the device approval URL without launching a local browser process',
  })

  replace = Option.Boolean('--replace', false, {
    description: 'Explicitly replace an existing regular credentials file when saving new login',
  })

  verifyAssembly = Option.Boolean('--verify-assembly', true, {
    description:
      'Run a zero-config /transloadit/store verification Assembly; pass --no-verify-assembly to skip',
  })

  storagePrefix = Option.String('--storage-prefix', ONBOARDING_DEFAULTS.defaultStoragePrefix, {
    description: 'Destination directory prefix in Transloadit Storage for the verification probe',
  })

  workspace = Option.String('--workspace', {
    description: 'Explicit workspace slug when credentials do not carry one',
  })

  skills = Option.Boolean('--skills', false, {
    description:
      'Write an offline agent onboarding manifest (.agents/transloadit-onboarding.json) with /transloadit/store defaults',
  })

  skillsFile = Option.String('--skills-file', ONBOARDING_DEFAULTS.skillsManifestFile, {
    description: 'Destination path for the optional --skills manifest',
  })

  protected async run(): Promise<number | undefined> {
    const [error, result] = await tryCatch(this.#executeOnboard())
    if (error !== null) {
      this.output.error(formatAPIError(error))
      return 1
    }
    return result
  }

  async #executeOnboard(): Promise<number | undefined> {
    const prefix = this.#normalizePrefix(this.storagePrefix)
    const { authMode, credentials, origin, workspaceConfig, savedFile } = await this.#resolveAuth()

    const client = new Transloadit({
      ...credentials,
      endpoint: origin,
      maxRetries: 0,
      timeout: 30_000,
    })

    const [storagePolicyError] = await tryCatch(client.listPublicStoragePrefixes())
    const storagePolicyAccess = storagePolicyError === null
    if (!storagePolicyAccess) {
      this.output.warn(
        formatAPIError(
          storagePolicyError,
          'Authenticated, but Storage policy access could not be verified. Check Storage availability and the Auth Key dam:write scope.',
        ),
      )
    }

    let resolvedWorkspace: string | undefined
    if (this.verifyAssembly || this.workspace !== undefined) {
      resolvedWorkspace = await resolveStorageWorkspace(
        { endpoint: origin, workspace: this.workspace },
        workspaceConfig,
      )
    }

    let verifiedAssembly: VerifiedAssemblySummary | undefined
    if (this.verifyAssembly) {
      verifiedAssembly = await this.#runVerifiedAssembly(
        client,
        credentials,
        origin,
        prefix,
        resolvedWorkspace,
      )
    }

    const workspace = verifiedAssembly?.workspace ?? resolvedWorkspace ?? credentials.workspace
    const quickstartMarkdown = renderOnboardingQuickstartMarkdown()
    const quickstartHash = renderOnboardingQuickstartHash(quickstartMarkdown)
    let skillsManifestPath: string | undefined
    if (this.skills) {
      skillsManifestPath = await this.#writeSkillsManifest(
        origin,
        prefix,
        quickstartMarkdown,
        quickstartHash,
        workspace,
      )
    }

    const payload = {
      ok: true,
      authMode,
      endpoint: origin,
      defaultStorageRobot,
      storagePrefix: prefix,
      storagePolicyAccess,
      quickstartHash,
      ...(workspace === undefined ? {} : { workspace }),
      ...(savedFile === undefined ? {} : { savedCredentialsFile: savedFile }),
      ...(verifiedAssembly === undefined ? {} : { verifiedAssembly }),
      ...(skillsManifestPath === undefined ? {} : { skillsManifestPath }),
    }

    const lines = [
      `Onboarded via ${authMode} against ${origin}.`,
      `Default zero-config storage: ${defaultStorageRobot} (no AWS/S3/IAM setup required).`,
      storagePolicyAccess
        ? 'Storage policy access verified.'
        : 'Storage policy access could not be verified (warning emitted).',
      ...(verifiedAssembly === undefined
        ? ['Verification Assembly skipped (--no-verify-assembly).']
        : [
            `Verified Assembly stored ${JSON.stringify(verifiedAssembly.path)} (asset ${verifiedAssembly.asset_id}, version ${verifiedAssembly.version_id}).`,
            `Smart CDN preview URL generated for workspace ${verifiedAssembly.workspace}.`,
          ]),
      ...(skillsManifestPath === undefined
        ? []
        : [`Wrote offline agent onboarding manifest to ${skillsManifestPath}.`]),
      '',
      quickstartMarkdown,
    ]

    this.output.print(lines.join('\n'), payload)
    return undefined
  }

  #normalizePrefix(rawPrefix: string): string {
    const normalized = rawPrefix.endsWith('/') ? rawPrefix : `${rawPrefix}/`
    validateStoragePathPrefix(normalized, 0, 'storage prefix')
    if (normalized === '' || normalized === '/') {
      throw new Error('Provide a non-root relative Storage prefix such as onboard/')
    }
    return normalized
  }

  async #resolveAuth(): Promise<{
    authMode: OnboardAuthMode
    credentials: PersistableCliCredentials
    origin: string
    workspaceConfig: ResolvedCliConfig
    savedFile?: string
  }> {
    const credentialsFile = getConfiguredCredentialsFilePath('shell')

    if (this.stdin) {
      await assertWritableCredentialsDestination(credentialsFile, this.replace)
      const origin = validateLoginEndpoint(this.endpoint)
      const credentials = parseDotenvCredentials(
        (await readCliInput({ inputPath: '-' })).content ?? '',
      )
      await this.#verifyCredentials(credentials, origin)
      await saveCliCredentials({
        file: credentialsFile,
        credentials,
        loginMethod: 'stdin',
        endpointOrigin: this.endpoint === undefined ? undefined : origin,
        replace: this.replace,
      })
      return {
        authMode: 'stdin',
        credentials,
        origin,
        workspaceConfig: {
          auth: credentials,
          authSource: 'stdin',
          authWorkspace: credentials.workspace,
          authWorkspaceVerified: false,
          credentials,
          credentialsSource: 'stdin',
          credentialsEndpoint: origin,
          credentialsWorkspace: credentials.workspace,
          credentialsWorkspaceVerified: false,
          endpoint: origin,
        },
        savedFile: credentialsFile,
      }
    }

    const existing = resolveCliConfig()
    if (this.headless && existing.credentials == null) {
      const hint =
        'Headless onboarding requires TRANSLOADIT_KEY + TRANSLOADIT_SECRET in the environment, a saved login, or --stdin.'
      throw new Error(existing.loadError ? `${hint} (${existing.loadError})` : hint)
    }

    if (existing.credentials != null && (this.headless || !this.replace)) {
      const origin = validateLoginEndpoint(this.endpoint ?? existing.credentialsEndpoint)
      const credentials: PersistableCliCredentials = {
        ...existing.credentials,
        workspace: existing.credentialsWorkspace,
      }
      await this.#verifyCredentials(credentials, origin)
      return {
        authMode: existing.credentialsSource === 'saved login' ? 'saved' : 'env',
        credentials,
        origin,
        workspaceConfig: {
          auth: existing.credentials,
          authSource: existing.credentialsSource,
          authWorkspace: existing.credentialsWorkspace,
          authWorkspaceVerified: existing.credentialsWorkspaceVerified,
          credentials: existing.credentials,
          credentialsSource: existing.credentialsSource,
          credentialsEndpoint: existing.credentialsEndpoint,
          credentialsWorkspace: existing.credentialsWorkspace,
          credentialsWorkspaceVerified: existing.credentialsWorkspaceVerified,
          endpoint: existing.credentialsEndpoint,
        },
      }
    }

    await assertWritableCredentialsDestination(credentialsFile, this.replace)
    const origin = validateLoginEndpoint(this.endpoint)
    const deviceOutput: IOutputCtl = this.json
      ? {
          error: (msg) => this.output.error(msg),
          warn: (msg) => this.output.warn(msg),
          notice: (msg) => this.output.notice(msg),
          info: (msg) => this.output.info(msg),
          debug: (msg) => this.output.debug(msg),
          trace: (msg) => this.output.trace(msg),
          print: (simple, json) => {
            this.output.notice(typeof simple === 'string' ? simple : JSON.stringify(json))
          },
        }
      : this.output
    const deviceCredentials = await deviceLogin(origin, deviceOutput, this.noBrowser)
    await saveCliCredentials({
      file: credentialsFile,
      credentials: deviceCredentials,
      loginMethod: 'device',
      endpointOrigin: this.endpoint === undefined ? undefined : origin,
      replace: this.replace,
    })
    return {
      authMode: this.noBrowser ? 'device-no-browser' : 'device',
      credentials: deviceCredentials,
      origin,
      workspaceConfig: {
        auth: deviceCredentials,
        authSource: 'saved login',
        authWorkspace: deviceCredentials.workspace,
        authWorkspaceVerified: true,
        credentials: deviceCredentials,
        credentialsSource: 'saved login',
        credentialsEndpoint: origin,
        credentialsWorkspace: deviceCredentials.workspace,
        credentialsWorkspaceVerified: true,
        endpoint: origin,
      },
      savedFile: credentialsFile,
    }
  }

  async #verifyCredentials(credentials: PersistableCliCredentials, origin: string): Promise<void> {
    const verifier = new Transloadit({
      ...credentials,
      endpoint: origin,
      maxRetries: 0,
      timeout: 10_000,
    })
    await verifier.listTemplates({ pagesize: 1 }).catch((error: unknown) => {
      throw new Error(
        `Could not verify credentials against ${origin}. Check your key/secret and API endpoint.`,
        { cause: error },
      )
    })
  }

  async #runVerifiedAssembly(
    client: Transloadit,
    credentials: PersistableCliCredentials,
    origin: string,
    prefix: string,
    expectedWorkspace?: string,
  ): Promise<VerifiedAssemblySummary> {
    const tempDirectory = await mkdtemp(join(tmpdir(), 'transloadit-onboard-'))
    try {
      const probeBytes = Buffer.from(probePngBase64, 'base64')
      const probePath = join(tempDirectory, 'onboard-probe.png')
      await writeFile(probePath, probeBytes)

      const storagePath = `${prefix}probe-${Date.now()}-${randomUUID()}.png`
      const receipt: StoredAssetReceipt = await client.storeAsset(probePath, {
        path: storagePath,
      })

      const workspace = receipt.workspace || expectedWorkspace || credentials.workspace
      if (!workspace) {
        throw new Error('Verified Assembly did not return a workspace slug')
      }
      assertStorageWorkspace(workspace, undefined, expectedWorkspace)

      const delivery = storageCatalogDelivery(origin)
      const smartCdnUrl = getSignedSmartCdnUrl({
        authKey: credentials.authKey,
        authSecret: credentials.authSecret,
        workspace,
        template: originalBuiltinTemplateId('file-preview', '0.0.3'),
        input: receipt.asset_id,
        urlParams: { v: receipt.version_id, w: 320, f: 'webp' },
        ...(delivery?.baseUrl === undefined ? {} : { baseUrl: delivery.baseUrl }),
      })

      return {
        storageRobot: defaultStorageRobot,
        workspace,
        asset_id: receipt.asset_id,
        version_id: receipt.version_id,
        path: receipt.path,
        size: receipt.size,
        md5hash: receipt.md5hash,
        smartCdnUrl,
      }
    } finally {
      await rm(tempDirectory, { recursive: true, force: true })
    }
  }

  async #writeSkillsManifest(
    origin: string,
    prefix: string,
    quickstartMarkdown: string,
    quickstartHash: string,
    workspace?: string,
  ): Promise<string> {
    const target = resolve(this.skillsFile)
    const parentDir = dirname(target)
    if (parentDir !== process.cwd()) {
      const parentInfo = await lstat(parentDir).catch((error: unknown) => {
        if (isErrnoException(error) && error.code === 'ENOENT') return undefined
        throw error
      })
      if (parentInfo?.isSymbolicLink()) {
        throw new Error(
          `Skills manifest directory ${JSON.stringify(parentDir)} must not be a symlink; refusing to write.`,
        )
      }
    }
    await mkdir(parentDir, { recursive: true })
    const manifest = {
      schemaVersion: 1,
      endpoint: origin,
      defaultStorageRobot,
      storagePrefix: prefix,
      ...(workspace === undefined ? {} : { workspace }),
      envVars: [...ONBOARDING_DEFAULTS.envVars],
      viewerPackage: ONBOARDING_DEFAULTS.viewerPackage,
      mediaRoute: ONBOARDING_DEFAULTS.mediaRoute,
      recommendedCommands: [...ONBOARDING_DEFAULTS.recommendedCommands],
      skills: [...ONBOARDING_DEFAULTS.recommendedSkills],
      quickstart: {
        hash: quickstartHash,
        snippet: ONBOARDING_NEXTJS_QUICKSTART_SNIPPET,
        markdown: quickstartMarkdown,
      },
    }
    const flags =
      constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | (constants.O_NOFOLLOW ?? 0)
    const handle = await open(target, flags, 0o600).catch((error: unknown) => {
      if (isErrnoException(error) && (error.code === 'EEXIST' || error.code === 'ELOOP')) {
        throw new Error(
          `Skills manifest destination ${JSON.stringify(target)} already exists or is a symlink; refusing to overwrite.`,
          { cause: error },
        )
      }
      throw error
    })
    try {
      await handle.writeFile(`${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    } finally {
      await handle.close()
    }
    return target
  }
}
