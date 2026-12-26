import { signParamsSync } from '@transloadit/utils/node'
import nock from 'nock'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { ZodError } from 'zod'

import { ApiError } from '../../src/ApiError.ts'
import InconsistentResponseError from '../../src/InconsistentResponseError.ts'
import { Transloadit } from '../../src/Transloadit.ts'
import {
  formParams,
  linkId,
  otherPortalId,
  portal,
  portalId,
  portalLink,
  portalLinkUrl,
  portalSummary,
} from './portal-fixtures.ts'

const origin = 'http://127.0.0.1:9'
const client = new Transloadit({ authKey: 'key', authSecret: 'secret', endpoint: origin })

beforeEach(() => nock.disableNetConnect())
afterEach(() => {
  nock.cleanAll()
  nock.enableNetConnect()
})

/** Signed form fields of a mutation, checked against the client's secret. */
function signedForm(body: unknown): Record<string, unknown> {
  const encoded = String(body)
  const params = /name="params"\r\n\r\n([^\r\n]+)/.exec(encoded)?.[1]
  const signature = /name="signature"\r\n\r\n([^\r\n]+)/.exec(encoded)?.[1]
  if (params === undefined || signature !== signParamsSync(params, 'secret')) {
    throw new Error('The request is not signed with the client secret')
  }
  return formParams(body)
}

test('creates a Portal with signed params that carry the key, expiry and a nonce', async () => {
  let sent: Record<string, unknown> | undefined
  const request = nock(origin)
    .post('/file-library/portals', (body) => {
      sent = signedForm(body)
      return true
    })
    .reply(200, { ok: 'DAM_PORTAL_CREATED', message: 'Created', portal })

  await expect(
    client.createPortal({ title: 'Spring campaign', files: ['campaigns/spring/brief.pdf'] }),
  ).resolves.toEqual(portal)
  expect(request.isDone()).toBe(true)
  expect(sent).toEqual({
    auth: { key: 'key', expires: expect.any(String) },
    nonce: expect.stringMatching(/^[0-9a-f-]{36}$/),
    title: 'Spring campaign',
    description: '',
    allow_downloads: false,
    files: ['campaigns/spring/brief.pdf'],
  })
})

test('lists Portals page by page with a signed query', async () => {
  const request = nock(origin)
    .get('/file-library/portals')
    .query((query) => {
      const params = JSON.parse(String(query.params))
      return (
        query.signature === signParamsSync(String(query.params), 'secret') &&
        params.cursor === otherPortalId &&
        params.auth.method === undefined &&
        typeof params.nonce === 'string'
      )
    })
    .reply(200, {
      ok: 'DAM_PORTALS_LISTED',
      message: 'Listed',
      portals: [portalSummary],
      next_cursor: null,
    })

  await expect(client.listPortals({ cursor: otherPortalId })).resolves.toEqual({
    portals: [portalSummary],
    next_cursor: null,
  })
  expect(request.isDone()).toBe(true)
})

test('reads a Portal and refuses a response about another Portal', async () => {
  nock(origin)
    .get(`/file-library/portals/${portalId}`)
    .query(true)
    .reply(200, { ok: 'DAM_PORTAL_FOUND', message: 'Found', portal })
  await expect(client.getPortal(portalId)).resolves.toEqual(portal)

  nock(origin)
    .get(`/file-library/portals/${portalId}`)
    .query(true)
    .reply(200, {
      ok: 'DAM_PORTAL_FOUND',
      message: 'Found',
      portal: { ...portal, id: otherPortalId },
    })
  await expect(client.getPortal(portalId)).rejects.toBeInstanceOf(InconsistentResponseError)
})

