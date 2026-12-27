import type { ScenarioSplitFilter } from './scenarios/registry.ts'
import type { AuthMode, HarnessReport } from './types.ts'

import { parseArgs } from 'node:util'

import { runDockerOnboardingHarness } from './docker.ts'
import { runOnboardingHarness } from './runner.ts'
import { authModeSchema } from './types.ts'

function parseSplit(raw: string | undefined): ScenarioSplitFilter {
  if (raw === undefined || raw === 'core') return 'core'
  if (raw === 'holdout' || raw === 'all') return raw
  throw new Error(`Invalid --split value: ${raw}. Expected core, holdout, or all.`)
}

function formatSummary(report: HarnessReport, dockerImage?: string): string {
  const lines = [
    `Onboarding Harness [${report.mode}${dockerImage ? ` (${dockerImage})` : ''}] — ${report.passed ? 'PASS' : 'FAIL'}`,
    `Auth mode: ${report.authMode} | Split: ${report.split} | Zero egress: ${report.zeroExternalEgress}`,
    `Total elapsed: ${report.totalElapsedMs}ms | Retries: ${report.totalRetries} | Prompt SHA-256: ${report.promptSha256.slice(0, 12)}`,
    '',
    'Stages:',
    ...report.stages.map(
      (stage) =>
        `  - ${stage.stage}: ${stage.passed ? 'PASS' : 'FAIL'} (${stage.elapsedMs}ms, retries=${stage.retries})${stage.detail ? ` — ${stage.detail}` : ''}${stage.failureCategory ? ` [${stage.failureCategory}]` : ''}`,
    ),
    '',
    'Scenarios:',
    ...report.scenarios.map(
      (scenario) =>
        `  - [${scenario.split}] ${scenario.id}: ${scenario.passed ? 'PASS' : 'FAIL'} (${scenario.elapsedMs}ms, retries=${scenario.retries})${scenario.error ? ` — ${scenario.error}` : ''}`,
    ),
  ]
  return lines.join('\n')
}

async function main(): Promise<void> {
  const parsed = parseArgs({
    args: process.argv.slice(2),
    options: {
      docker: { type: 'boolean', default: false },
      image: { type: 'string' },
      split: { type: 'string', default: 'core' },
      'auth-mode': { type: 'string', default: 'headless-env' },
      scenario: { type: 'string', multiple: true },
      json: { type: 'boolean', default: false },
    },
  })

  const split = parseSplit(parsed.values.split)
  const authMode: AuthMode = authModeSchema.parse(parsed.values['auth-mode'])
  const scenarioIds = parsed.values.scenario

  let report: HarnessReport
  let dockerImage: string | undefined

  if (parsed.values.docker) {
    const dockerRun = await runDockerOnboardingHarness({
      image: parsed.values.image,
      authMode,
      split,
      scenarioIds,
    })
    report = dockerRun.report
    dockerImage = dockerRun.image
  } else {
    report = await runOnboardingHarness({
      authMode,
      split,
      scenarioIds,
    })
  }

  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`)
  } else {
    process.stdout.write(`${formatSummary(report, dockerImage)}\n`)
  }

  if (!report.passed) {
    process.exitCode = 1
  }
}

await main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
})
