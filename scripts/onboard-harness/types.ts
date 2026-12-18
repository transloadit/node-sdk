import { z } from 'zod'

/** Categorized failure reasons for onboarding telemetry and regression tracking. */
export const failureCategorySchema = z.enum([
  'install_error',
  'auth_error',
  'storage_policy_error',
  'assembly_error',
  'upload_error',
  'smart_cdn_error',
  'webhook_error',
  'contract_mismatch',
  'network_egress_violation',
  'timeout_error',
  'unknown_error',
])

export type FailureCategory = z.infer<typeof failureCategorySchema>

/** Authentication mode exercised by an onboarding run. */
export const authModeSchema = z.enum(['headless-env', 'headless-stdin', 'device-mock'])

export type AuthMode = z.infer<typeof authModeSchema>

/** Dataset split separating tuned core scenarios from unseen holdouts and regressions. */
export const scenarioSplitSchema = z.enum(['core', 'holdout', 'regression'])

export type ScenarioSplit = z.infer<typeof scenarioSplitSchema>

/** Per-stage timing and retry metrics for `install -> auth -> first verified Assembly -> contract`. */
export const stageMetricSchema = z.object({
  stage: z.enum(['install', 'auth', 'first_verified_assembly', 'contract_test']),
  passed: z.boolean(),
  elapsedMs: z.number().nonnegative(),
  retries: z.number().int().nonnegative(),
  failureCategory: failureCategorySchema.optional(),
  detail: z.string().optional(),
})

export type StageMetric = z.infer<typeof stageMetricSchema>

/** Outcome of executing one scenario contract test. */
export const scenarioResultSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  split: scenarioSplitSchema,
  passed: z.boolean(),
  elapsedMs: z.number().nonnegative(),
  retries: z.number().int().nonnegative(),
  failureCategory: failureCategorySchema.optional(),
  error: z.string().optional(),
  assertions: z.array(z.string()),
  artifacts: z.record(z.string(), z.unknown()).optional(),
})

export type ScenarioResult = z.infer<typeof scenarioResultSchema>

/** Structured report emitted by the onboarding harness (host or isolated Docker). */
export const harnessReportSchema = z.object({
  schemaVersion: z.literal(1),
  mode: z.enum(['local', 'docker']),
  authMode: authModeSchema,
  split: z.enum(['core', 'holdout', 'all']),
  promptSha256: z.string().regex(/^[a-f0-9]{64}$/),
  endpoint: z.string().url(),
  zeroExternalEgress: z.boolean(),
  totalElapsedMs: z.number().nonnegative(),
  totalRetries: z.number().int().nonnegative(),
  stages: z.array(stageMetricSchema),
  scenarios: z.array(scenarioResultSchema),
  passed: z.boolean(),
  failureSummary: z.record(z.string(), z.number().int().nonnegative()),
})

export type HarnessReport = z.infer<typeof harnessReportSchema>

/** Context passed into each scenario contract test. */
export interface ScenarioContext {
  endpoint: string
  workspace: string
  authKey: string
  authSecret: string
  cliPath: string
  workDir: string
  credentialsFile: string
  startPrompt: string
}

/** Contract specification for an onboarding scenario (extensible toward 30+ scenarios). */
export interface ScenarioSpec {
  id: string
  title: string
  split: ScenarioSplit
  tags: readonly string[]
  summary: string
  /** Optional linked regression issue/failure identifier for regression scenarios. */
  regressionOf?: string
  execute: (context: ScenarioContext) => Promise<{
    assertions: string[]
    artifacts?: Record<string, unknown>
  }>
}
