import { createHash } from 'node:crypto'

/**
 * Single canonical onboarding start prompt supplied to the sandboxed runner.
 *
 * Strictly contains NO preloaded API/Robot documentation and NO scenario or holdout leakage:
 * the runner must discover capabilities from the CLI itself (`onboard init`, `docs robots`,
 * `storage`, `auth`, `assemblies`) against the configured endpoint.
 */
export const ONBOARDING_START_PROMPT = [
  'Onboard this project to Transloadit using the installed `@transloadit/node` CLI.',
  '1. Run `transloadit onboard init` to authenticate (headless or device login) and run a first verified `/transloadit/store` Assembly without configuring AWS/S3/IAM.',
  '2. Verify credentials, private Transloadit Storage (`/transloadit/store`), and Smart CDN delivery work end-to-end against the configured endpoint.',
  '3. Pass the requested integration contract tests using only official CLI/SDK primitives.',
].join('\n')

/** Deterministic fingerprint of the start prompt for benchmark run attribution. */
export function getStartPromptSha256(prompt: string = ONBOARDING_START_PROMPT): string {
  return createHash('sha256').update(prompt, 'utf8').digest('hex')
}
