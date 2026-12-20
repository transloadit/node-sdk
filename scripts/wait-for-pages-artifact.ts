import { execFileSync } from 'node:child_process'
import { appendFile } from 'node:fs/promises'
import { setTimeout } from 'node:timers/promises'

async function main(): Promise<void> {
  const {
    GITHUB_OUTPUT: output,
    GITHUB_REPOSITORY: repo,
    GITHUB_RUN_ID: runId,
    PAGES_ARTIFACT: name,
    PAGES_ARTIFACT_ID: id,
  } = process.env
  if (!output || !repo || !runId || !name || !id) {
    throw new Error('Expected a Pages upload in GitHub Actions')
  }

  // deploy-pages looks up the name once, but a finalized upload can still be missing from the list.
  const endpoint = `repos/${repo}/actions/runs/${runId}/artifacts?name=${encodeURIComponent(name)}`
  const query = '.artifacts[] | [.id, .expired] | @tsv'
  let lookupError: unknown
  for (const delay of [0, 1000, 2000, 4000, 8000, 16000]) {
    await setTimeout(delay)
    let listing: string
    try {
      listing = execFileSync('gh', ['api', endpoint, '--jq', query], {
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 10_000,
      }).trimEnd()
    } catch (error) {
      lookupError = error
      continue
    }
    lookupError = undefined
    if (!listing) continue
    if (listing === `${id}\ttrue`) {
      throw new Error(`Artifact ${name} expired. Rerun E2E tests to upload a fresh report.`)
    }
    if (listing !== `${id}\tfalse`) {
      throw new Error(`Expected only artifact ${id} named ${name} in run ${runId}`)
    }
    await appendFile(output, `name=${name}\n`)
    return
  }
  throw new Error(`Timed out waiting for ${name} (artifact ${id}) in run ${runId}`, {
    cause: lookupError,
  })
}

await main()
