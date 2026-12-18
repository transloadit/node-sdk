import type { ScenarioRegistry, ScenarioSplitFilter } from './scenarios/registry.ts'
import type {
  AuthMode,
  FailureCategory,
  HarnessReport,
  ScenarioContext,
  ScenarioResult,
  StageMetric,
} from './types.ts'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { execa } from 'execa'
import { z } from 'zod'

import { MockTransloaditServer } from './mock-server.ts'
import { getStartPromptSha256, ONBOARDING_START_PROMPT } from './prompt.ts'
import { createDefaultScenarioRegistry } from './scenarios/registry.ts'
import { harnessReportSchema } from './types.ts'

const onboardInitOutputSchema = z.object({
  ok: z.literal(true),
  authMode: z.string().min(1),
  endpoint: z.string().url(),
  defaultStorageRobot: z.literal('/transloadit/store'),
  storagePolicyAccess: z.boolean(),
  workspace: z.string().min(1),
  skillsManifestPath: z.string().min(1).optional(),
  verifiedAssembly: z.object({
    storageRobot: z.literal('/transloadit/store'),
    workspace: z.string().min(1),
    asset_id: z.string().length(22),
    version_id: z.string().length(22),
    path: z.string().min(1),
    size: z.number().int().positive(),
    md5hash: z.string().regex(/^[a-f0-9]{32}$/),
    smartCdnUrl: z.string().url(),
  }),
})

export interface RunHarnessOptions {
  authMode?: AuthMode
  split?: ScenarioSplitFilter
  scenarioIds?: readonly string[]
  registry?: ScenarioRegistry
  maxRetries?: number
  cliPath?: string
  mode?: 'local' | 'docker'
  startPrompt?: string
}

/** Classifies runtime/assertion failures into structured onboarding categories. */
export function categorizeFailure(
  error: unknown,
  fallback: FailureCategory = 'unknown_error',
): FailureCategory {
  const message = error instanceof Error ? error.message : String(error)
  if (/timed out|timeout|ETIMEDOUT|AbortError/i.test(message)) return 'timeout_error'
  if (/ENOTFOUND|EAI_AGAIN|ECONNREFUSED.*api2\.transloadit\.com|egress/i.test(message)) {
    return 'network_egress_violation'
  }
  if (/SMART_CDN|smart cdn|tlcdn/i.test(message)) return 'smart_cdn_error'
  if (/webhook|notify_url/i.test(message)) return 'webhook_error'
  if (/tus|upload/i.test(message)) return 'upload_error'
  if (/storage policy|dam:write|public_prefixes/i.test(message)) return 'storage_policy_error'
  if (/auth|login|credential|signature|CLI_DEVICE|403|401/i.test(message)) return 'auth_error'
  if (/assembly/i.test(message)) return 'assembly_error'
  if (/AssertionError|Expected/i.test(message)) return 'contract_mismatch'
  return fallback
}

async function withRetries<T>(
  maxRetries: number,
  task: () => Promise<T>,
): Promise<
  | { ok: true; value: T; retries: number; elapsedMs: number }
  | { ok: false; error: unknown; retries: number; elapsedMs: number }
> {
  const started = performance.now()
  let retries = 0
  while (true) {
    try {
      const value = await task()
      return { ok: true, value, retries, elapsedMs: Math.round(performance.now() - started) }
    } catch (error: unknown) {
      if (retries >= maxRetries) {
        return { ok: false, error, retries, elapsedMs: Math.round(performance.now() - started) }
      }
      retries += 1
    }
  }
}

function defaultCliPath(): string {
  return resolve(import.meta.dirname, '../../packages/node/dist/cli.js')
}

