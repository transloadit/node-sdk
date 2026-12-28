import { Readable } from 'node:stream'

import nock from 'nock'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import OutputCtl from '../../../src/cli/OutputCtl.ts'
import { main } from '../../../src/cli.ts'
import {
  formParams,
  linkId,
  portal,
  portalId,
  portalLink,
  portalLinkUrl,
  portalSummary,
} from '../portal-fixtures.ts'

const endpoint = 'http://portals.invalid'
const originalStdin = process.stdin
const stdoutListeners = process.stdout.listeners('error')
const stderrListeners = process.stderr.listeners('error')

beforeEach(() => {
  vi.stubEnv('TRANSLOADIT_CREDENTIALS_FILE', '/nonexistent/transloadit-credentials')
  vi.stubEnv('TRANSLOADIT_KEY', 'portal-key')
  vi.stubEnv('TRANSLOADIT_SECRET', 'portal-secret')
  vi.stubEnv('TRANSLOADIT_AUTH_TOKEN', '')
  vi.stubEnv('TRANSLOADIT_ENDPOINT', endpoint)
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
  vi.spyOn(OutputCtl.prototype, 'print').mockImplementation(() => {})
  vi.spyOn(OutputCtl.prototype, 'error').mockImplementation(() => {})
  vi.spyOn(OutputCtl.prototype, 'notice').mockImplementation(() => {})
  nock.disableNetConnect()
})

afterEach(() => {
  Object.defineProperty(process, 'stdin', { value: originalStdin, configurable: true })
  for (const listener of process.stdout.listeners('error'))
    if (!stdoutListeners.includes(listener)) process.stdout.off('error', listener)
  for (const listener of process.stderr.listeners('error'))
    if (!stderrListeners.includes(listener)) process.stderr.off('error', listener)
  process.exitCode = undefined
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
  nock.cleanAll()
  nock.enableNetConnect()
})

/** Replaces stdin with piped input for commands that read a password from it. */
function pipeStdin(text: string): void {
  const stdin = Object.assign(Readable.from([text]), { isTTY: false })
  Object.defineProperty(process, 'stdin', { value: stdin, configurable: true })
}

test('help names the scope a Portal command needs, without a stability warning', async () => {
  await main(['portals', 'create', '--help'])
  const help = vi
    .mocked(process.stdout.write)
    .mock.calls.map(([chunk]) => String(chunk))
    .join('')
  expect(help).toContain('dam_portals:write')
  expect(help).not.toMatch(/alpha|experimental|may change/i)
})

test('creates a folder Portal with the password read from stdin', async () => {
  pipeStdin('correct horse battery\n')
  let sent: Record<string, unknown> | undefined
  const request = nock(endpoint)
    .post('/file-library/portals', (body) => {
      sent = formParams(body)
      return true
    })
    .reply(200, { ok: 'DAM_PORTAL_CREATED', message: 'Created', portal })

  await main([
    'portals',
    'create',
    '--title',
    'Spring campaign',
    '--folder',
    'campaigns/spring',
    '--folder',
    'campaigns/summer',
    '--allow-downloads',
    '--password-stdin',
  ])

  expect(process.exitCode).toBeUndefined()
  expect(request.isDone()).toBe(true)
  expect(sent).toMatchObject({
    title: 'Spring campaign',
    folders: ['campaigns/spring', 'campaigns/summer'],
    allow_downloads: true,
    password: 'correct horse battery',
  })
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(
    expect.stringContaining(portal.url),
    portal,
  )
})

test('lists Portals and points to the next page', async () => {
  nock(endpoint)
    .get('/file-library/portals')
    .query(true)
    .reply(200, {
      ok: 'DAM_PORTALS_LISTED',
      message: 'Listed',
      portals: [portalSummary],
      next_cursor: portalId,
    })

  await main(['portals', 'list'])

  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(
    expect.stringContaining(portalSummary.id),
    { portals: [portalSummary], next_cursor: portalId },
  )
  expect(OutputCtl.prototype.notice).toHaveBeenCalledWith(`More Portals: pass --cursor ${portalId}`)
})

test('publishes without a password only with --allow-passwordless', async () => {
  let sent: Record<string, unknown> | undefined
  nock(endpoint)
    .patch(`/file-library/portals/${portalId}`, (body) => {
      sent = formParams(body)
      return true
    })
    .reply(200, {
      ok: 'DAM_PORTAL_UPDATED',
      message: 'Updated',
      portal: { ...portal, state: 'published' },
    })

  await main(['portals', 'update', portalId, '--state', 'published', '--allow-passwordless'])

  expect(process.exitCode).toBeUndefined()
  expect(sent).toMatchObject({ state: 'published', allow_passwordless: true })
})

