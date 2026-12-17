import type { Options } from 'execa'

import { execa } from 'execa'

const options = { cwd: new URL('..', import.meta.url), stdio: 'inherit' } satisfies Options

// Announce each tag only once. changesets/action creates a GitHub release for each announcement.
await execa('corepack', ['yarn', 'changeset', 'publish', '--no-git-tag'], options)
await execa('corepack', ['yarn', 'changeset', 'tag'], options)
