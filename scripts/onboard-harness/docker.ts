import type { ScenarioSplitFilter } from './scenarios/registry.ts'
import type { AuthMode, HarnessReport } from './types.ts'

import { resolve } from 'node:path'

import { execa } from 'execa'

import { harnessReportSchema } from './types.ts'

const PREFERRED_NODE_IMAGES = [
  'node:24.22.1-bookworm-slim',
  'node:26.12.1-bookworm-slim',
  'node:22.23.4-bookworm-slim',
  'node:24',
] as const

export interface DockerHarnessOptions {
  image?: string
  authMode?: AuthMode
  split?: ScenarioSplitFilter
  scenarioIds?: readonly string[]
  repoRoot?: string
  timeoutMs?: number
}

/** Detects a locally cached Node Docker image so runs never incur slow image pulls. */
export async function detectCachedNodeImage(): Promise<string> {
  const { stdout } = await execa('docker', ['images', '--format', '{{.Repository}}:{{.Tag}}'], {
    timeout: 15_000,
  })
  const cached = new Set(
    stdout
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.length > 0),
  )
  for (const candidate of PREFERRED_NODE_IMAGES) {
    if (cached.has(candidate)) return candidate
  }
  const anyNode24Or26 = [...cached].find((tag) => /^node:(?:24|26)(?:\.|$)/.test(tag))
  if (anyNode24Or26) return anyNode24Or26
  throw new Error(
    'No locally cached Node 24+ Docker image found. Pass --image <node-image> or pull node:24-bookworm-slim.',
  )
}

/** Builds the deterministic, zero-network-egress `docker run` argument list. */
export function buildDockerRunArgs(options: {
  image: string
  repoRoot: string
  authMode: AuthMode
  split: ScenarioSplitFilter
  scenarioIds?: readonly string[]
}): string[] {
  const containerCliArgs = [
    'node',
    '/repo/scripts/onboard-harness/cli.ts',
    '--json',
    '--auth-mode',
    options.authMode,
    '--split',
    options.split,
  ]
  for (const scenarioId of options.scenarioIds ?? []) {
    containerCliArgs.push('--scenario', scenarioId)
  }

  return [
    'run',
    '--rm',
    // Kernel-enforced isolation: only loopback exists inside the container; external egress is impossible.
    '--network=none',
    '--tmpfs',
    '/tmp:rw,size=256m',
    '-v',
    `${resolve(options.repoRoot)}:/repo:ro`,
    '-w',
    '/tmp',
    '-e',
    'HOME=/tmp/home',
    '-e',
    'TRANSLOADIT_ONBOARD_IN_DOCKER=1',
    options.image,
    ...containerCliArgs,
  ]
}

/** Runs the onboarding harness inside an isolated `--network=none` Docker container. */
export async function runDockerOnboardingHarness(
  options: DockerHarnessOptions = {},
): Promise<{ image: string; report: HarnessReport }> {
  const image = options.image ?? (await detectCachedNodeImage())
  const repoRoot = options.repoRoot ?? resolve(import.meta.dirname, '../..')
  const authMode: AuthMode = options.authMode ?? 'headless-env'
  const split: ScenarioSplitFilter = options.split ?? 'core'

  const args = buildDockerRunArgs({
    image,
    repoRoot,
    authMode,
    split,
    scenarioIds: options.scenarioIds,
  })

  const result = await execa('docker', args, {
    timeout: options.timeoutMs ?? 120_000,
    reject: false,
  })

  if (!result.stdout.trim()) {
    throw new Error(
      `Docker onboarding harness produced no JSON output (exit ${result.exitCode}): ${result.stderr}`,
    )
  }

  const report = harnessReportSchema.parse(JSON.parse(result.stdout.trim()))
  return { image, report }
}