function extractLastJsonObject(stdout: string): unknown {
  const trimmed = stdout.trim()
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      return JSON.parse(trimmed)
    } catch {
      // Fall through to multi-object JSON parsing (e.g. device login prints approval JSON before final summary).
    }
  }
  // Device login emits two JSON blocks on stdout (approval code + final onboard summary).
  const chunks: string[] = []
  let depth = 0
  let start = -1
  let inString = false
  let escaped = false
  for (let index = 0; index < trimmed.length; index++) {
    const char = trimmed[index]
    if (inString) {
      if (escaped) {
        escaped = false
      } else if (char === '\\') {
        escaped = true
      } else if (char === '"') {
        inString = false
      }
      continue
    }
    if (char === '"') {
      inString = true
      continue
    }
    if (char === '{') {
      if (depth === 0) start = index
      depth += 1
    } else if (char === '}') {
      depth -= 1
      if (depth === 0 && start !== -1) {
        chunks.push(trimmed.slice(start, index + 1))
        start = -1
      }
    }
  }
  const last = chunks.at(-1)
  if (!last) throw new Error(`Expected JSON output on stdout, received: ${trimmed.slice(0, 200)}`)
  return JSON.parse(last)
}

/**
 * Executes the deterministic onboarding harness:
 * `install -> auth -> first verified Assembly -> passing contract test`
 * against an isolated loopback MockTransloaditServer with zero real credentials.
 */