test('publishes a passwordless Portal only with the explicit opt-in it forwards', async () => {
  let sent: Record<string, unknown> | undefined
  const published = { ...portal, state: 'published' }
  nock(origin)
    .patch(`/file-library/portals/${portalId}`, (body) => {
      sent = signedForm(body)
      return true
    })
    .reply(200, { ok: 'DAM_PORTAL_UPDATED', message: 'Updated', portal: published })

  await expect(
    client.updatePortal(portalId, {
      state: 'published',
      allow_passwordless: true,
      revision: portal.revision,
    }),
  ).resolves.toEqual(published)
  expect(sent).toMatchObject({
    state: 'published',
    allow_passwordless: true,
    revision: portal.revision,
  })
})

test('rejects options the API does not accept before sending anything', async () => {
  // Untyped callers, such as JavaScript or agent-built JSON, can still send fields the API refuses.
  const untyped: object = { state: 'published', allow_passwordless: false, public: true }
  await expect(client.updatePortal(portalId, untyped)).rejects.toBeInstanceOf(ZodError)
  await expect(client.createPortal({ title: 'x', password: 'short' })).rejects.toBeInstanceOf(
    ZodError,
  )
  await expect(client.getPortal('../templates')).rejects.toBeInstanceOf(ZodError)
})

test('surfaces API refusals such as a missing passwordless opt-in as ApiError', async () => {
  nock(origin).patch(`/file-library/portals/${portalId}`).reply(400, {
    error: 'DAM_PORTAL_INVALID_REQUEST',
    message: 'Publishing without a password needs allow_passwordless: true.',
  })
  const error = await client.updatePortal(portalId, { state: 'published' }).catch((e) => e)
  expect(error).toBeInstanceOf(ApiError)
  expect(error.code).toBe('DAM_PORTAL_INVALID_REQUEST')
})

test('adds files to a curated Portal', async () => {
  let sent: Record<string, unknown> | undefined
  nock(origin)
    .post(`/file-library/portals/${portalId}/files`, (body) => {
      sent = signedForm(body)
      return true
    })
    .reply(200, {
      ok: 'DAM_PORTAL_FILES_ADDED',
      message: 'Added',
      added: 1,
      duplicates: 1,
      portal,
    })

  await expect(
    client.addPortalFiles(portalId, { files: ['campaigns/spring/brief.pdf', 'a.jpg'] }),
  ).resolves.toEqual({ added: 1, duplicates: 1, portal })
  expect(sent).toMatchObject({ files: ['campaigns/spring/brief.pdf', 'a.jpg'] })
})

test('deletes a Portal', async () => {
  nock(origin)
    .delete(`/file-library/portals/${portalId}`, (body) => signedForm(body).revision === undefined)
    .reply(200, { ok: 'DAM_PORTAL_DELETED', message: 'Deleted', portal_id: portalId })
  await expect(client.deletePortal(portalId)).resolves.toEqual({ portal_id: portalId })
})

test('creates, lists and revokes guest links', async () => {
  let sent: Record<string, unknown> | undefined
  nock(origin)
    .post(`/file-library/portals/${portalId}/links`, (body) => {
      sent = signedForm(body)
      return true
    })
    .reply(200, {
      ok: 'DAM_PORTAL_LINK_CREATED',
      message: 'Created',
      link: portalLink,
      url: portalLinkUrl,
    })
  nock(origin)
    .get(`/file-library/portals/${portalId}/links`)
    .query(true)
    .reply(200, { ok: 'DAM_PORTAL_LINKS_LISTED', message: 'Listed', links: [portalLink] })
  let revoked: Record<string, unknown> | undefined
  nock(origin)
    .delete(`/file-library/portals/${portalId}/links/${linkId}`, (body) => {
      revoked = signedForm(body)
      return true
    })
    .reply(200, { ok: 'DAM_PORTAL_LINK_REVOKED', message: 'Revoked', link_id: linkId })

  await expect(client.createPortalLink(portalId, { download: true })).resolves.toEqual({
    link: portalLink,
    url: portalLinkUrl,
  })
  expect(sent).toMatchObject({ download: true, add: false, modify: false })
  await expect(client.listPortalLinks(portalId)).resolves.toEqual([portalLink])
  await expect(client.revokePortalLink(portalId, linkId)).resolves.toEqual({ link_id: linkId })
  expect(revoked).toEqual({
    auth: { key: 'key', expires: expect.any(String) },
    nonce: expect.any(String),
  })
  // Every request signs its own nonce.
  expect(revoked?.nonce).not.toBe(sent?.nonce)
})

