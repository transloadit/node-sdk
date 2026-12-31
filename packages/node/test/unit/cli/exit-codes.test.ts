import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Cli } from 'clipanion'
import nock from 'nock'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { UnauthenticatedCommand } from '../../../src/cli/commands/BaseCommand.ts'
import { main } from '../../../src/cli.ts'

const endpoint = 'https://api2.transloadit.com'
let directory: string

beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'exit-codes-'))
  await writeFile(join(directory, 'credentials'), '')
  await writeFile(join(directory, 'steps.json'), '{"steps":{}}')
  await writeFile(
    join(directory, 'template.json'),
    '{"transloadit_template_id":"a","steps":{"a":{"robot":"/image/resize"}}}',
  )
  vi.stubEnv('TRANSLOADIT_KEY', 'key')
  vi.stubEnv('TRANSLOADIT_SECRET', 'secret')
  vi.stubEnv('TRANSLOADIT_AUTH_TOKEN', '')
  vi.stubEnv('TRANSLOADIT_ENDPOINT', endpoint)
  vi.stubEnv('TRANSLOADIT_CREDENTIALS_FILE', join(directory, 'credentials'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.spyOn(console, 'log').mockImplementation(() => {})
  nock.disableNetConnect()
})

afterEach(async () => {
  process.exitCode = undefined
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  nock.cleanAll()
  nock.enableNetConnect()
  await rm(directory, { recursive: true })
})

let refused = 0

function refuseAllRequests(): void {
  refused = 0
  const api = nock(endpoint).persist()
  for (const method of ['GET', 'POST', 'PUT', 'PATCH', 'DELETE']) {
    api
      .intercept(/.*/, method)
      .query(true)
      .reply(() => {
        refused += 1
        return [401, { error: 'GET_ACCOUNT_UNKNOWN_AUTH_KEY', message: 'Unknown Auth Key.' }]
      })
  }
}

const portal = 'A'.repeat(22)

it.each([
  ['assemblies', 'list'],
  ['assemblies', 'get', 'a'],
  ['assemblies', 'delete', 'a', 'b'],
  ['assemblies', 'replay', 'a', 'b'],
  ['assemblies', 'create', '--template', 'a'],
  ['assemblies', 'lint', '--template', 'a', '--steps', 'steps.json'],
  ['assembly-instructions', 'compile', 'resize'],
  ['assembly-notifications', 'replay', 'a'],
  ['bills', 'get', '2026-01'],
  ['portals', 'list'],
  ['portals', 'get', portal],
  ['storage', 'publications'],
  ['templates', 'create', 'a', 'steps.json'],
  ['templates', 'delete', 'a'],
  ['templates', 'get', 'a'],
  ['templates', 'list'],
  ['templates', 'modify', 'a', 'steps.json'],
  ['templates', 'sync', 'template.json'],
])('ends with 1 after an API error: %s %s', async (...args) => {
  refuseAllRequests()
  await main(args.map((arg) => (arg.endsWith('.json') ? join(directory, arg) : arg)))
  expect(process.exitCode).toBe(1)
  expect(refused).toBeGreaterThan(0)
  expect(console.error).toHaveBeenCalledWith('err    ', expect.any(String))
})

it('ends with 1 if only one of several Assemblies fails', async () => {
  nock(endpoint).post('/assemblies/a/replay').reply(200, { ok: 'ASSEMBLY_REPLAYING' })
  nock(endpoint).post('/assemblies/b/replay').reply(404, { error: 'ASSEMBLY_NOT_FOUND' })
  await main(['assemblies', 'replay', 'a', 'b'])
  expect(process.exitCode).toBe(1)
})

it('ends with 1 if the content of a listed Template is missing', async () => {
  nock(endpoint)
    .get('/templates')
    .query(true)
    .reply(200, { count: 1, items: [{ id: 'a' }] })
    .get('/templates/a')
    .query(true)
    .reply(404, { error: 'TEMPLATE_NOT_FOUND' })
  await main(['templates', 'list', '--include-content'])
  expect(process.exitCode).toBe(1)
  expect(console.log).toHaveBeenCalledWith('a')
})

it.each([
  [undefined, 1],
  [0, 1],
  [3, 3],
])('turns the exit code %s into %i after a reported error', async (exitCode, expected) => {
  class ReportingCommand extends UnauthenticatedCommand {
    static override paths = [['report']]

    protected override run(): Promise<number | undefined> {
      this.output.error('Failed')
      return Promise.resolve(exitCode)
    }
  }
  await expect(Cli.from([ReportingCommand]).run(['report'])).resolves.toBe(expected)
})

it('ends with 0 without an error', async () => {
  nock(endpoint).get('/assemblies').query(true).reply(200, { count: 0, items: [] })
  await main(['assemblies', 'list'])
  expect(process.exitCode).toBeUndefined()
})
