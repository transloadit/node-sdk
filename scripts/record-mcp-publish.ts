import { appendFile } from 'node:fs/promises'

// npm inherits the Changesets step's output file. Dry runs also invoke postpublish.
const output = process.env.GITHUB_OUTPUT
if (output && process.env.npm_command === 'publish' && !process.env.npm_config_dry_run) {
  await appendFile(output, 'mcp_published=true\n')
}