test('accepts response fields it does not know yet', async () => {
  nock(origin)
    .get(`/file-library/portals/${portalId}`)
    .query(true)
    .reply(200, {
      ok: 'DAM_PORTAL_FOUND',
      message: 'Found',
      portal: { ...portal, future_field: true },
      future_envelope_field: 1,
    })
  await expect(client.getPortal(portalId)).resolves.toEqual(portal)
})

test('reports a malformed response as inconsistent, not as invalid input', async () => {
  nock(origin)
    .post(`/file-library/portals/${portalId}/links`)
    .reply(200, { ok: 'DAM_PORTAL_LINK_CREATED', message: 'Created', link: portalLink })
  const pending = client.createPortalLink(portalId)
  await expect(pending).rejects.toBeInstanceOf(InconsistentResponseError)
  await expect(pending).rejects.toThrow(/unexpected Portal response/)
})

test('refuses link responses for another Portal', async () => {
  nock(origin)
    .get(`/file-library/portals/${portalId}/links`)
    .query(true)
    .reply(200, {
      ok: 'DAM_PORTAL_LINKS_LISTED',
      message: 'Listed',
      links: [{ ...portalLink, portal_id: otherPortalId }],
    })
  await expect(client.listPortalLinks(portalId)).rejects.toBeInstanceOf(InconsistentResponseError)
})

test('passes the abort signal to the request', async () => {
  nock(origin).get('/file-library/portals').query(true).delay(1_000).reply(200, {})
  const controller = new AbortController()
  const pending = client.listPortals({ signal: controller.signal })
  controller.abort()
  await expect(pending).rejects.toMatchObject({ name: 'AbortError' })
})

test('signs a fresh nonce for each retry of a Portal request', async () => {
  const retrying = new Transloadit({
    authKey: 'key',
    authSecret: 'secret',
    endpoint: origin,
    maxRetries: 1,
  })
  const rateLimited = { error: 'RATE_LIMIT_REACHED', message: 'Slow down', info: { retryIn: 0.01 } }

  const queried: string[] = []
  nock(origin)
    .get('/file-library/portals')
    .times(2)
    .query((query) => {
      if (query.signature !== signParamsSync(String(query.params), 'secret')) return false
      queried.push(JSON.parse(String(query.params)).nonce)
      return true
    })
    .reply(() =>
      queried.length === 1
        ? [429, rateLimited]
        : [200, { ok: 'DAM_PORTALS_LISTED', message: 'Listed', portals: [], next_cursor: null }],
    )
  await expect(retrying.listPortals()).resolves.toEqual({ portals: [], next_cursor: null })

  const posted: unknown[] = []
  nock(origin)
    .post(`/file-library/portals/${portalId}/links`)
    .times(2)
    .reply((_uri, body) => {
      posted.push(signedForm(body).nonce)
      return posted.length === 1
        ? [429, rateLimited]
        : [
            200,
            {
              ok: 'DAM_PORTAL_LINK_CREATED',
              message: 'Created',
              link: portalLink,
              url: portalLinkUrl,
            },
          ]
    })
  await expect(retrying.createPortalLink(portalId)).resolves.toEqual({
    link: portalLink,
    url: portalLinkUrl,
  })

  for (const nonces of [queried, posted]) {
    expect(nonces).toHaveLength(2)
    expect(nonces[0]).toEqual(expect.any(String))
    expect(nonces[0]).not.toBe(nonces[1])
  }
})
