import { appendFile } from 'node:fs/promises'
import { setTimeout } from 'node:timers/promises'

import { execa } from 'execa'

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
  for (const delay of [0, 1000, 2000, 4000, 8000, 16000]) {
    await setTimeout(delay)
    const { stdout } = await execa('gh', ['api', endpoint, '--jq', '.artifacts[].id'], {
      timeout: 10_000,
    })
    if (!stdout) continue
    if (stdout !== id) throw new Error(`Expected only artifact ${id} named ${name} in run ${runId}`)
    await appendFile(output, `name=${name}\n`)
    return
  }
  throw new Error(`Timed out waiting for ${name} (artifact ${id}) in run ${runId}`)
}

await main()