export async function runOnboardingHarness(
  options: RunHarnessOptions = {},
): Promise<HarnessReport> {
  const startedAll = performance.now()
  const authMode: AuthMode = options.authMode ?? 'headless-env'
  const split: ScenarioSplitFilter = options.split ?? 'core'
  const maxRetries = options.maxRetries ?? 1
  const cliPath = options.cliPath ?? defaultCliPath()
  const startPrompt = options.startPrompt ?? ONBOARDING_START_PROMPT
  const mode =
    options.mode ?? (process.env.TRANSLOADIT_ONBOARD_IN_DOCKER === '1' ? 'docker' : 'local')
  const registry = options.registry ?? createDefaultScenarioRegistry()

  const server = new MockTransloaditServer({
    deviceAutoApproveAfterPolls: 1,
    asyncExecutionPolls: 1,
  })
  const endpoint = await server.start()
  const sandboxRoot = await mkdtemp(join(tmpdir(), 'transloadit-onboard-harness-'))
  const credentialsFile = join(sandboxRoot, 'credentials')
  const stages: StageMetric[] = []
  const scenarioResults: ScenarioResult[] = []

  try {
    // Stage 1: install verification (CLI executable + onboard init command discoverable)
    const installResult = await withRetries(0, async () => {
      const version = await execa(process.execPath, [cliPath, '--version'], {
        cwd: sandboxRoot,
        timeout: 15_000,
      })
      assert(version.stdout.trim().length > 0, 'CLI --version returned empty output')
      const help = await execa(process.execPath, [cliPath, 'onboard', 'init', '--help'], {
        cwd: sandboxRoot,
        timeout: 15_000,
      })
      assert(
        help.stdout.includes('/transloadit/store'),
        'CLI onboard init --help missing /transloadit/store guidance',
      )
      return version.stdout.trim()
    })

    stages.push({
      stage: 'install',
      passed: installResult.ok,
      elapsedMs: installResult.elapsedMs,
      retries: installResult.retries,
      ...(installResult.ok
        ? { detail: `CLI ${installResult.value} verified` }
        : {
            failureCategory: categorizeFailure(installResult.error, 'install_error'),
            detail:
              installResult.error instanceof Error
                ? installResult.error.message
                : String(installResult.error),
          }),
    })

    if (!installResult.ok) {
      return buildReport({
        mode,
        authMode,
        split,
        startPrompt,
        endpoint,
        startedAll,
        stages,
        scenarios: scenarioResults,
      })
    }

    // Stage 2 & 3: auth + first verified Assembly via `transloadit onboard init`
    const authStarted = performance.now()
    const baseEnv: Record<string, string> = {
      PATH: process.env.PATH ?? '',
      HOME: join(sandboxRoot, 'home'),
      TMPDIR: sandboxRoot,
      TRANSLOADIT_CREDENTIALS_FILE: credentialsFile,
      TRANSLOADIT_KEY: '',
      TRANSLOADIT_SECRET: '',
      TRANSLOADIT_AUTH_KEY: '',
      TRANSLOADIT_AUTH_SECRET: '',
      TRANSLOADIT_AUTH_TOKEN: '',
      TRANSLOADIT_WORKSPACE: '',
      TRANSLOADIT_ENDPOINT: '',
    }
    await mkdir(baseEnv.HOME, { recursive: true })

    const onboardAttempt = await withRetries(maxRetries, async () => {
      // Remove stale credentials before retries so replace is not required.
      await rm(credentialsFile, { force: true })
      const args = [cliPath, 'onboard', 'init', '--endpoint', endpoint, '--skills', '--json']
      let stdinPayload: string | undefined
      const env = { ...baseEnv }

      if (authMode === 'headless-env') {
        args.push('--headless')
        env.TRANSLOADIT_KEY = server.authKey
        env.TRANSLOADIT_SECRET = server.authSecret
        env.TRANSLOADIT_WORKSPACE = server.workspace
      } else if (authMode === 'headless-stdin') {
        args.push('--headless', '--stdin')
        stdinPayload = [
          `TRANSLOADIT_KEY=${server.authKey}`,
          `TRANSLOADIT_SECRET=${server.authSecret}`,
          `TRANSLOADIT_WORKSPACE=${server.workspace}`,
          'TRANSLOADIT_SIGNATURE_ALGORITHM=sha256',
          '',
        ].join('\n')
      } else {
        args.push('--no-browser')
      }

      const proc = await execa(process.execPath, args, {
        cwd: sandboxRoot,
        env,
        input: stdinPayload,
        timeout: 30_000,
      })
      const parsed = onboardInitOutputSchema.parse(extractLastJsonObject(proc.stdout))
      assert(!proc.stdout.includes(server.authSecret), 'onboard init leaked authSecret on stdout')
      assert(!proc.stderr.includes(server.authSecret), 'onboard init leaked authSecret on stderr')
      assert.equal(parsed.storagePolicyAccess, true)
      if (parsed.skillsManifestPath) {
        const manifestText = await readFile(parsed.skillsManifestPath, 'utf8')
        assert(!manifestText.includes(server.authSecret), 'skills manifest leaked authSecret')
      }
      return parsed
    })

    const authElapsedMs = Math.round(performance.now() - authStarted)
    stages.push({
      stage: 'auth',
      passed: onboardAttempt.ok,
      elapsedMs: authElapsedMs,
      retries: onboardAttempt.retries,
      ...(onboardAttempt.ok
        ? { detail: `Authenticated via ${onboardAttempt.value.authMode}` }
        : {
            failureCategory: categorizeFailure(onboardAttempt.error, 'auth_error'),
            detail:
              onboardAttempt.error instanceof Error
                ? onboardAttempt.error.message
                : String(onboardAttempt.error),
          }),
    })

    if (!onboardAttempt.ok) {
      stages.push({
        stage: 'first_verified_assembly',
        passed: false,
        elapsedMs: 0,
        retries: 0,
        failureCategory: 'auth_error',
        detail: 'Skipped because authentication stage failed',
      })
      return buildReport({
        mode,
        authMode,
        split,
        startPrompt,
        endpoint,
        startedAll,
        stages,
        scenarios: scenarioResults,
      })
    }

    // Verify the first Assembly's Smart CDN preview URL delivers 200 OK
    const verifyDeliveryAttempt = await withRetries(maxRetries, async () => {
      const smartCdnUrl = onboardAttempt.value.verifiedAssembly.smartCdnUrl
      const response = await fetch(smartCdnUrl, {
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      })
      assert.equal(
        response.status,
        200,
        `First verified Assembly Smart CDN delivery failed (HTTP ${response.status})`,
      )
      assert(
        response.headers.get('content-type')?.startsWith('image/'),
        'Expected image content-type from Smart CDN',
      )
      return onboardAttempt.value.verifiedAssembly
    })

    stages.push({
      stage: 'first_verified_assembly',
      passed: verifyDeliveryAttempt.ok,
      elapsedMs: verifyDeliveryAttempt.elapsedMs,
      retries: verifyDeliveryAttempt.retries,
      ...(verifyDeliveryAttempt.ok
        ? {
            detail: `Stored ${verifyDeliveryAttempt.value.path} & verified Smart CDN delivery`,
          }
        : {
            failureCategory: categorizeFailure(verifyDeliveryAttempt.error, 'smart_cdn_error'),
            detail:
              verifyDeliveryAttempt.error instanceof Error
                ? verifyDeliveryAttempt.error.message
                : String(verifyDeliveryAttempt.error),
          }),
    })

    // Stage 4: Run selected scenario contract tests
    const scenariosToRun = registry.list({ split, ids: options.scenarioIds })
    const contractStarted = performance.now()
    let contractRetries = 0
    let contractFailed = false
    let firstContractFailureCategory: FailureCategory | undefined

    for (const scenario of scenariosToRun) {
      const scenarioWorkDir = join(sandboxRoot, 'scenarios', scenario.id)
      await mkdir(scenarioWorkDir, { recursive: true })
      const context: ScenarioContext = {
        endpoint,
        workspace: server.workspace,
        authKey: server.authKey,
        authSecret: server.authSecret,
        cliPath,
        workDir: scenarioWorkDir,
        credentialsFile,
        startPrompt,
      }
      const attempt = await withRetries(maxRetries, () => scenario.execute(context))
      contractRetries += attempt.retries
      if (attempt.ok) {
        scenarioResults.push({
          id: scenario.id,
          title: scenario.title,
          split: scenario.split,
          passed: true,
          elapsedMs: attempt.elapsedMs,
          retries: attempt.retries,
          assertions: attempt.value.assertions,
          ...(attempt.value.artifacts === undefined ? {} : { artifacts: attempt.value.artifacts }),
        })
      } else {
        contractFailed = true
        const category = categorizeFailure(attempt.error, 'contract_mismatch')
        firstContractFailureCategory ??= category
        scenarioResults.push({
          id: scenario.id,
          title: scenario.title,
          split: scenario.split,
          passed: false,
          elapsedMs: attempt.elapsedMs,
          retries: attempt.retries,
          failureCategory: category,
          error: attempt.error instanceof Error ? attempt.error.message : String(attempt.error),
          assertions: [],
        })
      }
    }

    stages.push({
      stage: 'contract_test',
      passed: !contractFailed,
      elapsedMs: Math.round(performance.now() - contractStarted),
      retries: contractRetries,
      ...(contractFailed && firstContractFailureCategory
        ? { failureCategory: firstContractFailureCategory }
        : { detail: `${scenarioResults.length}/${scenariosToRun.length} scenarios passed` }),
    })

    return buildReport({
      mode,
      authMode,
      split,
      startPrompt,
      endpoint,
      startedAll,
      stages,
      scenarios: scenarioResults,
    })
  } finally {
    await server.stop()
    await rm(sandboxRoot, { recursive: true, force: true })
  }
}