test('forwards the API refusal when publishing without a password or the opt-in', async () => {
  nock(endpoint).patch(`/file-library/portals/${portalId}`).reply(400, {
    error: 'DAM_PORTAL_INVALID_REQUEST',
    message: 'Publishing without a password needs allow_passwordless: true.',
  })

  await main(['portals', 'update', portalId, '--state', 'published'])

  expect(process.exitCode).toBe(1)
  expect(OutputCtl.prototype.error).toHaveBeenCalledWith(
    expect.stringContaining('DAM_PORTAL_INVALID_REQUEST'),
  )
})

test('rejects an unknown state before calling the API', async () => {
  await main(['portals', 'update', portalId, '--state', 'public'])

  expect(process.exitCode).toBe(1)
  expect(OutputCtl.prototype.error).toHaveBeenCalledWith(
    expect.stringContaining('--state must be one of: draft, published, disabled'),
  )
})

test('removes the expiry and the password', async () => {
  let sent: Record<string, unknown> | undefined
  nock(endpoint)
    .patch(`/file-library/portals/${portalId}`, (body) => {
      sent = formParams(body)
      return true
    })
    .reply(200, { ok: 'DAM_PORTAL_UPDATED', message: 'Updated', portal })

  await main(['portals', 'update', portalId, '--never-expires', '--remove-password'])

  expect(sent).toMatchObject({ expires_at: null, password: null })
})

test('adds files and deletes a Portal', async () => {
  let sent: Record<string, unknown> | undefined
  nock(endpoint)
    .post(`/file-library/portals/${portalId}/files`, (body) => {
      sent = formParams(body)
      return true
    })
    .reply(200, { ok: 'DAM_PORTAL_FILES_ADDED', message: 'Added', added: 2, duplicates: 0, portal })
  nock(endpoint)
    .delete(`/file-library/portals/${portalId}`)
    .reply(200, { ok: 'DAM_PORTAL_DELETED', message: 'Deleted', portal_id: portalId })

  await main(['portals', 'add-files', portalId, 'a.pdf', 'b.pdf'])
  expect(sent).toMatchObject({ files: ['a.pdf', 'b.pdf'] })
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith('Added 2 file(s).', expect.anything())

  await main(['portals', 'delete', portalId])
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(`Deleted Portal ${portalId}.`, {
    portal_id: portalId,
  })
  expect(process.exitCode).toBeUndefined()
})

test('creates a guest link, warns that its URL is a secret, then lists and revokes it', async () => {
  let sent: Record<string, unknown> | undefined
  nock(endpoint)
    .post(`/file-library/portals/${portalId}/links`, (body) => {
      sent = formParams(body)
      return true
    })
    .reply(200, {
      ok: 'DAM_PORTAL_LINK_CREATED',
      message: 'Created',
      link: portalLink,
      url: portalLinkUrl,
    })
  nock(endpoint)
    .get(`/file-library/portals/${portalId}/links`)
    .query(true)
    .reply(200, { ok: 'DAM_PORTAL_LINKS_LISTED', message: 'Listed', links: [portalLink] })
  nock(endpoint)
    .delete(`/file-library/portals/${portalId}/links/${linkId}`)
    .reply(200, { ok: 'DAM_PORTAL_LINK_REVOKED', message: 'Revoked', link_id: linkId })

  await main(['portals', 'links', 'create', portalId, '--download'])
  expect(sent).toMatchObject({ download: true, add: false, modify: false })
  expect(OutputCtl.prototype.notice).toHaveBeenCalledWith(
    expect.stringContaining('Anyone with this URL can open the Portal'),
  )
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(portalLinkUrl, {
    link: portalLink,
    url: portalLinkUrl,
  })

  await main(['portals', 'links', 'list', portalId])
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(
    `${linkId}\tconsumer\tdownload\tno expiry`,
    { links: [portalLink] },
  )

  await main(['portals', 'links', 'revoke', portalId, linkId])
  expect(OutputCtl.prototype.print).toHaveBeenCalledWith(`Revoked guest link ${linkId}.`, {
    link_id: linkId,
  })
  expect(process.exitCode).toBeUndefined()
})
