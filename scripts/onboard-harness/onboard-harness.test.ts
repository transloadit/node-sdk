import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

import { execa } from 'execa'
import { beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'

import { getSignedSmartCdnUrl, getSmartCdnUrl } from '../../packages/utils/src/node.ts'
import { buildDockerRunArgs } from './docker.ts'
import { MockTransloaditServer } from './mock-server.ts'
import { getStartPromptSha256, ONBOARDING_START_PROMPT } from './prompt.ts'

let Transloadit: typeof import('../../packages/node/src/Transloadit.ts').Transloadit
let categorizeFailure: typeof import('./runner.ts').categorizeFailure
let runOnboardingHarness: typeof import('./runner.ts').runOnboardingHarness
let HOLDOUT_SCENARIOS: typeof import('./scenarios/holdouts.ts').HOLDOUT_SCENARIOS
let createDefaultScenarioRegistry: typeof import('./scenarios/registry.ts').createDefaultScenarioRegistry

beforeAll(async () => {
  const repoRoot = resolve(import.meta.dirname, '../..')
  if (
    !existsSync(resolve(repoRoot, 'packages/node/dist/cli.js')) ||
    !existsSync(resolve(repoRoot, 'packages/utils/dist/index.js'))
  ) {
    await execa(
      process.execPath,
      [
        resolve(repoRoot, 'node_modules/typescript/bin/tsc'),
        '-b',
        '--force',
        'packages/utils/tsconfig.build.json',
        'packages/node/tsconfig.build.json',
      ],
      { cwd: repoRoot, timeout: 120_000 },
    )
  }
  ;({ Transloadit } = await import('../../packages/node/src/Transloadit.ts'))
  ;({ categorizeFailure, runOnboardingHarness } = await import('./runner.ts'))
  ;({ HOLDOUT_SCENARIOS } = await import('./scenarios/holdouts.ts'))
  ;({ createDefaultScenarioRegistry } = await import('./scenarios/registry.ts'))
}, 120_000)

describe('MockTransloaditServer', () => {
  it('enforces HMAC signatures, device-code approval, /transloadit/store + /tl/store, and Smart CDN auth', async () => {
    const server = new MockTransloaditServer({
      workspace: 'unit-ws',
      deviceAutoApproveAfterPolls: Number.POSITIVE_INFINITY,
    })
    const origin = await server.start()
    try {
      // 1. Device login pending -> explicit GET /c/cli-auth -> authorized
      const createdRes = await fetch(`${origin}/cli/device_authorizations`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: 'client=transloadit-cli&hostname=sandbox',
      })
      const created = z
        .object({
          ok: z.string(),
          device_code: z.string(),
          user_code: z.string(),
          verification_url: z.string(),
        })
        .parse(await createdRes.json())
      expect(created.ok).toBe('CLI_DEVICE_AUTHORIZATION_CREATED')

      const pendingRes = await fetch(`${origin}/cli/device_authorizations/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `device_code=${encodeURIComponent(created.device_code)}`,
      })
      expect(z.object({ ok: z.string() }).parse(await pendingRes.json()).ok).toBe(
        'CLI_DEVICE_AUTHORIZATION_PENDING',
      )

      const approveRes = await fetch(created.verification_url)
      expect(approveRes.status).toBe(200)

      const authorizedRes = await fetch(`${origin}/cli/device_authorizations/token`, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: `device_code=${encodeURIComponent(created.device_code)}`,
      })
      const authorized = z
        .object({
          ok: z.string(),
          workspace: z.string(),
          auth_key: z.string(),
          auth_secret: z.string(),
        })
        .parse(await authorizedRes.json())
      expect(authorized.ok).toBe('CLI_DEVICE_AUTHORIZED')
      expect(authorized.workspace).toBe('unit-ws')

      // 2. Bad secret rejected on signed API call
      const badClient = new Transloadit({
        authKey: server.authKey,
        authSecret: 'wrong-secret',
        endpoint: origin,
        maxRetries: 0,
      })
      await expect(badClient.listTemplates({ pagesize: 1 })).rejects.toThrow()

      // 3. Valid client stores via /transloadit/store & enforces private vs public Smart CDN
      const client = new Transloadit({
        authKey: authorized.auth_key,
        authSecret: authorized.auth_secret,
        endpoint: origin,
        maxRetries: 0,
      })
      const assembly = await client.createAssembly({
        uploads: { file: Buffer.from('hello-tl-store') },
        params: {
          steps: {
            stored: {
              robot: '/transloadit/store',
              use: ':original',
              path: 'private-dir/hello.txt',
            },
          },
        },
        waitForCompletion: true,
      })
      expect(assembly.ok).toBe('ASSEMBLY_COMPLETED')
      const assetId = String(assembly.results?.[':original']?.[0]?.asset_id ?? '')
      expect(assetId).toHaveLength(22)

      const baseUrl = `${origin}/file/{workspace}`
      const unsigned = getSmartCdnUrl({
        workspace: 'unit-ws',
        template: 'builtin/storage-preview@0.0.3',
        input: assetId,
        baseUrl,
      })
      expect((await fetch(unsigned)).status).toBe(403)

      const signed = getSignedSmartCdnUrl({
        authKey: authorized.auth_key,
        authSecret: authorized.auth_secret,
        workspace: 'unit-ws',
        template: 'builtin/storage-preview@0.0.3',
        input: assetId,
        expiresAt: Date.now() + 60_000,
        baseUrl,
      })
      expect((await fetch(signed)).status).toBe(200)

      // Publishing prefix enables unsigned delivery
      await client.publishStoragePrefix('private-dir/')
      expect((await fetch(unsigned)).status).toBe(200)
    } finally {
      await server.stop()
    }
  })
})

describe('Holdout separation & extensible ScenarioRegistry', () => {
  it('keeps ONBOARDING_START_PROMPT free of preloaded docs and holdout leakage', async () => {
    const lowerPrompt = ONBOARDING_START_PROMPT.toLowerCase()
    for (const holdout of HOLDOUT_SCENARIOS) {
      expect(lowerPrompt).not.toContain(holdout.id.toLowerCase())
    }
    for (const forbidden of ['pdf', 'markdown', 'watermark', 'webhook', 'notify_url']) {
      expect(lowerPrompt).not.toContain(forbidden)
    }
    expect(ONBOARDING_START_PROMPT.length).toBeLessThan(600)
    expect(getStartPromptSha256()).toMatch(/^[a-f0-9]{64}$/)

    // Static isolation check: prompt.ts must never import holdouts.ts
    const promptSource = await readFile(resolve(import.meta.dirname, 'prompt.ts'), 'utf8')
    expect(promptSource).not.toMatch(/from\s+['"][^'"]*holdout/i)
  })

  it('partitions 5 core + 2 unseen holdouts and supports regression scenario registration', () => {
    const registry = createDefaultScenarioRegistry()
    expect(registry.countsBySplit()).toEqual({ core: 5, holdout: 2, regression: 0 })
    expect(registry.list({ split: 'core' }).map((item) => item.split)).toEqual([
      'core',
      'core',
      'core',
      'core',
      'core',
    ])
    expect(registry.list({ split: 'holdout' }).map((item) => item.id)).toEqual([
      'holdout-a-pdf-to-markdown',
      'holdout-b-image-watermark-webhook',
    ])

    const regression = registry.registerRegression({
      id: 'reg-001-missing-env-hint',
      title: 'Regression: missing credentials hint',
      regressionOf: 'STR-009-example',
      tags: ['auth'],
      summary: 'Ensures reproducible failure is guarded by a regression test.',
      execute: () => Promise.resolve({ assertions: ['ok'] }),
    })
    expect(regression.split).toBe('regression')
    expect(registry.countsBySplit().regression).toBe(1)
    expect(() => registry.register(regression)).toThrow(/Duplicate scenario id/)

    // Harness integrity: reject unknown IDs and holdout leakage under --split core.
    expect(() => registry.list({ split: 'core', ids: ['non-existent-scenario'] })).toThrow(
      /Unknown scenario id\(s\): non-existent-scenario/,
    )
    expect(() => registry.list({ split: 'core', ids: ['holdout-a-pdf-to-markdown'] })).toThrow(
      /Holdout scenario\(s\) cannot be selected with --split core/,
    )
    expect(() =>
      registry.list({ split: 'holdout', ids: ['core-01-web-resumable-upload'] }),
    ).toThrow(/Non-holdout scenario\(s\) cannot be selected with --split holdout/)
  })

  it('rejects unknown scenario IDs and holdout IDs under --split core in runOnboardingHarness', async () => {
    await expect(
      runOnboardingHarness({ split: 'core', scenarioIds: ['unknown-scenario-id'] }),
    ).rejects.toThrow(/Unknown scenario id\(s\): unknown-scenario-id/)

    await expect(
      runOnboardingHarness({ split: 'core', scenarioIds: ['holdout-a-pdf-to-markdown'] }),
    ).rejects.toThrow(/Holdout scenario\(s\) cannot be selected with --split core/)
  })
})

describe('Onboarding harness end-to-end (offline loopback)', () => {
  it('passes all 5 core scenarios via headless-env auth with zero external egress', async () => {
    const report = await runOnboardingHarness({
      authMode: 'headless-env',
      split: 'core',
    })

    expect(report.passed).toBe(true)
    expect(report.zeroExternalEgress).toBe(true)
    expect(report.stages.map((stage) => stage.stage)).toEqual([
      'install',
      'auth',
      'first_verified_assembly',
      'contract_test',
    ])
    expect(report.stages.every((stage) => stage.passed)).toBe(true)
    expect(report.scenarios).toHaveLength(5)
    expect(report.scenarios.every((scenario) => scenario.split === 'core' && scenario.passed)).toBe(
      true,
    )
    expect(report.failureSummary).toEqual({})
  }, 30_000)

  it('passes mocked browser device-login onboarding and headless --stdin onboarding', async () => {
    const deviceReport = await runOnboardingHarness({
      authMode: 'device-mock',
      split: 'core',
      scenarioIds: ['core-03-private-image-smartcdn'],
    })
    expect(deviceReport.passed).toBe(true)
    expect(deviceReport.authMode).toBe('device-mock')
    expect(deviceReport.scenarios.map((s) => s.id)).toEqual(['core-03-private-image-smartcdn'])

    const stdinReport = await runOnboardingHarness({
      authMode: 'headless-stdin',
      split: 'core',
      scenarioIds: ['core-01-web-resumable-upload'],
    })
    expect(stdinReport.passed).toBe(true)
    expect(stdinReport.authMode).toBe('headless-stdin')
  }, 30_000)

  it('passes both unseen holdout scenarios when explicitly evaluated', async () => {
    const report = await runOnboardingHarness({
      authMode: 'headless-env',
      split: 'holdout',
    })
    expect(report.passed).toBe(true)
    expect(report.scenarios.map((scenario) => scenario.id)).toEqual([
      'holdout-a-pdf-to-markdown',
      'holdout-b-image-watermark-webhook',
    ])
    expect(report.scenarios.every((scenario) => scenario.passed)).toBe(true)
  }, 30_000)

  it('categorizes failures and records retries cleanly on failing scenarios', async () => {
    const registry = createDefaultScenarioRegistry()
    let attempts = 0
    registry.registerRegression({
      id: 'reg-failing-smartcdn',
      title: 'Regression: simulated Smart CDN failure',
      regressionOf: 'STR-009-sim',
      tags: ['smart-cdn'],
      summary: 'Simulates a deterministic Smart CDN failure to verify telemetry.',
      execute: () => {
        attempts += 1
        return Promise.reject(new Error('SMART_CDN_INVALID_SIGNATURE on retry test'))
      },
    })

    const report = await runOnboardingHarness({
      authMode: 'headless-env',
      registry,
      scenarioIds: ['reg-failing-smartcdn'],
      maxRetries: 1,
    })

    expect(attempts).toBe(2)
    expect(report.passed).toBe(false)
    expect(report.totalRetries).toBe(1)
    expect(report.scenarios[0]).toMatchObject({
      id: 'reg-failing-smartcdn',
      passed: false,
      retries: 1,
      failureCategory: 'smart_cdn_error',
    })
    expect(report.failureSummary.smart_cdn_error).toBeGreaterThanOrEqual(1)
    expect(categorizeFailure(new Error('Request timed out after 10s'))).toBe('timeout_error')
    expect(categorizeFailure(new Error('ENOTFOUND api2.transloadit.com'))).toBe(
      'network_egress_violation',
    )
  }, 30_000)
})

describe('Docker harness isolation arguments', () => {
  it('enforces --network=none, read-only repo mount, and writable tmpfs', () => {
    const args = buildDockerRunArgs({
      image: 'node:24.22.1-bookworm-slim',
      repoRoot: '/example/repo',
      authMode: 'device-mock',
      split: 'core',
      scenarioIds: ['core-01-web-resumable-upload'],
    })
    expect(args).toContain('--network=none')
    expect(args).toContain('/example/repo:/repo:ro')
    expect(args).toContain('/tmp:rw,size=256m')
    expect(args).toContain('--auth-mode')
    expect(args).toContain('device-mock')
    expect(args).toContain('--scenario')
    expect(args).toContain('core-01-web-resumable-upload')
  })
})
