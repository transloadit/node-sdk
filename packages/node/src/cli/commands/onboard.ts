import type { StoredAssetReceipt } from '../../storageAsset.ts'
import type { PersistableCliCredentials } from '../loginHelpers.ts'

import { createHash } from 'node:crypto'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'

import { validateStoragePathPrefix } from '@transloadit/utils'
import { originalBuiltinTemplateId } from '@transloadit/utils/builtinTemplates'
import { getSignedSmartCdnUrl } from '@transloadit/utils/node'
import { Command, Option } from 'clipanion'

import { tryCatch } from '../../alphalib/tryCatch.ts'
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
import { storageCatalogDelivery } from '../storageReceipts.ts'
import { UnauthenticatedCommand } from './BaseCommand.ts'

// Valid 1x1 transparent PNG used for the zero-config /transloadit/store verification probe.
const probePngBase64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

const defaultStorageRobot = '/transloadit/store'

const recommendedSkills = [
  'transloadit',
  'docs-transloadit-robots',
  'integrate-asset-delivery-with-transloadit-smartcdn-in-nextjs',
  'integrate-uppy-transloadit-s3-uploading-to-nextjs',
] as const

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

  storagePrefix = Option.String('--storage-prefix', 'onboard/', {
    description: 'Destination directory prefix in Transloadit Storage for the verification probe',
  })

  workspace = Option.String('--workspace', {
    description: 'Explicit workspace slug when credentials do not carry one',
  })

  skills = Option.Boolean('--skills', false, {
    description:
      'Write an offline agent onboarding manifest (.agents/transloadit-onboarding.json) with /transloadit/store defaults',
  })

  skillsFile = Option.String('--skills-file', '.agents/transloadit-onboarding.json', {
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
    const { authMode, credentials, origin, savedFile } = await this.#resolveAuth()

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

    let verifiedAssembly: VerifiedAssemblySummary | undefined
    if (this.verifyAssembly) {
      verifiedAssembly = await this.#runVerifiedAssembly(client, credentials, origin, prefix)
    }

    const workspace = verifiedAssembly?.workspace ?? this.workspace ?? credentials.workspace
    let skillsManifestPath: string | undefined
    if (this.skills) {
      skillsManifestPath = await this.#writeSkillsManifest(origin, prefix, workspace)
    }

    const payload = {
      ok: true,
      authMode,
      endpoint: origin,
      defaultStorageRobot,
      storagePrefix: prefix,
      storagePolicyAccess,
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
      return { authMode: 'stdin', credentials, origin, savedFile: credentialsFile }
    }

    const existing = resolveCliConfig()
    if (this.headless) {
      if (existing.credentials == null) {
        const hint =
          'Headless onboarding requires TRANSLOADIT_KEY + TRANSLOADIT_SECRET in the environment, a saved login, or --stdin.'
        throw new Error(existing.loadError ? `${hint} (${existing.loadError})` : hint)
      }
      const origin = validateLoginEndpoint(this.endpoint ?? existing.endpoint)
      const credentials: PersistableCliCredentials = {
        ...existing.credentials,
        workspace: this.workspace ?? existing.credentialsWorkspace,
      }
      await this.#verifyCredentials(credentials, origin)
      return {
        authMode: existing.credentialsSource === 'saved login' ? 'saved' : 'env',
        credentials,
        origin,
      }
    }

    if (existing.credentials != null && !this.replace) {
      const origin = validateLoginEndpoint(this.endpoint ?? existing.endpoint)
      const credentials: PersistableCliCredentials = {
        ...existing.credentials,
        workspace: this.workspace ?? existing.credentialsWorkspace,
      }
      await this.#verifyCredentials(credentials, origin)
      return {
        authMode: existing.credentialsSource === 'saved login' ? 'saved' : 'env',
        credentials,
        origin,
      }
    }

    await assertWritableCredentialsDestination(credentialsFile, this.replace)
    const origin = validateLoginEndpoint(this.endpoint)
    const deviceCredentials = await deviceLogin(origin, this.output, this.noBrowser)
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
  ): Promise<VerifiedAssemblySummary> {
    const tempDirectory = await mkdtemp(join(tmpdir(), 'transloadit-onboard-'))
    try {
      const probeBytes = Buffer.from(probePngBase64, 'base64')
      const probeHash = createHash('md5').update(probeBytes).digest('hex').slice(0, 8)
      const probePath = join(tempDirectory, 'onboard-probe.png')
      await writeFile(probePath, probeBytes)

      const storagePath = `${prefix}probe.${probeHash}.png`
      const receipt: StoredAssetReceipt = await client.storeAsset(probePath, {
        path: storagePath,
        overwrite: true,
      })

      const workspace = receipt.workspace || this.workspace || credentials.workspace
      if (!workspace) {
        throw new Error('Verified Assembly did not return a workspace slug')
      }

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

  async #writeSkillsManifest(origin: string, prefix: string, workspace?: string): Promise<string> {
    const target = resolve(this.skillsFile)
    await mkdir(dirname(target), { recursive: true })
    const manifest = {
      schemaVersion: 1,
      endpoint: origin,
      defaultStorageRobot,
      storagePrefix: prefix,
      ...(workspace === undefined ? {} : { workspace }),
      recommendedCommands: [
        'transloadit onboard init --headless --json',
        'transloadit storage store <file> <prefix/> --hashed --json',
        'transloadit docs robots get /transloadit/store --json',
        'transloadit assemblies create --steps <file> --input <file>',
      ],
      skills: [...recommendedSkills],
    }
    await writeFile(target, `${JSON.stringify(manifest, null, 2)}\n`, { mode: 0o600 })
    return target
  }
}