function buildReport(input: {
  mode: 'local' | 'docker'
  authMode: AuthMode
  split: ScenarioSplitFilter
  startPrompt: string
  endpoint: string
  startedAll: number
  stages: StageMetric[]
  scenarios: ScenarioResult[]
}): HarnessReport {
  const endpointHost = new URL(input.endpoint).hostname
  const zeroExternalEgress = ['127.0.0.1', 'localhost', '[::1]'].includes(endpointHost)

  const failureSummary: Record<string, number> = {}
  for (const stage of input.stages) {
    // Contract failures are tallied per scenario below to avoid double-counting.
    if (stage.stage === 'contract_test') continue
    if (!stage.passed && stage.failureCategory) {
      failureSummary[stage.failureCategory] = (failureSummary[stage.failureCategory] ?? 0) + 1
    }
  }
  for (const scenario of input.scenarios) {
    if (!scenario.passed && scenario.failureCategory) {
      failureSummary[scenario.failureCategory] = (failureSummary[scenario.failureCategory] ?? 0) + 1
    }
  }

  // contract_test.retries already aggregates scenario retries across all executed scenarios.
  const totalRetries = input.stages.reduce((sum, stage) => sum + stage.retries, 0)

  const passed =
    zeroExternalEgress &&
    input.stages.every((stage) => stage.passed) &&
    input.scenarios.every((scenario) => scenario.passed)

  return harnessReportSchema.parse({
    schemaVersion: 1,
    mode: input.mode,
    authMode: input.authMode,
    split: input.split,
    promptSha256: getStartPromptSha256(input.startPrompt),
    endpoint: input.endpoint,
    zeroExternalEgress,
    totalElapsedMs: Math.round(performance.now() - input.startedAll),
    totalRetries,
    stages: input.stages,
    scenarios: input.scenarios,
    passed,
    failureSummary,
  })
}
